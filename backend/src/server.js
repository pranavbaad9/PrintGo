require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');
const Sentry = require('@sentry/node');
const { nodeProfilingIntegration } = require('@sentry/profiling-node');

const logger = require('./utils/logger');
const { errorHandler } = require('./middlewares/error');
const setupSockets = require('./socket');
const prisma = require('./utils/prisma');

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  logger.error('FATAL: JWT_SECRET environment variable is missing in production.');
  process.exit(1);
}

const { createAdapter } = require('@socket.io/redis-adapter');
const { connection, isRedisAvailable, closeRedis } = require('./services/redisClient');
const { getAllowedOrigins } = require('./utils/origins');

// Initialize Express App
const app = express();
const trustProxyRaw = process.env.TRUST_PROXY;
const trustProxy = trustProxyRaw !== undefined && trustProxyRaw !== ''
  ? (Number.isNaN(Number(trustProxyRaw)) ? trustProxyRaw : Number(trustProxyRaw))
  : 1;
app.set('trust proxy', trustProxy);

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    integrations: [nodeProfilingIntegration()],
    tracesSampleRate: 1.0,
    profilesSampleRate: 1.0,
  });
}

const isOriginAllowed = (origin, callback) => {
  if (!origin) return callback(null, true); // Native mobile/agent/server-to-server requests
  const allowed = getAllowedOrigins();
  if (allowed.includes(origin)) return callback(null, true);
  return callback(new Error(`CORS origin denied: ${origin}`), false);
};

// Server & Socket.IO Setup
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: isOriginAllowed,
    methods: ["GET", "POST", "PUT"],
    credentials: true
  }
});

if (connection && process.env.ENABLE_REDIS_ADAPTER === 'true') {
  try {
    const pubClient = connection;
    const subClient = pubClient.duplicate();
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Redis adapter attached to Socket.io');
  } catch (err) {
    logger.warn('Failed to attach Redis adapter to Socket.io, using default in-memory adapter:', err.message);
  }
} else {
  logger.info('Using reliable in-memory Socket.io adapter');
}

app.set('io', io);
global.io = io;
setupSockets(io);

// Security & Middlewares
app.use(helmet());
app.use(cors({
  origin: isOriginAllowed,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  credentials: true
}));

// Generous API limiter so shared campus NAT routers polling status don't get 429 throttled
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' }
});

// Strict brute-force protection on admin login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many login attempts, please wait 15 minutes.' }
});

// Key upload throttling by verified session/user when available so shared campus NAT IPs don't collide
const resolveUploadRateLimitKey = (req) => {
  try {
    let token = req.cookies?.jwt;
    if (!token && req.headers?.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }
    if (token && process.env.JWT_SECRET) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.type === 'session' && decoded.sessionId) {
        return `session:${decoded.sessionId}`;
      }
      if (decoded?.id) {
        return `user:${decoded.id}`;
      }
    }
  } catch {
    // Fall back to normalized IP on missing/invalid/expired tokens
  }
  return `ip:${ipKeyGenerator(req.ip || '127.0.0.1')}`;
};

// Upload limiter to prevent disk/S3 flooding per session (or IP fallback)
const parsedUploadLimit = Number(process.env.UPLOAD_RATE_LIMIT_MAX);
const uploadLimitMax = Number.isFinite(parsedUploadLimit) && parsedUploadLimit >= 1 ? parsedUploadLimit : 60;
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: uploadLimitMax,
  keyGenerator: resolveUploadRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Upload rate limit exceeded, please wait.' }
});

app.use('/api/auth/login', loginLimiter);
app.use('/api/upload', uploadLimiter);
app.use('/api/', apiLimiter);

app.use(express.json({
  limit: '2mb',
  verify: (req, res, buf) => { req.rawBody = buf.toString(); }
}));
app.use(express.urlencoded({ limit: '2mb', extended: true }));
app.use(cookieParser());

// Uploads directory
const { fileAuth } = require('./middlewares/fileAuth');
const { serveDocument } = require('./modules/files/file.controller');
const uploadsDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.get('/uploads/:filename', fileAuth, serveDocument);

let isShuttingDown = false;
const getShuttingDown = () => isShuttingDown;

