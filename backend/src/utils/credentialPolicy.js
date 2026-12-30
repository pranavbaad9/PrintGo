const bcrypt = require('bcrypt');
const AppError = require('./AppError');

/**
 * Ensures every machine admin (FRANCHISEE/STAFF) account has a unique email and
 * password that never matches the Super Admin account or another machine admin.
 */
async function assertUniqueMachineAdminCredentials(
  prismaClient,
  { email, password, excludeUserId = null, env = process.env } = {}
) {
  if (email !== undefined && email !== null && String(email).trim() !== '') {
    const normalizedEmail = String(email).trim().toLowerCase();
    const superAdminEmail = (env.SEED_ADMIN_EMAIL || env.ADMIN_USER || '').trim().toLowerCase();

    if (superAdminEmail && normalizedEmail === superAdminEmail) {
      throw new AppError('Machine admin email cannot be the Super Admin email', 400);
    }

    const emailWhere = {
      email: { equals: normalizedEmail, mode: 'insensitive' },
    };
    if (excludeUserId) {
      emailWhere.NOT = { id: excludeUserId };
    }

    const existingEmailUser = await prismaClient.user.findFirst({
      where: emailWhere,
      select: { id: true, role: true },
    });

    if (existingEmailUser) {
      if (existingEmailUser.role === 'SUPERADMIN') {
        throw new AppError('Machine admin email cannot be the Super Admin email', 400);
      }
      throw new AppError('Each machine admin must have a unique email address', 400);
    }
  }

  if (password !== undefined && password !== null && String(password) !== '') {
    const candidatePassword = String(password);
    const superAdminPass = (env.SEED_ADMIN_PASS || env.ADMIN_PASS || '').trim();

    if (superAdminPass && candidatePassword === superAdminPass) {
      throw new AppError('Machine admin password cannot be the same as the Super Admin password', 400);
    }

    const users = await prismaClient.user.findMany({
      where: excludeUserId ? { NOT: { id: excludeUserId } } : undefined,
      select: { id: true, role: true, password: true },
    });

    for (const user of users) {
      if (!user.password) continue;
      const matches = await bcrypt.compare(candidatePassword, user.password);
      if (matches) {
        if (user.role === 'SUPERADMIN') {
          throw new AppError('Machine admin password cannot be the same as the Super Admin password', 400);
        }
        throw new AppError('Each machine admin must have a unique password (cannot reuse another admin password)', 400);
      }
    }
  }
}

module.exports = { assertUniqueMachineAdminCredentials };
