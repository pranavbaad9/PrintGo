const prisma = require('../../utils/prisma');
const crypto = require('crypto');
const AppError = require('../../utils/AppError');
const logger = require('../../utils/logger');
const { isValidJobTransition } = require('../../utils/stateMachine');
const { isTrustedFileUrl, verifyFileToken } = require('../../utils/fileToken');
const { calculatePrice } = require('../../services/pricing.service');

const generateShortId = () => crypto.randomBytes(4).toString('hex');

const getAllJobs = async (user) => {
  const where = {};
  if (user && user.role !== 'SUPERADMIN') {
    where.machine = { companyId: user.companyId };
  }

  return await prisma.printJob.findMany({
    where,
    include: {
      document: true,
      machine: true,
      customer: true
    },
    orderBy: { createdAt: 'desc' },
    take: 100
  });
};

const getJobByShortId = async (shortId, user = null) => {
  const job = await prisma.printJob.findUnique({
    where: { shortId },
    include: { document: true, machine: true, payment: true }
  });
  if (!job) {
    throw new AppError('Job not found', 404);
  }

  // P2-002: Multi-tenancy check
  if (user && user.role !== 'SUPERADMIN') {
    if (!job.machine || job.machine.companyId !== user.companyId) {
      throw new AppError('Access denied: Job belongs to another company or is unassigned', 403);
    }
  }

  return job;
};

const createJob = async (jobData) => {
  const { file, settings, machineId, encryptedKey, iv } = jobData;

  if (!isTrustedFileUrl(file.filename)) {
    throw new AppError('Untrusted document file URL rejected', 400);
  }

  let verifiedBlankPages = Number(jobData.blankPages ?? file.blankPages) || 0;
  let authoritativePages = file.pages || 1;

  if (file.fileToken) {
    const check = verifyFileToken(file.fileToken, file);
    if (!check.valid) {
      throw new AppError(check.reason || 'Invalid upload verification token', 403);
    }
    authoritativePages = check.payload.pages;
    verifiedBlankPages = check.payload.blankPages || 0;
  } else if (process.env.REQUIRE_UPLOAD_TOKEN === 'true') {
    throw new AppError('Missing upload verification token', 400);
  }

  const normalizedSettings = {
    ...settings,
    customRange: typeof settings.customRange === 'string'
      ? settings.customRange.replace(/\s+/g, '')
      : (settings.customRange || null),
  };

  // Create document first
  const document = await prisma.document.create({
    data: {
      originalName: file.originalName,
      filename: file.filename,
      mimetype: file.mimetype,
      size: file.size,
      pages: authoritativePages
    }
  });

  // Server-side price calculation — client-sent cost is IGNORED
  const { cost, pagesToPrint } = calculatePrice(normalizedSettings, { pages: authoritativePages });

  const newJob = await prisma.printJob.create({
    data: {
      shortId: generateShortId(),
      machineId: machineId || null,
      documentId: document.id,
      cost,
      color: normalizedSettings.color,
      duplex: normalizedSettings.duplex,
      copies: normalizedSettings.copies,
      pagesToPrint,
      blankPages: Math.max(0, Math.min(500, verifiedBlankPages)),
      pageRangeType: normalizedSettings.pageRangeType,
      customRange: normalizedSettings.customRange || null,
      encryptedKey: encryptedKey || null,
      iv: iv || null
    },
    include: { document: true }
  });

  logger.info(`Job created with shortId ${newJob.shortId}, server-calculated cost: ₹${cost}`);
  return newJob;
};

const updateJobStatus = async (shortId, status, user = null) => {
  const currentJob = await getJobByShortId(shortId, user);

  if (currentJob.status === status) {
    return currentJob;
  }

  if (!isValidJobTransition(currentJob.status, status)) {
    throw new AppError(`Invalid job status transition from ${currentJob.status} to ${status}`, 400);
  }

  const job = await prisma.printJob.update({
    where: { shortId },
    data: { status }
  });
  logger.info(`Job ${shortId} status updated from ${currentJob.status} to ${status}`);
  return job;
};

module.exports = {
  getAllJobs,
  getJobByShortId,
  createJob,
  updateJobStatus
};
