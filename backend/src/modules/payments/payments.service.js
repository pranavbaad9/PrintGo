const axios = require('axios');
const crypto = require('crypto');
const prisma = require('../../utils/prisma');
const AppError = require('../../utils/AppError');
const logger = require('../../utils/logger');
const { isValidPaymentTransition, isValidJobTransition } = require('../../utils/stateMachine');

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';
const RAZORPAY_TIMEOUT_MS = 10000;

const getRazorpayConfig = () => {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new AppError('Razorpay credentials are not configured', 500);
  }
  return {
    keyId,
    keySecret,
    auth: { username: keyId, password: keySecret },
  };
};

const toPaise = (amountInr) => Math.round(Number(amountInr) * 100);

const timingSafeHexEqual = (aHex, bHex) => {
  const a = Buffer.from(String(aHex || ''), 'utf8');
  const b = Buffer.from(String(bHex || ''), 'utf8');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

const verifyCheckoutSignature = ({ orderId, paymentId, signature, keySecret }) => {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return timingSafeHexEqual(signature, expected);
};

const verifyWebhookSignature = (rawBody, signature, webhookSecret) => {
  if (!signature || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody || '')
    .digest('hex');
  return timingSafeHexEqual(signature, expected);
};

const markPaymentSucceeded = async (paymentId, gatewayPaymentId = null) => {
  return prisma.$transaction(async (tx) => {
    const freshPayment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!freshPayment || freshPayment.status === 'SUCCESS') {
      return {
        updatedJob: await tx.printJob.findFirst({ where: { paymentId } }),
        wasJustUpdated: false,
      };
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 'SUCCESS',
        ...(gatewayPaymentId ? { gatewayPaymentId } : {}),
      },
    });

    const job = await tx.printJob.findFirst({ where: { paymentId } });
    if (job && job.status === 'PENDING_PAYMENT' && isValidJobTransition(job.status, 'WAITING')) {
      const updatedJob = await tx.printJob.update({
        where: { id: job.id },
        data: { status: 'WAITING' },
      });
      return { updatedJob, wasJustUpdated: true };
    }
    return { updatedJob: job, wasJustUpdated: false };
  });
};

const createOrder = async (jobId) => {
  const job = await prisma.printJob.findUnique({ where: { shortId: jobId }, include: { payment: true } });
  if (!job) throw new AppError('Job not found', 404);
  if (job.status !== 'PENDING_PAYMENT') throw new AppError('Job is not pending payment', 400);

  const amountPaise = toPaise(job.cost);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) {
    throw new AppError('Order amount must be at least ₹1.00', 400);
  }

  const config = getRazorpayConfig();

  const payment = await prisma.payment.create({
    data: {
      amount: job.cost,
      currency: 'INR',
      type: 'PRINT_JOB',
    },
  });

  try {
    const response = await axios.post(
      `${RAZORPAY_API_BASE}/orders`,
      {
        amount: amountPaise,
        currency: 'INR',
        receipt: `job_${job.shortId}`.slice(0, 40),
        notes: {
          jobId: job.shortId,
        },
      },
      {
        auth: config.auth,
        headers: { 'Content-Type': 'application/json' },
        timeout: RAZORPAY_TIMEOUT_MS,
      }
    );

    const order = response.data;
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        gatewayOrderId: order.id,
      },
    });

    await prisma.printJob.update({
      where: { id: job.id },
      data: { paymentId: payment.id },
    });

    return {
      orderId: order.id,
      amount: order.amount ?? amountPaise,
      currency: order.currency || 'INR',
      keyId: config.keyId,
      jobId: job.shortId,
    };
  } catch (error) {
    logger.error('Razorpay create order error:', error?.response?.data || error.message);
    try {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
    } catch {}
    throw new AppError('Failed to create Razorpay order', 500);
  }
};

