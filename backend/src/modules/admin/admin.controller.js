const prisma = require('../../utils/prisma');
const AppError = require('../../utils/AppError');
const { isRedisAvailable } = require('../../services/redisClient');
const { RATES } = require('../../services/pricing.service');

// @desc    Get global stats
// @route   GET /api/admin/stats
// @access  Private (SUPERADMIN only)
exports.getStats = async (req, res, next) => {
  try {
    const totalCompanies = await prisma.company.count();
    const totalMachines = await prisma.machine.count();
    const totalUsers = await prisma.user.count();
    const totalJobs = await prisma.printJob.count();
    
    // Revenue stats
    const successfulPayments = await prisma.payment.aggregate({
      where: { status: 'SUCCESS' },
      _sum: { amount: true }
    });

    res.status(200).json({
      status: 'success',
      data: {
        totalCompanies,
        totalMachines,
        totalUsers,
        totalJobs,
        totalRevenue: successfulPayments._sum.amount || 0
      }
    });
  } catch (error) {
    next(new AppError('Failed to fetch stats', 500));
  }
};

// @desc    Get all companies
// @route   GET /api/admin/companies
// @access  Private (SUPERADMIN only)
exports.getAllCompanies = async (req, res, next) => {
  try {
    const companies = await prisma.company.findMany({
      include: {
        _count: {
          select: { machines: true, users: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.status(200).json({
      status: 'success',
      data: { companies }
    });
  } catch (error) {
    next(new AppError('Failed to fetch companies', 500));
  }
};

// @desc    Get all machines globally
// @route   GET /api/admin/machines
// @access  Private (SUPERADMIN only)
exports.getAllMachines = async (req, res, next) => {
  try {
    const machines = await prisma.machine.findMany({
      include: {
        company: {
          select: { name: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.status(200).json({
      status: 'success',
      data: { machines }
    });
  } catch (error) {
    next(new AppError('Failed to fetch machines', 500));
  }
};

// @desc    Get safe runtime platform settings (no secrets)
// @route   GET /api/admin/settings
// @access  Private (SUPERADMIN only)
exports.getSettings = async (req, res, next) => {
  try {
    const [companies, machines, activeSubscriptions] = await Promise.all([
      prisma.company.count(),
      prisma.machine.count(),
      prisma.subscription.count({ where: { status: 'ACTIVE' } }),
    ]);

    res.status(200).json({
      status: 'success',
      data: {
        superAdminEmail: req.user.email,
        domains: {
          app: process.env.FRONTEND_URL || 'https://app.print-go.co.in',
          admin: process.env.SUPERADMIN_URL || 'https://admin.print-go.co.in',
          api: process.env.PUBLIC_API_URL || 'https://api.print-go.co.in',
        },
        razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        razorpayWebhookConfigured: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
        s3Configured: Boolean(process.env.AWS_S3_BUCKET),
        redisStatus: isRedisAvailable() ? 'connected' : 'fallback',
        pricingRates: RATES,
        counts: {
          companies,
          machines,
          activeSubscriptions,
        },
      },
    });
  } catch (error) {
    next(new AppError('Failed to fetch platform settings', 500));
  }
};
