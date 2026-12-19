const prisma = require('../../utils/prisma');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const AppError = require('../../utils/AppError');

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
  const name = data.name;
  const contactEmail = data.contactEmail || data.email;
  const contactPhone = data.contactPhone || data.phone || null;

  const existingCompany = await prisma.company.findUnique({ where: { contactEmail } });
  if (existingCompany) {
    throw new AppError('Company with this email already exists', 400);
  }

  const existingUser = await prisma.user.findUnique({ where: { email: contactEmail } });
  if (existingUser) {
    throw new AppError('User account with this email already exists', 400);
  }

  // Generate secure random initial password (16 characters)
  const defaultPassword = crypto.randomBytes(8).toString('hex');
  const hashedPassword = await bcrypt.hash(defaultPassword, 12);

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

  return { company, user: company.users[0], defaultPassword };
};

module.exports = {
  getCompanies,
  createCompany
};
