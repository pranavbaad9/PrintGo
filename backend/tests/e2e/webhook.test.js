const request = require('supertest');
const express = require('express');
const crypto = require('crypto');
const paymentsRoutes = require('../../src/modules/payments/payments.routes');
const { errorHandler } = require('../../src/middlewares/error');

jest.mock('../../src/utils/prisma', () => ({
  payment: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  printJob: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  $transaction: jest.fn(),
  $disconnect: jest.fn(),
}));

const mockPrisma = require('../../src/utils/prisma');
const axios = require('axios');

jest.mock('axios');

process.env.RAZORPAY_KEY_ID = 'rzp_test_123456';
process.env.RAZORPAY_KEY_SECRET = 'TEST_RAZORPAY_SECRET_KEY';
process.env.RAZORPAY_WEBHOOK_SECRET = 'TEST_RAZORPAY_WEBHOOK_SECRET';

const app = express();
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  },
}));

jest.mock('../../src/middlewares/auth', () => ({
  protect: (req, res, next) => {
    req.user = { id: 1, role: 'SUPERADMIN' };
    next();
  },
  restrictTo: () => (req, res, next) => next(),
}));

jest.mock('../../src/middlewares/session', () => ({
  requireSessionOrUser: (req, res, next) => {
    req.user = { id: 1, role: 'SUPERADMIN' };
    next();
  },
}));

const mockIo = {
  to: jest.fn().mockReturnThis(),
  emit: jest.fn(),
};
app.set('io', mockIo);

app.use('/api/payments', paymentsRoutes);
app.use(errorHandler);