// Deep Health Check (Verifies PostgreSQL connectivity, drain status & Redis state)
app.get('/api/health', async (req, res) => {
  if (isShuttingDown) {
    return res.status(503).json({
      status: 'draining',
      db: 'draining',
      timestamp: new Date().toISOString()
    });
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: 'ok',
      db: 'connected',
      redis: isRedisAvailable() ? 'connected' : 'fallback',
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    logger.error('Health check database ping failed:', err.message);
    res.status(503).json({
      status: 'degraded',
      db: 'disconnected',
      redis: isRedisAvailable() ? 'connected' : 'fallback',
      timestamp: new Date().toISOString()
    });
  }
});

// Routes
const authRoutes = require('./modules/auth/auth.routes');
const adminRoutes = require('./modules/admin/admin.routes');
const jobsRoutes = require('./modules/jobs/jobs.routes');
const uploadRoutes = require('./modules/upload/upload.routes');
const machinesRoutes = require('./modules/machines/machines.routes');
const companiesRoutes = require('./modules/companies/companies.routes');
const paymentsRoutes = require('./modules/payments/payments.routes');
const subscriptionsRoutes = require('./modules/subscriptions/subscriptions.routes');
const enquiriesRoutes = require('./modules/enquiries/enquiries.routes');

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/jobs', jobsRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/machines', machinesRoutes);
app.use('/api/companies', companiesRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/enquiries', enquiriesRoutes);

// Error Handling
if (process.env.SENTRY_DSN) {
  Sentry.setupExpressErrorHandler(app);
}
app.use(errorHandler);

// Initialize Queue Workers
const { initWorker, shutdownPrintQueue } = require('./services/queueService');
const { initUploadWorker, shutdownUploadWorker } = require('./services/uploadWorker');
const { closeUploadQueues } = require('./modules/upload/upload.controller');

if (process.env.NODE_ENV !== 'test') {
  try {
    initWorker(io);
    initUploadWorker();
  } catch (e) {
    logger.warn('Failed to initialize queue workers, falling back cleanly: ' + e.message);
  }
}

const port = process.env.PORT || 5000;

// Optional environment-driven auto-seeding (never embed default passwords in code)
const autoSeed = async () => {
  try {
    const machineKey = process.env.SEED_MACHINE_KEY;
    if (machineKey) {
      const existingMachine = await prisma.machine.findUnique({ where: { machineKey } });
      if (!existingMachine) {
        await prisma.machine.create({
          data: {
            name: process.env.SEED_MACHINE_NAME || 'Main Shop Printer',
            location: process.env.SEED_MACHINE_LOCATION || 'Front Desk',
            machineKey,
            status: 'ACTIVE',
          }
        });
        logger.info('✅ Auto-seeded configured default machine.');
      }
    }

    const seedAdminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@printgo.in';
    const seedAdminPass = process.env.SEED_ADMIN_PASS || process.env.ADMIN_PASS;
    if (seedAdminPass && process.env.AUTO_SEED_ADMIN === 'true') {
      const existingAdmin = await prisma.user.findUnique({ where: { email: seedAdminEmail } });
      if (!existingAdmin) {
        const bcrypt = require('bcrypt');
        const hashedPassword = await bcrypt.hash(seedAdminPass, 12);
        await prisma.user.create({
          data: {
            name: 'PrintGo Admin',
            email: seedAdminEmail,
            password: hashedPassword,
            role: 'SUPERADMIN'
          }
        });
        logger.info(`✅ Auto-seeded configured admin user (${seedAdminEmail}).`);
      }
    }
  } catch (error) {
    logger.error('Error during auto-seed:', error);
  }
};

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Received ${signal}, initiating graceful shutdown...`);

  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out after 10s; forcing exit.');
    process.exit(1);
  }, 10000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();

  try {
    await Promise.allSettled([
      new Promise((resolve) => io.close(() => resolve())),
      new Promise((resolve) => server.close(() => resolve())),
      shutdownPrintQueue(),
      shutdownUploadWorker(),
      closeUploadQueues(),
      closeRedis(),
      prisma.$disconnect(),
    ]);
    logger.info('Graceful shutdown complete.');
    if (require.main === module) process.exit(0);
  } catch (err) {
    logger.error('Error during graceful shutdown:', err);
    if (require.main === module) process.exit(1);
  }
};

if (require.main === module) {
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  autoSeed().then(() => {
    server.listen(port, () => {
      logger.info(`Enterprise PrintGo backend running at http://localhost:${port}`);
    });
  });
}

module.exports = {
  app,
  server,
  io,
  gracefulShutdown,
  resolveUploadRateLimitKey,
  setShuttingDownForTest: (val) => { isShuttingDown = Boolean(val); },
  getShuttingDown,
};
