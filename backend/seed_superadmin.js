require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

async function seedSuperadmin(prismaClient = new PrismaClient(), env = process.env) {
  const email = (env.SEED_ADMIN_EMAIL || env.ADMIN_USER || '').trim().toLowerCase();
  const password = env.SEED_ADMIN_PASS || env.ADMIN_PASS;
  const name = env.SEED_ADMIN_NAME || 'Global Super Admin';

  if (!email || !password || password.startsWith('CHANGE_ME')) {
    console.log('Skipping superadmin seed: configure SEED_ADMIN_EMAIL and SEED_ADMIN_PASS (or ADMIN_USER and ADMIN_PASS).');
    return { seeded: false, reason: 'missing_credentials' };
  }

  const existingUser = await prismaClient.user.findUnique({
    where: { email },
  });

  if (existingUser) {
    console.log(`Superadmin already exists: ${email}`);
    return { seeded: false, reason: 'already_exists' };
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  const user = await prismaClient.user.create({
    data: {
      email,
      password: hashedPassword,
      name,
      role: 'SUPERADMIN',
    },
  });

  console.log(`Created superadmin successfully: ${user.email}`);
  return { seeded: true, email: user.email };
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seedSuperadmin(prisma, process.env)
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

module.exports = { seedSuperadmin };
