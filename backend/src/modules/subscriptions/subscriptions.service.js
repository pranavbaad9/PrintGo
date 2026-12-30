const prisma = require('../../utils/prisma');
const AppError = require('../../utils/AppError');

const DEFAULT_PLANS = [
  {
    name: 'Starter Monthly',
    price: 999,
    billingType: 'MONTHLY',
    features: JSON.stringify({ description: 'Standard monthly kiosk SaaS plan' }),
  },
  {
    name: 'Pro Yearly',
    price: 9999,
    billingType: 'YEARLY',
    features: JSON.stringify({ description: 'Discounted annual kiosk SaaS plan' }),
  },
];

const getPlans = async () => {
  let plans = await prisma.plan.findMany({ orderBy: { price: 'asc' } });
  if (plans.length === 0) {
    await prisma.plan.createMany({ data: DEFAULT_PLANS });
    plans = await prisma.plan.findMany({ orderBy: { price: 'asc' } });
  }
  return plans;
};

const createPlan = async ({ name, price, billingType, features }) => {
  return await prisma.plan.create({
    data: {
      name: name.trim(),
      price: Number(price),
      billingType: billingType || 'MONTHLY',
      features: typeof features === 'string' ? features : JSON.stringify(features || {}),
    },
  });
};

const getSubscriptions = async (machineId) => {
  return await prisma.subscription.findMany({
    where: machineId ? { machineId } : undefined,
    include: { plan: true, machine: true },
    orderBy: { createdAt: 'desc' }
  });
};

const createSubscription = async (data) => {
  const { machineId, planId, billingType } = data;
  
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) throw new AppError('Plan not found', 404);
  
  const machine = await prisma.machine.findUnique({ where: { id: machineId } });
  if (!machine) throw new AppError('Machine not found', 404);

  // Calculate expiry date
  const startDate = new Date();
  const expiryDate = new Date();
  if (billingType === 'MONTHLY') {
    expiryDate.setMonth(expiryDate.getMonth() + 1);
  } else if (billingType === 'YEARLY') {
    expiryDate.setFullYear(expiryDate.getFullYear() + 1);
  } else {
    expiryDate.setFullYear(expiryDate.getFullYear() + 100); // Lifetime
  }

  const subscription = await prisma.subscription.create({
    data: {
      machineId,
      planId,
      status: 'ACTIVE',
      startDate,
      expiryDate
    }
  });

  // Activate machine
  await prisma.machine.update({
    where: { id: machineId },
    data: { status: 'ACTIVE' }
  });

  return subscription;
};

const cancelSubscription = async (id, io) => {
  const subscription = await prisma.subscription.update({
    where: { id },
    data: { status: 'CANCELLED' }
  });

  const machine = await prisma.machine.update({
    where: { id: subscription.machineId },
    data: { status: 'SUSPENDED' }
  });
  
  io.to(`machine_${machine.id}`).emit('machine_suspended', { message: 'Your subscription has been cancelled.' });

  return subscription;
};

module.exports = {
  getPlans,
  createPlan,
  getSubscriptions,
  createSubscription,
  cancelSubscription
};
