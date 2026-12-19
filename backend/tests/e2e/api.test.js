const request = require('supertest');
const express = require('express');

jest.mock('../../src/utils/prisma', () => ({
  company: { count: jest.fn().mockResolvedValue(2) },
  machine: {
    count: jest.fn().mockResolvedValue(3),
    findUnique: jest.fn().mockResolvedValue({ id: 'm-1', status: 'ACTIVE', machineKey: 'key-1' }),
    findFirst: jest.fn().mockResolvedValue({ id: 'm-1', status: 'ACTIVE', machineKey: 'secret-key-123' }),
  },
  user: { count: jest.fn().mockResolvedValue(4) },
  printJob: { count: jest.fn().mockResolvedValue(15) },
  payment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 120 } }) },
  session: {
    create: jest.fn().mockResolvedValue({ code: 'abc123def456', machineId: 'm-1', status: 'WAITING_FOR_MOBILE' }),
  },
  $disconnect: jest.fn(),
}));

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_key';

const adminRoutes = require('../../src/modules/admin/admin.routes');
const authRoutes = require('../../src/modules/auth/auth.routes');
const { errorHandler } = require('../../src/middlewares/error');

const app = express();
app.use(express.json());

jest.mock('../../src/middlewares/auth', () => ({
  protect: (req, res, next) => {
    req.user = { id: '1', role: 'SUPERADMIN' };
    next();
  },
  restrictTo: (...roles) => (req, res, next) => next(),
}));

app.use('/api/admin', adminRoutes);
app.use('/api/auth', authRoutes);
app.use(errorHandler);

describe('E2E API Tests', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('GET /api/admin/stats should return stats for superadmin', async () => {
    const res = await request(app).get('/api/admin/stats');
    expect(res.statusCode).toEqual(200);
    expect(res.body.success || res.body.status === 'success').toBeTruthy();
    expect(res.body.data).toHaveProperty('totalCompanies', 2);
    expect(res.body.data).toHaveProperty('totalMachines', 3);
    expect(res.body.data).toHaveProperty('totalRevenue', 120);
  });

  it('POST /api/auth/session/create should not leak tempMachineKeyForSetup', async () => {
    const res = await request(app)
      .post('/api/auth/session/create')
      .send({});

    expect(res.statusCode).toEqual(200);
    expect(res.body.success).toBeTruthy();
    expect(res.body).toHaveProperty('sessionCode');
    expect(res.body).toHaveProperty('sessionToken');
    expect(res.body).not.toHaveProperty('tempMachineKeyForSetup');
  });
});
