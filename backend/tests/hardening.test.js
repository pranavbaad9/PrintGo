const crypto = require('crypto');
const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_hardening_jwt_secret_123456';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_hardening_123456';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test_razorpay_secret_key';
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_razorpay_webhook_secret';

// Mock Prisma before requiring route/service modules
jest.mock('../src/utils/prisma', () => ({
  printJob: {
    findUnique: jest.fn(),
    update: jest.fn(),
    findMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  document: {
    findMany: jest.fn(),
    deleteMany: jest.fn(),
    update: jest.fn(),
  },
  payment: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  printerStatus: {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
  machine: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
  },
  company: {
    findUnique: jest.fn(),
    delete: jest.fn(),
  },
  user: {
    deleteMany: jest.fn(),
  },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  $disconnect: jest.fn(),
}));

jest.mock('../src/utils/storage', () => {
  const actual = jest.requireActual('../src/utils/storage');
  return {
    ...actual,
    deleteFile: jest.fn().mockResolvedValue(),
  };
});

const mockPrisma = require('../src/utils/prisma');
const storage = require('../src/utils/storage');
const { isTrustedFileUrl, signFileToken, verifyFileToken } = require('../src/utils/fileToken');
const { calculatePrice } = require('../src/services/pricing.service');
const { isValidJobTransition } = require('../src/utils/stateMachine');
const jobsService = require('../src/modules/jobs/jobs.service');
const jobsController = require('../src/modules/jobs/jobs.controller');
const machinesController = require('../src/modules/machines/machines.controller');
const paymentsRoutes = require('../src/modules/payments/payments.routes');
const { runCleanupCycle, shutdownPrintQueue } = require('../src/services/queueService');
const { errorHandler } = require('../src/middlewares/error');
const { app: serverApp, setShuttingDownForTest, gracefulShutdown, resolveUploadRateLimitKey } = require('../src/server');

describe('Technical Hardening Security & Reliability Suite', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('fileToken HMAC Integrity & isTrustedFileUrl SSRF Protection', () => {
    const baseFile = {
      filename: 'https://printgo-ssoi.onrender.com/uploads/abc-123.pdf',
      mimetype: 'application/pdf',
      size: 20480,
      pages: 4,
      isEncrypted: true,
      blankPages: 1,
    };

    it('verifies a valid token and rejects page count / URL / blankPages tampering', () => {
      const token = signFileToken(baseFile);

      expect(verifyFileToken(token, baseFile)).toEqual(
        expect.objectContaining({
          valid: true,
          payload: expect.objectContaining({ pages: 4, blankPages: 1 }),
        })
      );

      expect(verifyFileToken(token, { ...baseFile, pages: 1 }).valid).toBe(false);
      expect(verifyFileToken(token, { ...baseFile, filename: 'https://evil.com/x.pdf' }).valid).toBe(false);
      expect(verifyFileToken(token, { ...baseFile, blankPages: 0 }).valid).toBe(false);
      expect(verifyFileToken(`${token}tamper`, baseFile).valid).toBe(false);
    });

    it('rejects expired tokens', () => {
      const spy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const expiredToken = signFileToken(baseFile);
      spy.mockReturnValue(1_000_000 + 3 * 60 * 60 * 1000); // +3h (> 2h TTL)

      expect(verifyFileToken(expiredToken, baseFile)).toEqual(
        expect.objectContaining({
          valid: false,
          reason: expect.stringMatching(/Upload token expired/),
        })
      );
      spy.mockRestore();
    });

    it('allows only trusted upload paths and blocks SSRF URLs', () => {
      expect(isTrustedFileUrl('/uploads/doc1.pdf')).toBe(true);
      expect(isTrustedFileUrl('https://printgo-ssoi.onrender.com/uploads/doc1.pdf')).toBe(true);
      expect(isTrustedFileUrl('http://localhost:5000/uploads/doc1.pdf')).toBe(true);

      expect(isTrustedFileUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
      expect(isTrustedFileUrl('http://127.0.0.1:5000/api/admin')).toBe(false);
      expect(isTrustedFileUrl('https://attacker.com/uploads/doc1.pdf')).toBe(false);
      expect(isTrustedFileUrl('/uploads/../../etc/passwd')).toBe(false);
      expect(isTrustedFileUrl('javascript:alert(1)')).toBe(false);
    });
  });

  describe('Pricing Service Range Normalization & Deduplication', () => {
    it('deduplicates overlapping pages, handles spaces, and avoids out-of-range negative charges', () => {
      const doc = { pages: 5 };

      // "1-3, 2-4" -> pages {1,2,3,4} = 4 pages (not 6!)
      const overlap = calculatePrice(
        { color: 'bw', duplex: 'single', copies: 1, pageRangeType: 'custom', customRange: ' 1 - 3 , 2 - 4 ' },
        doc
      );
      expect(overlap).toEqual({ cost: 8, pagesToPrint: 4 });

      // "99-105" out-of-range on a 5-page doc falls back to all 5 pages safely
      const overflow = calculatePrice(
        { color: 'bw', duplex: 'single', copies: 1, pageRangeType: 'custom', customRange: '99-105' },
        doc
      );
      expect(overflow).toEqual({ cost: 10, pagesToPrint: 5 });
    });
  });

  describe('Job State Machine Enforcement', () => {
    it('supports REFUNDED transitions and blocks invalid reverse transitions', async () => {
      expect(isValidJobTransition('WAITING', 'REFUNDED')).toBe(true);
      expect(isValidJobTransition('FAILED', 'REFUNDED')).toBe(true);
      expect(isValidJobTransition('REFUNDED', 'WAITING')).toBe(false);

      mockPrisma.printJob.findUnique.mockResolvedValue({
        shortId: 'job12345',
        status: 'COMPLETED',
        machineId: 'm1',
        machine: { companyId: 'c1' },
      });

      await expect(
        jobsService.updateJobStatus('job12345', 'WAITING', { role: 'SUPERADMIN' })
      ).rejects.toThrow(/Invalid job status transition/);
      expect(mockPrisma.printJob.update).not.toHaveBeenCalled();
    });
  });

  describe('CSV Export Formula Injection Sanitization', () => {
    it('escapes leading =, +, -, @ characters in exported CSV cells', async () => {
      mockPrisma.printJob.findMany.mockResolvedValue([
        {
          shortId: 'j1',
          createdAt: '2026-12-19T00:00:00.000Z',
          status: 'COMPLETED',
          machine: { name: '=CMD|calc!A0' },
          customer: { email: '@attacker.com' },
          document: { originalName: '+SUM(1,2).pdf' },
          pagesToPrint: 2,
          color: 'bw',
          duplex: 'single',
          cost: 4,
        },
      ]);

      const req = { user: { role: 'SUPERADMIN' } };
      let body = '';
      const res = {
        header: jest.fn(),
        attachment: jest.fn(),
        setHeader: jest.fn(),
        send: jest.fn((payload) => { body = payload; }),
      };

      await jobsController.exportJobsCsv(req, res, jest.fn());

      expect(res.send).toHaveBeenCalledTimes(1);
      expect(body).toContain('"\'=CMD|calc!A0"');
      expect(body).toContain('"\'@attacker.com"');
      expect(body).toContain('"\'+SUM(1,2).pdf"');
    });
  });

  describe('Payments Route Auth, IDOR & Webhook Anti-Replay', () => {
    const app = express();
    app.use(express.json({
      verify: (req, res, buf) => { req.rawBody = buf.toString(); },
    }));
    app.set('io', { to: jest.fn().mockReturnThis(), emit: jest.fn() });
    app.use('/api/payments', paymentsRoutes);
    app.use(errorHandler);

    it('rejects unauthenticated GET /api/payments/verify/:id (401)', async () => {
      const res = await request(app).get('/api/payments/verify/job123');
      expect(res.statusCode).toBe(401);
    });

    it('blocks IDOR when session belongs to another kiosk machine (403)', async () => {
      const sessionToken = jwt.sign(
        { sessionId: 'sess-1', machineId: 'machine-A', type: 'session' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      mockPrisma.printJob.findUnique.mockResolvedValue({
        shortId: 'job999',
        status: 'PENDING_PAYMENT',
        machineId: 'machine-B',
        machine: { companyId: 'comp-1' },
      });

      const res = await request(app)
        .get('/api/payments/verify/job999')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.statusCode).toBe(403);
      expect(res.body.error).toMatch(/Access denied/);
    });

    it('rejects Razorpay webhook without x-razorpay-signature header (401)', async () => {
      const payload = { event: 'payment.captured', payload: { payment: { entity: { order_id: 'order_missing_sig' } } } };

      const res = await request(app)
        .post('/api/payments/webhook')
        .send(payload);

      expect(res.statusCode).toBe(401);
      expect(res.text).toMatch(/Missing signature header/i);
    });

    it('rejects invalid Razorpay webhook signatures (401)', async () => {
      const payload = { event: 'payment.captured', payload: { payment: { entity: { order_id: 'order_bad_sig' } } } };
      const fakeSig = 'a'.repeat(64);

      const res = await request(app)
        .post('/api/payments/webhook')
        .set('x-razorpay-signature', fakeSig)
        .send(payload);

      expect(res.statusCode).toBe(401);
    });

    it('rejects forged Razorpay checkout signature on POST /api/payments/verify/:id (400)', async () => {
      const sessionToken = jwt.sign(
        { sessionId: 'sess-1', machineId: 'machine-A', type: 'session' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      mockPrisma.printJob.findUnique.mockResolvedValue({
        shortId: 'job999',
        status: 'PENDING_PAYMENT',
        machineId: 'machine-A',
        machine: { companyId: 'comp-1' },
        payment: {
          id: 'pay-db-1',
          status: 'PENDING',
          gatewayOrderId: 'order_rzp_123',
        },
      });

      const res = await request(app)
        .post('/api/payments/verify/job999')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({
          razorpay_order_id: 'order_rzp_123',
          razorpay_payment_id: 'pay_rzp_456',
          razorpay_signature: 'b'.repeat(64),
        });

      expect(res.statusCode).toBe(400);
      expect(res.body.message || res.body.error).toMatch(/Invalid Razorpay payment signature/i);
    });
  });

  describe('Environment-Parameterized Seed Scripts', () => {
    const { seedSuperadmin } = require('../seed_superadmin');
    const { seedMachine } = require('../seed_machine');

    it('skips superadmin seeding when env credentials are missing or placeholder', async () => {
      const fakePrisma = {
        user: { findUnique: jest.fn(), create: jest.fn() },
      };

      await expect(seedSuperadmin(fakePrisma, {})).resolves.toEqual({
        seeded: false,
        reason: 'missing_credentials',
      });
      await expect(
        seedSuperadmin(fakePrisma, {
          SEED_ADMIN_EMAIL: 'admin@printgo.in',
          SEED_ADMIN_PASS: 'CHANGE_ME_MIN_16_CHARS',
        })
      ).resolves.toEqual({
        seeded: false,
        reason: 'missing_credentials',
      });
      expect(fakePrisma.user.create).not.toHaveBeenCalled();
    });

    it('creates superadmin using configured env credentials with bcrypt hash', async () => {
      const fakePrisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ email: 'ops@printgo.in' }),
        },
      };

      const result = await seedSuperadmin(fakePrisma, {
        SEED_ADMIN_EMAIL: 'ops@printgo.in',
        SEED_ADMIN_PASS: 'SuperStrongPass!9876',
      });

      expect(result).toEqual({ seeded: true, email: 'ops@printgo.in' });
      expect(fakePrisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'ops@printgo.in',
            role: 'SUPERADMIN',
            password: expect.not.stringMatching(/SuperStrongPass!9876/),
          }),
        })
      );
    });

    it('skips machine seeding unless SEED_MACHINE_KEY is set', async () => {
      const fakePrisma = {
        machine: { findUnique: jest.fn(), create: jest.fn() },
      };

      await expect(seedMachine(fakePrisma, {})).resolves.toEqual({
        seeded: false,
        reason: 'missing_key',
      });
      expect(fakePrisma.machine.create).not.toHaveBeenCalled();

      fakePrisma.machine.findUnique.mockResolvedValue(null);
      fakePrisma.machine.create.mockResolvedValue({ id: 'm-new', name: 'Campus Kiosk' });

      const seeded = await seedMachine(fakePrisma, {
        SEED_MACHINE_KEY: 'env_key_64_chars_example',
        SEED_MACHINE_NAME: 'Campus Kiosk',
        SEED_MACHINE_LOCATION: 'Block A',
      });
      expect(seeded).toEqual({ seeded: true, machineId: 'm-new' });
    });
  });

  describe('Infrastructure Reliability: Health, Drain, OTA & Orphan Cleanup', () => {
    afterAll(async () => {
      setShuttingDownForTest(false);
      await shutdownPrintQueue();
      await gracefulShutdown('TEST');
    });

    it('reports 200 ok when DB is healthy, 503 degraded on DB failure, and 503 draining during shutdown', async () => {
      setShuttingDownForTest(false);
      mockPrisma.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }]);
      const okRes = await request(serverApp).get('/api/health');
      expect(okRes.statusCode).toBe(200);
      expect(okRes.body).toEqual(
        expect.objectContaining({
          status: 'ok',
          db: 'connected',
          redis: 'fallback',
        })
      );

      mockPrisma.$queryRaw.mockRejectedValueOnce(new Error('Connection refused'));
      const degradedRes = await request(serverApp).get('/api/health');
      expect(degradedRes.statusCode).toBe(503);
      expect(degradedRes.body.status).toBe('degraded');

      setShuttingDownForTest(true);
      const drainingRes = await request(serverApp).get('/api/health');
      expect(drainingRes.statusCode).toBe(503);
      expect(drainingRes.body.status).toBe('draining');
      setShuttingDownForTest(false);
    });

    it('rejects unpinned or non-SHA OTA versions and serves valid 40-char commit hashes', async () => {
      const origPin = process.env.AGENT_PINNED_HASH;
      const makeRes = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });

      delete process.env.AGENT_PINNED_HASH;
      const resUnset = makeRes();
      await machinesController.getAgentVersion({}, resUnset, jest.fn());
      expect(resUnset.status).toHaveBeenCalledWith(503);

      process.env.AGENT_PINNED_HASH = 'main';
      const resBad = makeRes();
      await machinesController.getAgentVersion({}, resBad, jest.fn());
      expect(resBad.status).toHaveBeenCalledWith(503);

      const sha = 'a'.repeat(40);
      process.env.AGENT_PINNED_HASH = sha;
      const resOk = makeRes();
      await machinesController.getAgentVersion({}, resOk, jest.fn());
      expect(resOk.json).toHaveBeenCalledWith({ success: true, hash: sha });

      if (origPin === undefined) delete process.env.AGENT_PINNED_HASH;
      else process.env.AGENT_PINNED_HASH = origPin;
    });

    it('cleans up orphaned Step-1 uploaded documents after 2 hours', async () => {
      mockPrisma.printJob.findMany
        .mockResolvedValueOnce([]) // abandonedJobs
        .mockResolvedValueOnce([]) // stuckJobs
        .mockResolvedValueOnce([]); // oldFinishedJobs
      mockPrisma.printJob.deleteMany.mockResolvedValue({ count: 0 });
      mockPrisma.document.findMany.mockResolvedValueOnce([
        { id: 'doc-orphan-1', filename: 'https://printgo-ssoi.onrender.com/uploads/orphan.pdf' },
      ]);
      mockPrisma.document.deleteMany.mockResolvedValueOnce({ count: 1 });

      await runCleanupCycle();

      expect(storage.deleteFile).toHaveBeenCalledWith('https://printgo-ssoi.onrender.com/uploads/orphan.pdf');
      expect(mockPrisma.document.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['doc-orphan-1'] } },
      });
    });

    it('prunes PrinterStatus telemetry rows older than the retention cutoff during cleanup', async () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const origRetention = process.env.PRINTER_STATUS_RETENTION_HOURS;

      mockPrisma.printJob.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockPrisma.printJob.deleteMany.mockResolvedValue({ count: 0 });
      mockPrisma.document.findMany.mockResolvedValue([]);
      mockPrisma.printerStatus.deleteMany.mockResolvedValue({ count: 120 });

      delete process.env.PRINTER_STATUS_RETENTION_HOURS;
      await runCleanupCycle();
      expect(mockPrisma.printerStatus.deleteMany).toHaveBeenCalledWith({
        where: { timestamp: { lt: new Date(1_700_000_000_000 - 24 * 3600000) } },
      });

      mockPrisma.printerStatus.deleteMany.mockClear();
      process.env.PRINTER_STATUS_RETENTION_HOURS = '48';
      await runCleanupCycle();
      expect(mockPrisma.printerStatus.deleteMany).toHaveBeenCalledWith({
        where: { timestamp: { lt: new Date(1_700_000_000_000 - 48 * 3600000) } },
      });

      if (origRetention === undefined) delete process.env.PRINTER_STATUS_RETENTION_HOURS;
      else process.env.PRINTER_STATUS_RETENTION_HOURS = origRetention;
      nowSpy.mockRestore();
    });

    it('isolates upload rate-limit keys per verified session on shared campus NAT IPs', () => {
      const sessionTokenA = jwt.sign(
        { type: 'session', sessionId: 'sess-alpha', machineId: 'm-1' },
        process.env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const sessionTokenB = jwt.sign(
        { type: 'session', sessionId: 'sess-beta', machineId: 'm-1' },
        process.env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const userToken = jwt.sign(
        { id: 'admin-42', role: 'SUPERADMIN' },
        process.env.JWT_SECRET,
        { expiresIn: '15m' }
      );

      expect(resolveUploadRateLimitKey({
        ip: '203.0.113.10',
        headers: { authorization: `Bearer ${sessionTokenA}` },
      })).toBe('session:sess-alpha');

      expect(resolveUploadRateLimitKey({
        ip: '203.0.113.10',
        headers: { authorization: `Bearer ${sessionTokenB}` },
      })).toBe('session:sess-beta');

      expect(resolveUploadRateLimitKey({
        ip: '203.0.113.10',
        cookies: { jwt: userToken },
        headers: {},
      })).toBe('user:admin-42');

      expect(resolveUploadRateLimitKey({
        ip: '203.0.113.10',
        headers: { authorization: 'Bearer invalid.jwt.token' },
      })).toBe('ip:203.0.113.10');
    });

    it('resolves multi-domain CORS origins and custom S3/R2 file hosts without Render/Vercel lock-in', () => {
      const { getAllowedOrigins } = require('../src/utils/origins');
      const origCors = process.env.CORS_ORIGINS;
      const origPublicApi = process.env.PUBLIC_API_URL;
      const origS3Pub = process.env.S3_PUBLIC_URL;
      const origTrustedHosts = process.env.TRUSTED_FILE_HOSTS;

      process.env.CORS_ORIGINS = 'https://app.printgo.in, https://admin.printgo.in';
      const origins = getAllowedOrigins();
      expect(origins).toEqual(expect.arrayContaining(['https://app.printgo.in', 'https://admin.printgo.in']));
      expect(origins).not.toContain('https://print-go-steel.vercel.app');

      process.env.PUBLIC_API_URL = 'https://api.printgo.in';
      process.env.S3_PUBLIC_URL = 'https://files.printgo.in';
      process.env.TRUSTED_FILE_HOSTS = 'cdn.printgo.in';

      expect(isTrustedFileUrl('https://api.printgo.in/uploads/job1.pdf')).toBe(true);
      expect(isTrustedFileUrl('https://files.printgo.in/uploads/job1.pdf')).toBe(true);
      expect(isTrustedFileUrl('https://cdn.printgo.in/uploads/job1.pdf')).toBe(true);
      expect(isTrustedFileUrl('http://169.254.169.254/latest/meta-data')).toBe(false);

      expect(storage.resolveUploadedFileUrl({
        protocol: 'https',
        get: () => 'internal:5000',
        file: { filename: 'doc.pdf' },
      })).toBe('https://api.printgo.in/uploads/doc.pdf');

      if (origCors === undefined) delete process.env.CORS_ORIGINS; else process.env.CORS_ORIGINS = origCors;
      if (origPublicApi === undefined) delete process.env.PUBLIC_API_URL; else process.env.PUBLIC_API_URL = origPublicApi;
      if (origS3Pub === undefined) delete process.env.S3_PUBLIC_URL; else process.env.S3_PUBLIC_URL = origS3Pub;
      if (origTrustedHosts === undefined) delete process.env.TRUSTED_FILE_HOSTS; else process.env.TRUSTED_FILE_HOSTS = origTrustedHosts;
    });

    it('enforces unique per-machine admin email and password separate from Super Admin', async () => {
      const bcrypt = require('bcrypt');
      const { assertUniqueMachineAdminCredentials } = require('../src/utils/credentialPolicy');

      const superHash = await bcrypt.hash('SuperSecret123!', 4);
      const otherAdminHash = await bcrypt.hash('BuyerOnePass!', 4);
      const mockEnv = { SEED_ADMIN_EMAIL: 'owner@print-go.co.in', SEED_ADMIN_PASS: 'EnvSuperSecret!' };

      const makeMockPrisma = (emailHit = null, users = []) => ({
        user: {
          findFirst: jest.fn().mockResolvedValue(emailHit),
          findMany: jest.fn().mockResolvedValue(users),
        },
      });

      // Rejects Super Admin email (case-insensitive) with generic message
      await expect(
        assertUniqueMachineAdminCredentials(makeMockPrisma(), { email: 'OWNER@PRINT-GO.CO.IN', env: mockEnv })
      ).rejects.toThrow('This email is already in use. Please enter a different email address.');

      // Rejects Super Admin password (env) with generic message
      await expect(
        assertUniqueMachineAdminCredentials(makeMockPrisma(), { password: 'EnvSuperSecret!', env: mockEnv })
      ).rejects.toThrow('This password is not allowed. Please choose a different unique password.');

      // Rejects Super Admin password (DB hash) with identical generic message
      await expect(
        assertUniqueMachineAdminCredentials(
          makeMockPrisma(null, [{ id: 'sa-1', role: 'SUPERADMIN', password: superHash }]),
          { password: 'SuperSecret123!', env: mockEnv }
        )
      ).rejects.toThrow('This password is not allowed. Please choose a different unique password.');

      // Rejects duplicate email from another machine admin with identical generic message
      await expect(
        assertUniqueMachineAdminCredentials(
          makeMockPrisma({ id: 'fr-1', role: 'FRANCHISEE' }, []),
          { email: 'buyer1@example.com', env: mockEnv }
        )
      ).rejects.toThrow('This email is already in use. Please enter a different email address.');

      // Rejects duplicate password from another machine admin with identical generic message
      await expect(
        assertUniqueMachineAdminCredentials(
          makeMockPrisma(null, [{ id: 'fr-1', role: 'FRANCHISEE', password: otherAdminHash }]),
          { password: 'BuyerOnePass!', env: mockEnv }
        )
      ).rejects.toThrow('This password is not allowed. Please choose a different unique password.');

      // Allows unique email + unique password
      await expect(
        assertUniqueMachineAdminCredentials(
          makeMockPrisma(null, [
            { id: 'sa-1', role: 'SUPERADMIN', password: superHash },
            { id: 'fr-1', role: 'FRANCHISEE', password: otherAdminHash },
          ]),
          { email: 'buyer2@example.com', password: 'UniqueBuyerTwoPass!', env: mockEnv }
        )
      ).resolves.toBeUndefined();
    });

    it('includes printerStatuses in getMachinesByCompany and supports safe deleteMachine/deleteCompany', async () => {
      const machinesService = require('../src/modules/machines/machines.service');
      const companiesService = require('../src/modules/companies/companies.service');

      mockPrisma.machine.findMany.mockResolvedValue([{ id: 'm-1', printerStatuses: [{ paperStatus: 'OK' }] }]);
      await machinesService.getMachinesByCompany('comp-1');
      expect(mockPrisma.machine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { companyId: 'comp-1' },
          include: expect.objectContaining({
            printerStatuses: { take: 1, orderBy: { timestamp: 'desc' } },
          }),
        })
      );

      mockPrisma.machine.findUnique.mockResolvedValueOnce(null);
      await expect(machinesService.deleteMachine('missing-id')).rejects.toThrow('Machine not found');

      mockPrisma.machine.findUnique.mockResolvedValueOnce({ id: 'm-1' });
      mockPrisma.machine.delete.mockResolvedValueOnce({ id: 'm-1' });
      await machinesService.deleteMachine('m-1');
      expect(mockPrisma.machine.delete).toHaveBeenCalledWith({ where: { id: 'm-1' } });

      mockPrisma.company.findUnique.mockResolvedValueOnce({
        id: 'comp-sa',
        name: 'Platform',
        users: [{ id: 'u-sa', role: 'SUPERADMIN' }],
      });
      await expect(companiesService.deleteCompany('comp-sa')).rejects.toThrow('Super Admin');

      const txMock = {
        machine: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        user: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        company: { delete: jest.fn().mockResolvedValue({ id: 'comp-2' }) },
      };
      mockPrisma.company.findUnique.mockResolvedValueOnce({
        id: 'comp-2',
        name: 'Buyer Co',
        users: [{ id: 'u-2', role: 'FRANCHISEE' }],
      });
      mockPrisma.$transaction.mockImplementationOnce(async (fn) => fn(txMock));
      await companiesService.deleteCompany('comp-2');
      expect(txMock.machine.updateMany).toHaveBeenCalledWith({
        where: { companyId: 'comp-2' },
        data: { companyId: null },
      });
      expect(txMock.user.deleteMany).toHaveBeenCalledWith({
        where: { companyId: 'comp-2', role: { not: 'SUPERADMIN' } },
      });
      expect(txMock.company.delete).toHaveBeenCalledWith({ where: { id: 'comp-2' } });
    });

    it('derives Machine healthStatus accurately from printer status updates', () => {
      const { deriveMachineHealth } = require('../src/socket');
      expect(deriveMachineHealth({ isError: false })).toBe('ONLINE');
      expect(deriveMachineHealth({ isError: true, errorMessage: 'Out of Paper' })).toBe('PAPER_OUT');
      expect(deriveMachineHealth({ isError: true, errorMessage: 'Paper Jam' })).toBe('ERROR');
    });

    it('resolves private S3 upload keys cleanly via backend /uploads/:filename proxy', () => {
      const origBucket = process.env.AWS_S3_BUCKET;
      const origPublicApi = process.env.PUBLIC_API_URL;
      const origS3Pub = process.env.S3_PUBLIC_URL;
      const origForcePath = process.env.S3_FORCE_PATH_STYLE;

      process.env.AWS_S3_BUCKET = 'printgo-production-documents-ap-south-1';
      process.env.PUBLIC_API_URL = 'https://api.print-go.co.in';
      delete process.env.S3_PUBLIC_URL;
      process.env.S3_FORCE_PATH_STYLE = 'true';

      jest.isolateModules(() => {
        const s3Storage = jest.requireActual('../src/utils/storage');
        expect(s3Storage.useS3).toBe(true);
        expect(s3Storage.resolveUploadedFileUrl({
          protocol: 'https',
          get: () => 'internal:5000',
          file: { key: 'uploads/abc-123.pdf' },
        })).toBe('https://api.print-go.co.in/uploads/abc-123.pdf');
        expect(s3Storage.extractS3Key('https://api.print-go.co.in/uploads/abc-123.pdf')).toBe('uploads/abc-123.pdf');
        expect(s3Storage.extractS3Key('/uploads/xyz-789.pdf')).toBe('uploads/xyz-789.pdf');
      });

      if (origBucket === undefined) delete process.env.AWS_S3_BUCKET; else process.env.AWS_S3_BUCKET = origBucket;
      if (origPublicApi === undefined) delete process.env.PUBLIC_API_URL; else process.env.PUBLIC_API_URL = origPublicApi;
      if (origS3Pub === undefined) delete process.env.S3_PUBLIC_URL; else process.env.S3_PUBLIC_URL = origS3Pub;
      if (origForcePath === undefined) delete process.env.S3_FORCE_PATH_STYLE; else process.env.S3_FORCE_PATH_STYLE = origForcePath;
    });
  });
});
