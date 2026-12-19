const jobsService = require('./jobs.service');

const sanitizeCsvCell = (value) => {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

const getAllJobs = async (req, res, next) => {
  try {
    const jobs = await jobsService.getAllJobs(req.user);
    res.json({ success: true, jobs });
  } catch (error) {
    next(error);
  }
};

const getJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const job = await jobsService.getJobByShortId(id, req.user);

    // STRICT IDOR PROTECTION:
    if (req.session) {
      if (req.session.machineId) {
        if (job.machineId !== req.session.machineId) {
          return res.status(403).json({ success: false, error: 'Access denied: Job belongs to a different machine' });
        }
      } else if (job.machineId !== null) {
        return res.status(403).json({ success: false, error: 'Access denied: Cannot access machine-assigned jobs without a machine session' });
      }
    }

    res.json({ success: true, job });
  } catch (error) {
    next(error);
  }
};

const createJob = async (req, res, next) => {
  try {
    const jobData = { ...req.body };
    if (req.session && req.session.machineId) {
      jobData.machineId = req.session.machineId;
    }
    const job = await jobsService.createJob(jobData);
    res.json({ success: true, job });
  } catch (error) {
    next(error);
  }
};

const updateJobStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const { id } = req.params;

    const job = await jobsService.updateJobStatus(id, status, req.user);
    // Scoped WebSocket emission is handled via Prisma $extends in utils/prisma.js
    res.json({ success: true, job });
  } catch (error) {
    next(error);
  }
};

const exportJobsCsv = async (req, res, next) => {
  try {
    const jobs = await jobsService.getAllJobs(req.user);

    let csv = 'Job ID,Date,Status,Machine,Customer,Document,Pages,Color,Duplex,Cost (INR)\n';

    jobs.forEach(job => {
      const date = new Date(job.createdAt).toISOString();
      const machineName = sanitizeCsvCell(job.machine ? job.machine.name : 'Unassigned');
      const customerStr = sanitizeCsvCell(job.customer ? (job.customer.phone || job.customer.email) : 'Walk-in');
      const docName = sanitizeCsvCell(job.document ? job.document.originalName : 'Unknown');

      csv += [
        sanitizeCsvCell(job.shortId),
        sanitizeCsvCell(date),
        sanitizeCsvCell(job.status),
        machineName,
        customerStr,
        docName,
        Number(job.pagesToPrint) || 1,
        sanitizeCsvCell(job.color),
        sanitizeCsvCell(job.duplex),
        Number(job.cost) || 0,
      ].join(',') + '\n';
    });

    res.header('Content-Type', 'text/csv');
    res.attachment(`printgo_jobs_${new Date().toISOString().split('T')[0]}.csv`);
    return res.send(csv);
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAllJobs,
  getJob,
  createJob,
  updateJobStatus,
  exportJobsCsv
};