const verifyCheckoutPayment = async (jobId, { razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
  const job = await prisma.printJob.findUnique({ where: { shortId: jobId }, include: { payment: true } });
  if (!job) throw new AppError('Job not found', 404);
  if (!job.payment || !job.payment.gatewayOrderId) {
    throw new AppError('No payment initiated', 400);
  }

  if (job.payment.status === 'SUCCESS') {
    return { updatedJob: job, wasJustUpdated: false };
  }

  if (razorpay_order_id !== job.payment.gatewayOrderId) {
    throw new AppError('Order ID mismatch for this print job', 400);
  }

  const config = getRazorpayConfig();
  const isValid = verifyCheckoutSignature({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
    keySecret: config.keySecret,
  });

  if (!isValid) {
    throw new AppError('Invalid Razorpay payment signature', 400);
  }

  if (!isValidPaymentTransition(job.payment.status, 'SUCCESS')) {
    logger.warn(`Payment ${razorpay_order_id}: cannot transition from ${job.payment.status} to SUCCESS`);
    return { updatedJob: null, wasJustUpdated: false };
  }

  return markPaymentSucceeded(job.payment.id, razorpay_payment_id);
};

const verifyPayment = async (orderId, capturedPaymentId = null) => {
  const payment = await prisma.payment.findUnique({ where: { gatewayOrderId: orderId } });
  if (!payment) throw new AppError('Payment not found', 404);

  if (payment.status === 'SUCCESS') {
    return {
      updatedJob: await prisma.printJob.findFirst({ where: { paymentId: payment.id } }),
      wasJustUpdated: false,
    };
  }

  if (!isValidPaymentTransition(payment.status, 'SUCCESS')) {
    logger.warn(`Payment ${orderId}: cannot transition from ${payment.status} to SUCCESS`);
    return { updatedJob: null, wasJustUpdated: false };
  }

  const config = getRazorpayConfig();
  const expectedPaise = toPaise(payment.amount);

  try {
    const response = await axios.get(`${RAZORPAY_API_BASE}/orders/${orderId}/payments`, {
      auth: config.auth,
      timeout: RAZORPAY_TIMEOUT_MS,
    });

    const items = Array.isArray(response.data?.items) ? response.data.items : [];
    const captured = items.find(
      (item) => item && item.status === 'captured' && Number(item.amount) >= expectedPaise
    );

    if (captured) {
      return markPaymentSucceeded(payment.id, captured.id || capturedPaymentId);
    }

    return { updatedJob: null, wasJustUpdated: false };
  } catch (error) {
    logger.error('Razorpay payment verify error:', error?.response?.data || error.message);
    throw new AppError('Failed to verify payment', 500);
  }
};

const refundPayment = async (jobId, user = null) => {
  const job = await prisma.printJob.findUnique({
    where: { shortId: jobId },
    include: { payment: true, machine: true },
  });

  if (!job) throw new AppError('Job not found', 404);

  if (user && user.role !== 'SUPERADMIN') {
    if (!job.machine || job.machine.companyId !== user.companyId) {
      throw new AppError('Access denied: Cannot refund jobs for another company', 403);
    }
  }

  if (!job.payment) throw new AppError('No payment found for this job', 400);
  if (job.payment.status !== 'SUCCESS' || !isValidPaymentTransition(job.payment.status, 'REFUNDED')) {
    throw new AppError('Payment is not eligible for refund', 400);
  }
  if (!job.payment.gatewayOrderId && !job.payment.gatewayPaymentId) {
    throw new AppError('No gateway payment reference found', 400);
  }
  if (!isValidJobTransition(job.status, 'REFUNDED')) {
    throw new AppError(`Cannot refund job in status ${job.status}`, 400);
  }

  const config = getRazorpayConfig();

  try {
    let rzpPaymentId = job.payment.gatewayPaymentId || null;

    if (!rzpPaymentId && job.payment.gatewayOrderId) {
      const lookupRes = await axios.get(
        `${RAZORPAY_API_BASE}/orders/${job.payment.gatewayOrderId}/payments`,
        { auth: config.auth, timeout: RAZORPAY_TIMEOUT_MS }
      );
      const items = Array.isArray(lookupRes.data?.items) ? lookupRes.data.items : [];
      const captured = items.find((item) => item && item.status === 'captured');
      rzpPaymentId = captured?.id || null;
      if (rzpPaymentId) {
        await prisma.payment.update({
          where: { id: job.payment.id },
          data: { gatewayPaymentId: rzpPaymentId },
        });
      }
    }

    if (!rzpPaymentId) {
      throw new AppError('Captured Razorpay payment ID not found for refund', 400);
    }

    const response = await axios.post(
      `${RAZORPAY_API_BASE}/payments/${rzpPaymentId}/refund`,
      {
        amount: toPaise(job.payment.amount),
        speed: 'normal',
        notes: {
          jobId: job.shortId,
          reason: 'PrintGo Automated Refund',
        },
      },
      {
        auth: config.auth,
        headers: { 'Content-Type': 'application/json' },
        timeout: RAZORPAY_TIMEOUT_MS,
      }
    );

    const refundStatus = response.data?.status;
    if (refundStatus === 'processed' || refundStatus === 'pending') {
      return prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: job.payment.id },
          data: { status: 'REFUNDED' },
        });

        return tx.printJob.update({
          where: { id: job.id },
          data: { status: 'REFUNDED' },
        });
      });
    }

    throw new Error(`Unexpected refund status: ${refundStatus}`);
  } catch (error) {
    logger.error('Razorpay refund error:', error?.response?.data || error.message);
    if (error instanceof AppError) throw error;
    throw new AppError('Failed to process refund with gateway', 500);
  }
};

module.exports = {
  createOrder,
  verifyCheckoutPayment,
  verifyPayment,
  verifyWebhookSignature,
  refundPayment,
};
