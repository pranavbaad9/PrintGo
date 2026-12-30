const bcrypt = require('bcrypt');
const AppError = require('./AppError');

const GENERIC_EMAIL_ERROR = 'This email is already in use. Please enter a different email address.';
const GENERIC_PASSWORD_ERROR = 'This password is not allowed. Please choose a different unique password.';

/**
 * Ensures every machine admin (FRANCHISEE/STAFF) account has a unique email and
 * password without revealing whether a rejected value matches Super Admin or another user.
 */
async function assertUniqueMachineAdminCredentials(
  prismaClient,
  { email, password, excludeUserId = null, env = process.env } = {}
) {
  if (email !== undefined && email !== null && String(email).trim() !== '') {
    const normalizedEmail = String(email).trim().toLowerCase();
    const superAdminEmail = (env.SEED_ADMIN_EMAIL || env.ADMIN_USER || '').trim().toLowerCase();

    if (superAdminEmail && normalizedEmail === superAdminEmail) {
      throw new AppError(GENERIC_EMAIL_ERROR, 400);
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
      throw new AppError(GENERIC_EMAIL_ERROR, 400);
    }
  }

  if (password !== undefined && password !== null && String(password) !== '') {
    const candidatePassword = String(password);
    const superAdminPass = (env.SEED_ADMIN_PASS || env.ADMIN_PASS || '').trim();

    if (superAdminPass && candidatePassword === superAdminPass) {
      throw new AppError(GENERIC_PASSWORD_ERROR, 400);
    }

    const users = await prismaClient.user.findMany({
      where: excludeUserId ? { NOT: { id: excludeUserId } } : undefined,
      select: { id: true, role: true, password: true },
    });

    for (const user of users) {
      if (!user.password) continue;
      const matches = await bcrypt.compare(candidatePassword, user.password);
      if (matches) {
        throw new AppError(GENERIC_PASSWORD_ERROR, 400);
      }
    }
  }
}

module.exports = { assertUniqueMachineAdminCredentials };
