const paymentsService = require('./payments.service');
const crypto = require('crypto');
const prisma = require('../../utils/prisma');
const logger = require('../../utils/logger');
const { startPrintingProcess } = require('../../services/queueService');

const MAX_WEBHOOK_AGE_MS = 5 * 60 * 1000; // 5-minute anti-replay window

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

const createCashfreeOrder = async (req, res, next) => {
  try {
    const { id } = req.params; // jobId (shortId)
    const sessionId = req.session?.sessionId || req.body?.sessionId;
    const returnUrl = req.body?.returnUrl;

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

    const orderDetails = await paymentsService.createOrder(id, { sessionId, returnUrl });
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
      include: { payment: true, machine: true }
    });

    // If not found by shortId, check if client passed the Cashfree gatewayOrderId
    if (!job) {
      const payment = await prisma.payment.findUnique({
        where: { gatewayOrderId: id },
        include: { printJobs: { include: { machine: true } } }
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

    const { updatedJob } = await paymentsService.verifyPayment(job.payment.gatewayOrderId);

    if (updatedJob) {
      if (updatedJob.status === 'WAITING') {
        if (startPrintingProcess) {
          startPrintingProcess(updatedJob.shortId, req.app.get('io'));
        }
      }
      return res.json({ success: true, job: updatedJob });
    }

    res.json({ success: false, status: 'PENDING' });
  } catch (error) {
    next(error);
  }
};

const cashfreeWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-webhook-signature'];
    const timestamp = req.headers['x-webhook-timestamp'];

    if (!signature || !timestamp) {
      logger.warn('Webhook received without signature or timestamp headers');
      return res.status(401).send('Missing signature headers');
    }

    // Anti-replay timestamp validation (Cashfree sends epoch ms or s)
    const rawTs = Number(timestamp);
    if (!Number.isFinite(rawTs)) {
      logger.warn('Webhook received with malformed timestamp');
      return res.status(401).send('Invalid timestamp');
    }
    const tsMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
    if (Math.abs(Date.now() - tsMs) > MAX_WEBHOOK_AGE_MS) {
      logger.warn(`Webhook rejected due to expired timestamp (${timestamp})`);
      return res.status(401).send('Expired webhook timestamp');
    }

    const expectedSignature = crypto
      .createHmac('sha256', process.env.CASHFREE_SECRET_KEY)
      .update(timestamp + (req.rawBody || ''))
      .digest('base64');

    const providedBuf = Buffer.from(String(signature), 'utf8');
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      logger.warn('Webhook signature mismatch — possible replay or tampering');
      return res.status(401).send('Invalid signature');
    }

    const event = req.body;
    logger.info(`Cashfree webhook received: type=${event.type}`);

    if (event.type === 'PAYMENT_SUCCESS_WEBHOOK') {
      const orderId = event.data?.order?.order_id;
      if (!orderId) {
        return res.status(400).send('Missing order_id');
      }

      // Idempotency check
      const payment = await prisma.payment.findUnique({ where: { gatewayOrderId: orderId } });
      if (payment && payment.status === 'SUCCESS') {
        logger.info(`Webhook idempotency: payment ${orderId} already processed, skipping`);
        return res.status(200).send('Already processed');
      }

      const { updatedJob, wasJustUpdated } = await paymentsService.verifyPayment(orderId);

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
  createCashfreeOrder,
  verifyPayment,
  cashfreeWebhook,
  refundOrder
};
