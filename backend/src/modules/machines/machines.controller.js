const prisma = require('../../utils/prisma');
const machinesService = require('./machines.service');

const getMachines = async (req, res, next) => {
  try {
    const machines = await machinesService.getMachines(req.user);
    res.json({ success: true, machines });
  } catch (error) {
    next(error);
  }
};

const createMachine = async (req, res, next) => {
  try {
    const result = await machinesService.createMachine(req.body);
    res.json({
      success: true,
      machine: result.machine,
      ...(result.adminCredentials ? { adminCredentials: result.adminCredentials } : {})
    });
  } catch (error) {
    next(error);
  }
};

const updateMachine = async (req, res, next) => {
  try {
    const machine = await machinesService.updateMachine(req.params.id, req.body, req.app.get('io'), req.user);
    res.json({ success: true, machine });
  } catch (error) {
    next(error);
  }
};

const getMyMachines = async (req, res, next) => {
  try {
    if (!req.user.companyId) {
      return res.status(403).json({ success: false, error: 'No company linked to this user' });
    }
    const machines = await machinesService.getMachinesByCompany(req.user.companyId);
    // Flatten jobs for dashboard
    const allJobs = machines.flatMap(m => m.printJobs).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ success: true, machines, jobs: allJobs });
  } catch (error) {
    next(error);
  }
};

const getAgentVersion = async (req, res, next) => {
  try {
    const pinnedHash = process.env.AGENT_PINNED_HASH;
    if (!pinnedHash || !/^[a-f0-9]{40}$/i.test(pinnedHash)) {
      return res.status(503).json({
        success: false,
        error: 'OTA update target commit is not configured (set a 40-char git SHA in AGENT_PINNED_HASH)'
      });
    }
    res.json({ success: true, hash: pinnedHash });
  } catch (error) {
    next(error);
  }
};

const getPublicKey = async (req, res, next) => {
  try {
    const machine = await prisma.machine.findUnique({
      where: { id: req.params.id },
      select: { publicKey: true }
    });
    if (!machine || !machine.publicKey) {
      return res.status(404).json({ success: false, error: 'Public key not available for this machine' });
    }
    res.json({ success: true, publicKey: machine.publicKey });
  } catch (error) {
    next(error);
  }
};

const deleteMachine = async (req, res, next) => {
  try {
    await machinesService.deleteMachine(req.params.id);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getMachines,
  createMachine,
  updateMachine,
  deleteMachine,
  getMyMachines,
  getAgentVersion,
  getPublicKey
};
