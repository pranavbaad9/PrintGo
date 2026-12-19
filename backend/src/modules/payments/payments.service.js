const axios = require('axios');
const prisma = require('../../utils/prisma');
const AppError = require('../../utils/AppError');
const logger = require('../../utils/logger');
const { isValidPaymentTransition, isValidJobTransition } = require('../../utils/stateMachine');

const CASHFREE_TIMEOUT_MS = 10000;

const getCashfreeConfig = () => {
  const isProd = process.env.CASHFREE_SECRET_KEY && process.env.CASHFREE_SECRET_KEY.includes('prod');
  return {
    url: isProd ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders',
    headers: {
      'x-client-id': process.env.CASHFREE_APP_ID,
      'x-client-secret': process.env.CASHFREE_SECRET_KEY,
      'x-api-version': '2023-08-01',
      'Content-Type': 'application/json'
    }
  };
};

const resolveSafeReturnUrl = (clientReturnUrl, sessionId, shortId) => {
  const frontendBase = (process.env.FRONTEND_URL || 'https://print-go-steel.vercel.app').replace(/\/+$/, '');
  const allowedOrigins = new Set([
    'https://print-go-steel.vercel.app',
    'https://printgo.vercel.app',
    'http://localhost:5173',
    'http://localhost:4173',
    'http://localhost:5174',
  ]);

  try {
    allowedOrigins.add(new URL(frontendBase).origin);
  } catch {}

  if (clientReturnUrl && typeof clientReturnUrl === 'string') {
    try {
      const parsed = new URL(clientReturnUrl);
      if (allowedOrigins.has(parsed.origin)) {
        return clientReturnUrl;
      }
    } catch {
      // Invalid URL — fall back to server-derived return URL
    }
  }

  return sessionId
    ? `${frontendBase}/m/${encodeURIComponent(sessionId)}?order_id={order_id}&job_id=${shortId}`
    : `${frontendBase}/?order_id={order_id}&job_id=${shortId}`;
};

const createOrder = async (jobId, options = {}) => {
  const { sessionId, returnUrl: clientReturnUrl } = options;
  const job = await prisma.printJob.findUnique({ where: { shortId: jobId }, include: { payment: true } });
  if (!job) throw new AppError('Job not found', 404);
  if (job.status !== 'PENDING_PAYMENT') throw new AppError('Job is not pending payment', 400);

  const config = getCashfreeConfig();

  const payment = await prisma.payment.create({
    data: {
      amount: job.cost,
      type: 'PRINT_JOB'
    }
  });

  const targetReturnUrl = resolveSafeReturnUrl(clientReturnUrl, sessionId, job.shortId);

  try {
    const response = await axios.post(config.url, {
      customer_details: {
        customer_id: `cust_${job.shortId}`,
        customer_phone: '9876543210',
        customer_name: 'PrintGo User'
      },
      order_meta: {
        return_url: targetReturnUrl
      },
      order_amount: job.cost,
      order_currency: 'INR'
    }, { headers: config.headers, timeout: CASHFREE_TIMEOUT_MS });

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        gatewayOrderId: response.data.order_id,
        gatewaySessionId: response.data.payment_session_id
      }
    });

    await prisma.printJob.update({
      where: { id: job.id },
      data: { paymentId: payment.id }
    });

    return {
      paymentSessionId: response.data.payment_session_id,
      orderId: response.data.order_id,
      environment: config.url.includes('sandbox') ? 'sandbox' : 'production'
    };
  } catch (error) {
    logger.error("Cashfree create order error:", error?.response?.data || error.message);
    // Mark orphaned Payment FAILED so it doesn't linger as PENDING
    try {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
    } catch {}
    throw new AppError('Failed to create Cashfree order', 500);
  }
};

const verifyPayment = async (orderId) => {
  const payment = await prisma.payment.findUnique({ where: { gatewayOrderId: orderId } });
  if (!payment) throw new AppError('Payment not found', 404);

  if (payment.status === 'SUCCESS') {
    return { updatedJob: await prisma.printJob.findFirst({ where: { paymentId: payment.id } }), wasJustUpdated: false };
  }

  if (!isValidPaymentTransition(payment.status, 'SUCCESS')) {
    logger.warn(`Payment ${orderId}: cannot transition from ${payment.status} to SUCCESS`);
    return { updatedJob: null, wasJustUpdated: false };
  }

  const config = getCashfreeConfig();

  try {
    const response = await axios.get(`${config.url}/${orderId}`, {
      headers: config.headers,
      timeout: CASHFREE_TIMEOUT_MS,
    });

    if (response.data.order_status === 'PAID') {
      const result = await prisma.$transaction(async (tx) => {
        const freshPayment = await tx.payment.findUnique({ where: { id: payment.id } });
        if (freshPayment.status === 'SUCCESS') {
          return { updatedJob: await tx.printJob.findFirst({ where: { paymentId: payment.id } }), wasJustUpdated: false };
        }

        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'SUCCESS' }
        });

        const job = await tx.printJob.findFirst({ where: { paymentId: payment.id } });
        if (job && job.status === 'PENDING_PAYMENT' && isValidJobTransition(job.status, 'WAITING')) {
          const updatedJob = await tx.printJob.update({
            where: { id: job.id },
            data: { status: 'WAITING' }
          });
          return { updatedJob, wasJustUpdated: true };
        }
        return { updatedJob: job, wasJustUpdated: false };
      });

      return result;
    }

    return { updatedJob: null, wasJustUpdated: false };
  } catch (error) {
    logger.error("Payment verify error:", error?.response?.data || error.message);
    throw new AppError('Failed to verify payment', 500);
  }
};

const refundPayment = async (jobId, user = null) => {
  const job = await prisma.printJob.findUnique({
    where: { shortId: jobId },
    include: { payment: true, machine: true }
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
  if (!job.payment.gatewayOrderId) throw new AppError('No gateway order ID found', 400);
  if (!isValidJobTransition(job.status, 'REFUNDED')) {
    throw new AppError(`Cannot refund job in status ${job.status}`, 400);
  }

  const config = getCashfreeConfig();

  try {
    const refundData = {
      refund_amount: job.payment.amount,
      refund_id: `ref_${job.shortId}_${Date.now()}`,
      refund_note: "PrintGo Automated Refund"
    };

    const response = await axios.post(
      `${config.url}/${job.payment.gatewayOrderId}/refunds`,
      refundData,
      { headers: config.headers, timeout: CASHFREE_TIMEOUT_MS }
    );

    if (response.data.refund_status === 'SUCCESS' || response.data.refund_status === 'PENDING') {
      const updatedJob = await prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: job.payment.id },
          data: { status: 'REFUNDED' }
        });

        return await tx.printJob.update({
          where: { id: job.id },
          data: { status: 'REFUNDED' }
        });
      });

      return updatedJob;
    } else {
      throw new Error(`Unexpected refund status: ${response.data.refund_status}`);
    }
  } catch (error) {
    logger.error("Cashfree refund error:", error?.response?.data || error.message);
    if (error instanceof AppError) throw error;
    throw new AppError('Failed to process refund with gateway', 500);
  }
};

module.exports = {
  createOrder,
  verifyPayment,
  refundPayment
};