describe('Razorpay Payment Orders, Webhooks & Refund Tests', () => {
  let testJob;
  let testPayment;

  beforeAll(() => {
    testJob = {
      id: 1,
      shortId: `test_job_${Date.now()}`,
      status: 'PENDING_PAYMENT',
      cost: 10,
      pagesToPrint: 1,
      color: 'BLACK_AND_WHITE',
      duplex: 'NONE',
      copies: 1,
    };

    testPayment = {
      id: 1,
      amount: 10,
      currency: 'INR',
      type: 'PRINT_JOB',
      gatewayOrderId: `order_${testJob.shortId}`,
      gatewayPaymentId: `pay_${testJob.shortId}`,
      status: 'PENDING',
    };
    testJob.payment = testPayment;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    axios.post.mockReset();
    axios.get.mockReset();
  });

  it('POST /api/payments/order/:id should create a Razorpay order in paise without exposing secret', async () => {
    mockPrisma.printJob.findUnique.mockResolvedValue({ ...testJob, payment: null });
    mockPrisma.payment.create.mockResolvedValue({ ...testPayment, gatewayOrderId: null, gatewayPaymentId: null });
    axios.post.mockResolvedValueOnce({
      data: { id: testPayment.gatewayOrderId, amount: 1000, currency: 'INR' },
    });
    mockPrisma.payment.update.mockResolvedValue(testPayment);
    mockPrisma.printJob.update.mockResolvedValue(testJob);

    const res = await request(app).post(`/api/payments/order/${testJob.shortId}`).send();

    expect(res.statusCode).toEqual(200);
    expect(res.body.success).toBe(true);
    expect(res.body.orderId).toEqual(testPayment.gatewayOrderId);
    expect(res.body.amount).toEqual(1000);
    expect(res.body.keyId).toEqual('rzp_test_123456');
    expect(JSON.stringify(res.body)).not.toContain('TEST_RAZORPAY_SECRET_KEY');
    expect(axios.post).toHaveBeenCalledWith(
      'https://api.razorpay.com/v1/orders',
      expect.objectContaining({ amount: 1000, currency: 'INR' }),
      expect.objectContaining({ auth: { username: 'rzp_test_123456', password: 'TEST_RAZORPAY_SECRET_KEY' } })
    );
  });

  it('POST /api/payments/verify/:id should verify valid Razorpay checkout signature and queue print', async () => {
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${testPayment.gatewayOrderId}|${testPayment.gatewayPaymentId}`)
      .digest('hex');

    mockPrisma.printJob.findUnique.mockResolvedValue(testJob);
    mockPrisma.$transaction.mockImplementationOnce(async (cb) => {
      const tx = {
        payment: {
          findUnique: jest.fn().mockResolvedValue(testPayment),
          update: jest.fn().mockResolvedValue({ ...testPayment, status: 'SUCCESS' }),
        },
        printJob: {
          findFirst: jest.fn().mockResolvedValue(testJob),
          update: jest.fn().mockResolvedValue({ ...testJob, status: 'WAITING' }),
        },
      };
      return cb(tx);
    });

    const res = await request(app)
      .post(`/api/payments/verify/${testJob.shortId}`)
      .send({
        razorpay_order_id: testPayment.gatewayOrderId,
        razorpay_payment_id: testPayment.gatewayPaymentId,
        razorpay_signature: sig,
      });

    expect(res.statusCode).toEqual(200);
    expect(res.body.success).toBe(true);
    expect(res.body.job.status).toEqual('WAITING');
  });

  it('POST /api/payments/webhook/razorpay should reject requests without signature header', async () => {
    const res = await request(app)
      .post('/api/payments/webhook/razorpay')
      .send({ event: 'payment.captured' });

    expect(res.statusCode).toEqual(401);
    expect(res.text).toContain('Missing signature header');
  });

  it('POST /api/payments/webhook/razorpay should reject requests with invalid signature', async () => {
    const res = await request(app)
      .post('/api/payments/webhook/razorpay')
      .set('x-razorpay-signature', 'invalid_signature')
      .send({ event: 'payment.captured' });

    expect(res.statusCode).toEqual(401);
    expect(res.text).toContain('Invalid signature');
  });

  it('POST /api/payments/webhook/razorpay should process valid payment.captured webhook and update job status', async () => {
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: testPayment.gatewayPaymentId,
            order_id: testPayment.gatewayOrderId,
            amount: 1000,
            status: 'captured',
          },
        },
      },
    };

    const payloadString = JSON.stringify(payload);
    const signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(payloadString)
      .digest('hex');

    axios.get.mockResolvedValueOnce({
      data: {
        items: [{ id: testPayment.gatewayPaymentId, status: 'captured', amount: 1000 }],
      },
    });

    mockPrisma.payment.findUnique.mockResolvedValue(testPayment);
    mockPrisma.$transaction.mockImplementationOnce(async (cb) => {
      const tx = {
        payment: {
          findUnique: jest.fn().mockResolvedValue(testPayment),
          update: jest.fn().mockResolvedValue({ ...testPayment, status: 'SUCCESS' }),
        },
        printJob: {
          findFirst: jest.fn().mockResolvedValue(testJob),
          update: jest.fn().mockResolvedValue({ ...testJob, status: 'WAITING' }),
        },
      };
      return cb(tx);
    });

    const res = await request(app)
      .post('/api/payments/webhook/razorpay')
      .set('x-razorpay-signature', signature)
      .set('Content-Type', 'application/json')
      .send(payloadString);

    expect(res.statusCode).toEqual(200);
    expect(res.text).toEqual('OK');
    expect(mockPrisma.$transaction).toHaveBeenCalled();
  });

  it('POST /api/payments/refund/:id should call Razorpay refund API in paise and update status', async () => {
    axios.post.mockResolvedValueOnce({
      data: { id: 'rfnd_test_1', status: 'processed' },
    });

    const paidFailedJob = {
      ...testJob,
      status: 'FAILED',
      payment: { ...testPayment, status: 'SUCCESS' },
    };

    mockPrisma.printJob.findUnique.mockResolvedValue(paidFailedJob);
    mockPrisma.$transaction.mockImplementationOnce(async (cb) => {
      const tx = {
        payment: {
          update: jest.fn().mockResolvedValue({ ...testPayment, status: 'REFUNDED' }),
        },
        printJob: {
          update: jest.fn().mockResolvedValue({ ...paidFailedJob, status: 'REFUNDED' }),
        },
      };
      return cb(tx);
    });

    const res = await request(app)
      .post(`/api/payments/refund/${testJob.shortId}`)
      .send();

    expect(res.statusCode).toEqual(200);
    expect(res.body.success).toBeTruthy();
    expect(res.body.job.status).toEqual('REFUNDED');
    expect(axios.post).toHaveBeenCalledWith(
      `https://api.razorpay.com/v1/payments/${testPayment.gatewayPaymentId}/refund`,
      expect.objectContaining({ amount: 1000 }),
      expect.any(Object)
    );
    expect(mockIo.to).toHaveBeenCalledWith('admins');
    expect(mockIo.emit).toHaveBeenCalledWith('job_status_changed', expect.objectContaining({
      status: 'REFUNDED',
    }));
  });
});
