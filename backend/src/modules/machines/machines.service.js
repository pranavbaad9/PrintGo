const prisma = require('../../utils/prisma');
const crypto = require('crypto');
const AppError = require('../../utils/AppError');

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
  const { name, location, companyId, status } = data;
  if (companyId) {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new AppError('Assigned company not found', 404);
  }
  const machineKey = crypto.randomBytes(32).toString('hex');

  return await prisma.machine.create({
    data: {
      name: name.trim(),
      location: location.trim(),
      machineKey,
      companyId: companyId || null,
      status: status || 'ACTIVE'
    },
    include: { company: true }
  });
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
      printJobs: { take: 50, orderBy: { createdAt: 'desc' } }
    }
  });
};

module.exports = {
  getMachines,
  getMachineById,
  createMachine,
  updateMachine,
  updateMachineStatus,
  getMachinesByCompany
};
