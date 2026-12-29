const paymentsService = require('./payments.service');
const prisma = require('../../utils/prisma');
const logger = require('../../utils/logger');
const { startPrintingProcess } = require('../../services/queueService');

const hasJobAccess = (req, job) => {
  if (req.user) {
    if (req.user.role === 'SUPERADMIN') return true;
    return Boolean(job.machine && job.machine.companyId === req.user.companyId);
  }
  if (req.session) {
    if (req.session.machineId) {
      return job.machineId === req.session.machineId;
    }
    return job.machineId === null;
  }
  return false;
};

const createOrder = async (req, res, next) => {
  try {
    const { id } = req.params; // jobId (shortId)

    const job = await prisma.printJob.findUnique({
      where: { shortId: id },
      include: { machine: true },
    });
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    if (!hasJobAccess(req, job)) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const orderDetails = await paymentsService.createOrder(id);
    res.json({ success: true, ...orderDetails });
  } catch (error) {
    next(error);
  }
};

const verifyPayment = async (req, res, next) => {
  try {
    const { id } = req.params; // jobId (shortId) or gatewayOrderId

    let job = await prisma.printJob.findUnique({
      where: { shortId: id },
      include: { payment: true, machine: true },
    });

    if (!job) {
      const payment = await prisma.payment.findUnique({
        where: { gatewayOrderId: id },
        include: { printJobs: { include: { machine: true } } },
      });
      if (payment && payment.printJobs && payment.printJobs.length > 0) {
        job = payment.printJobs[0];
        job.payment = payment;
      }
    }

    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }

    if (!hasJobAccess(req, job)) {
      return res.status(403).json({ success: false, error: 'Access denied: You do not own this print job' });
    }

    if (job.status !== 'PENDING_PAYMENT') {
      return res.json({ success: true, job });
    }

    if (!job.payment || !job.payment.gatewayOrderId) {
      return res.status(400).json({ success: false, error: 'No payment initiated' });
    }

    let result;
    if (req.method === 'POST' && req.body?.razorpay_payment_id && req.body?.razorpay_signature) {
      result = await paymentsService.verifyCheckoutPayment(job.shortId, {
        razorpay_order_id: req.body.razorpay_order_id || job.payment.gatewayOrderId,
        razorpay_payment_id: req.body.razorpay_payment_id,
        razorpay_signature: req.body.razorpay_signature,
      });
    } else {
      result = await paymentsService.verifyPayment(job.payment.gatewayOrderId);
    }

    const { updatedJob, wasJustUpdated } = result;
    if (updatedJob) {
      if (updatedJob.status === 'WAITING' && wasJustUpdated && startPrintingProcess) {
        startPrintingProcess(updatedJob.shortId, req.app.get('io'));
      }
      return res.json({ success: true, job: updatedJob });
    }

    res.json({ success: false, status: 'PENDING' });
  } catch (error) {
    next(error);
  }
};

const razorpayWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();

    if (!signature) {
      logger.warn('Razorpay webhook received without x-razorpay-signature header');
      return res.status(401).send('Missing signature header');
    }

    if (!webhookSecret) {
      logger.error('RAZORPAY_WEBHOOK_SECRET is not configured');
      return res.status(500).send('Webhook secret not configured');
    }

    if (!paymentsService.verifyWebhookSignature(req.rawBody || '', signature, webhookSecret)) {
      logger.warn('Razorpay webhook signature mismatch');
      return res.status(401).send('Invalid signature');
    }

    const event = req.body;
    const eventName = event?.event;
    logger.info(`Razorpay webhook received: event=${eventName}`);

    if (eventName === 'payment.captured' || eventName === 'order.paid') {
      const paymentEntity = event.payload?.payment?.entity;
      const orderEntity = event.payload?.order?.entity;
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const gatewayPaymentId = paymentEntity?.id || null;

      if (!orderId) {
        return res.status(400).send('Missing order_id');
      }

      const existing = await prisma.payment.findUnique({ where: { gatewayOrderId: orderId } });
      if (existing && existing.status === 'SUCCESS') {
        logger.info(`Webhook idempotency: payment ${orderId} already processed, skipping`);
        return res.status(200).send('Already processed');
      }

      const { updatedJob, wasJustUpdated } = await paymentsService.verifyPayment(orderId, gatewayPaymentId);

      if (updatedJob) {
        logger.info(`Payment verified for job ${updatedJob.shortId}, wasJustUpdated: ${wasJustUpdated}`);
        if (startPrintingProcess && wasJustUpdated) {
          logger.info(`Triggering print queue for job ${updatedJob.shortId}`);
          startPrintingProcess(updatedJob.shortId, req.app.get('io'));
        }
      }
    }

    res.status(200).send('OK');
  } catch (error) {
    logger.error('Webhook processing error:', { error: error.message });
    res.status(200).send('Error logged');
  }
};

const refundOrder = async (req, res, next) => {
  try {
    const { id } = req.params; // jobId
    const updatedJob = await paymentsService.refundPayment(id, req.user);

    const io = req.app.get('io');
    if (io) {
      if (updatedJob.machineId) {
        io.to(`machine_${updatedJob.machineId}`).emit('job_status_changed', updatedJob);
      }
      io.to('admins').emit('job_status_changed', updatedJob);
    }

    res.json({ success: true, job: updatedJob });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createOrder,
  verifyPayment,
  razorpayWebhook,
  refundOrder,
};
