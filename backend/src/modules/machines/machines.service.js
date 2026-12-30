const prisma = require('../../utils/prisma');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const AppError = require('../../utils/AppError');
const { assertUniqueMachineAdminCredentials } = require('../../utils/credentialPolicy');

const getMachines = async (user) => {
  const where = {};
  if (user && user.role !== 'SUPERADMIN') {
    where.companyId = user.companyId;
  }

  return await prisma.machine.findMany({
    where,
    include: { company: true, printerStatuses: { take: 1, orderBy: { timestamp: 'desc' } } }
  });
};

const getMachineById = async (id, user) => {
  const machine = await prisma.machine.findUnique({
    where: { id },
    include: { company: true }
  });
  if (!machine) throw new AppError('Machine not found', 404);
  
  if (user && user.role !== 'SUPERADMIN' && machine.companyId !== user.companyId) {
    throw new AppError('Access denied: Machine belongs to another company', 403);
  }
  
  return machine;
};

const createMachine = async (data) => {
  const { name, location, companyId, status, adminEmail, adminPassword, adminName } = data;
  const trimmedName = name.trim();
  const trimmedLocation = location.trim();
  const machineKey = crypto.randomBytes(32).toString('hex');

  if (adminEmail && !companyId) {
    const normalizedEmail = adminEmail.trim().toLowerCase();
    const plainPassword = adminPassword ? adminPassword.trim() : crypto.randomBytes(8).toString('hex');

    await assertUniqueMachineAdminCredentials(prisma, {
      email: normalizedEmail,
      password: plainPassword,
    });

    const existingCompany = await prisma.company.findFirst({
      where: { contactEmail: { equals: normalizedEmail, mode: 'insensitive' } }
    });
    if (existingCompany) {
      throw new AppError('Company with this email already exists', 400);
    }

    const hashedPassword = await bcrypt.hash(plainPassword, 12);
    const companyDisplayName = (adminName || trimmedName).trim();

    const machine = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: companyDisplayName,
          contactEmail: normalizedEmail,
          users: {
            create: {
              name: `${companyDisplayName} Admin`,
              email: normalizedEmail,
              password: hashedPassword,
              role: 'FRANCHISEE',
            }
          }
        }
      });

      return tx.machine.create({
        data: {
          name: trimmedName,
          location: trimmedLocation,
          machineKey,
          companyId: company.id,
          status: status || 'ACTIVE',
        },
        include: { company: true }
      });
    });

    return {
      machine,
      adminCredentials: {
        email: normalizedEmail,
        password: plainPassword,
        companyName: companyDisplayName,
      },
    };
  }

  if (companyId) {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new AppError('Assigned company not found', 404);
  }

  const machine = await prisma.machine.create({
    data: {
      name: trimmedName,
      location: trimmedLocation,
      machineKey,
      companyId: companyId || null,
      status: status || 'ACTIVE'
    },
    include: { company: true }
  });

  return { machine, adminCredentials: null };
};

const updateMachine = async (id, updates, io, user) => {
  await getMachineById(id, user);

  const data = {};
  const isSuperadmin = !user || user.role === 'SUPERADMIN';

  if (updates.status !== undefined) {
    data.status = updates.status;
  }

  if (isSuperadmin) {
    if (updates.name !== undefined) data.name = updates.name.trim();
    if (updates.location !== undefined) data.location = updates.location.trim();
    if (updates.companyId !== undefined) {
      if (updates.companyId) {
        const company = await prisma.company.findUnique({ where: { id: updates.companyId } });
        if (!company) throw new AppError('Assigned company not found', 404);
      }
      data.companyId = updates.companyId || null;
    }
  } else if (updates.companyId !== undefined || updates.name !== undefined || updates.location !== undefined) {
    throw new AppError('Only Super Admin can reassign or rename machines', 403);
  }

  if (Object.keys(data).length === 0) {
    throw new AppError('No valid fields provided to update', 400);
  }

  const machine = await prisma.machine.update({
    where: { id },
    data,
    include: { company: true }
  });

  if (data.status === 'SUSPENDED' && io) {
    io.to(`machine_${id}`).emit('machine_suspended', { message: 'Your machine is suspended.' });
  }

  return machine;
};

const updateMachineStatus = (id, status, io, user) => updateMachine(id, { status }, io, user);

const getMachinesByCompany = async (companyId) => {
  return await prisma.machine.findMany({
    where: { companyId },
    include: {
      company: true,
      printerStatuses: { take: 1, orderBy: { timestamp: 'desc' } },
      printJobs: { take: 50, orderBy: { createdAt: 'desc' } }
    }
  });
};

const deleteMachine = async (id) => {
  const existing = await prisma.machine.findUnique({ where: { id } });
  if (!existing) throw new AppError('Machine not found', 404);
  return await prisma.machine.delete({ where: { id } });
};

module.exports = {
  getMachines,
  getMachineById,
  createMachine,
  updateMachine,
  updateMachineStatus,
  getMachinesByCompany,
  deleteMachine
};
