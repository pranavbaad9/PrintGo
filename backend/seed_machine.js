require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

async function seedMachine(prismaClient = new PrismaClient(), env = process.env) {
  const key = env.SEED_MACHINE_KEY;

  if (!key || key.startsWith('CHANGE_ME')) {
    console.log('Skipping default machine seed: SEED_MACHINE_KEY is not configured.');
    return { seeded: false, reason: 'missing_key' };
  }

  const existing = await prismaClient.machine.findUnique({ where: { machineKey: key } });
  if (existing) {
    console.log('Configured seed machine already exists.');
    return { seeded: false, reason: 'already_exists' };
  }

  const machine = await prismaClient.machine.create({
    data: {
      name: env.SEED_MACHINE_NAME || 'Main Shop Printer',
      location: env.SEED_MACHINE_LOCATION || 'Front Desk',
      machineKey: key,
      status: 'ACTIVE',
    },
  });
  console.log(`Seeded configured machine successfully: ${machine.name}`);
  return { seeded: true, machineId: machine.id };
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seedMachine(prisma, process.env)
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

module.exports = { seedMachine };
