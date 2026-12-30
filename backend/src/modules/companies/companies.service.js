const prisma = require('../../utils/prisma');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const AppError = require('../../utils/AppError');
const { assertUniqueMachineAdminCredentials } = require('../../utils/credentialPolicy');

const getCompanies = async () => {
  const companies = await prisma.company.findMany({
    include: {
      machines: true,
      users: {
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        }
      }
    }
  });
  return companies;
};

const createCompany = async (data) => {
  const name = data.name.trim();
  const contactEmail = (data.contactEmail || data.email).trim().toLowerCase();
  const contactPhone = (data.contactPhone || data.phone || '').trim() || null;

  const existingCompany = await prisma.company.findFirst({
    where: { contactEmail: { equals: contactEmail, mode: 'insensitive' } }
  });
  if (existingCompany) {
    throw new AppError('Company with this email already exists', 400);
  }

  const initialPassword = data.password ? data.password.trim() : crypto.randomBytes(8).toString('hex');
  await assertUniqueMachineAdminCredentials(prisma, {
    email: contactEmail,
    password: initialPassword,
  });

  const hashedPassword = await bcrypt.hash(initialPassword, 12);

  const company = await prisma.company.create({
    data: {
      name,
      contactEmail,
      contactPhone,
      users: {
        create: {
          name: `${name} Admin`,
          email: contactEmail,
          password: hashedPassword,
          role: 'FRANCHISEE'
        }
      }
    },
    include: {
      users: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          companyId: true,
          createdAt: true
        }
      }
    }
  });

  return { company, user: company.users[0], defaultPassword: initialPassword };
};

const resetCompanyAdminPassword = async (companyId, newPassword) => {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    include: {
      users: {
        where: { role: 'FRANCHISEE' },
        orderBy: { createdAt: 'asc' },
        take: 1
      }
    }
  });

  if (!company) {
    throw new AppError('Company not found', 404);
  }

  const adminUser = company.users[0];
  if (!adminUser) {
    throw new AppError('No machine admin account found for this company', 404);
  }

  const plainPassword = newPassword ? newPassword.trim() : crypto.randomBytes(8).toString('hex');
  await assertUniqueMachineAdminCredentials(prisma, {
    password: plainPassword,
    excludeUserId: adminUser.id,
  });

  const hashedPassword = await bcrypt.hash(plainPassword, 12);

  await prisma.user.update({
    where: { id: adminUser.id },
    data: { password: hashedPassword }
  });

  return {
    companyId: company.id,
    companyName: company.name,
    email: adminUser.email,
    password: plainPassword
  };
};

const deleteCompany = async (id) => {
  const company = await prisma.company.findUnique({
    where: { id },
    include: {
      users: { select: { id: true, role: true } }
    }
  });

  if (!company) {
    throw new AppError('Company not found', 404);
  }

  if (company.users.some((u) => u.role === 'SUPERADMIN')) {
    throw new AppError('Cannot delete a company containing a Super Admin account', 400);
  }

  await prisma.$transaction(async (tx) => {
    await tx.machine.updateMany({
      where: { companyId: id },
      data: { companyId: null }
    });
    await tx.user.deleteMany({
      where: { companyId: id, role: { not: 'SUPERADMIN' } }
    });
    await tx.company.delete({
      where: { id }
    });
  });

  return { id, name: company.name };
};

module.exports = {
  getCompanies,
  createCompany,
  resetCompanyAdminPassword,
  deleteCompany
};
