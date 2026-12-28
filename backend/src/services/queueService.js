const { Queue, Worker } = require('bullmq');
const { connection, isRedisAvailable } = require('./redisClient');
const prisma = require('../utils/prisma');
const { isValidJobTransition } = require('../utils/stateMachine');

let printQueue = null;
let useRedis = Boolean(connection && process.env.NODE_ENV !== 'test');

try {
  if (useRedis) {
    printQueue = new Queue('printQueue', { connection });
    printQueue.on('error', () => {});
  } else {
    throw new Error('Redis queue disabled or not configured');
  }
} catch (e) {
  useRedis = false;
}

let globalIo = null;
let printWorker = null;

const processJob = async (shortId) => {
  try {
    const dbJob = await prisma.printJob.findUnique({ 
      where: { shortId },
      include: { document: true }
    });
    if (!dbJob) return;

    // Validate state transition using state machine
    if (!isValidJobTransition(dbJob.status, 'PRINTING')) {
      console.warn(`Job ${shortId}: cannot transition from ${dbJob.status} to PRINTING, skipping`);
      return;
    }

    if (dbJob.status === 'WAITING') {
      const updatedJob = await prisma.printJob.update({
        where: { shortId },
        data: { status: 'PRINTING' },
        include: { document: true }
      });
      
      if (globalIo) {
        // Emit status change to machine room + admins only
        // Emit status change is now handled universally by Prisma $extends
        
        const printData = {
          jobId: updatedJob.shortId,
          fileUrl: updatedJob.document ? updatedJob.document.filename : '', 
          originalName: updatedJob.document ? updatedJob.document.originalName : '',
          pagesToPrint: updatedJob.pagesToPrint,
          blankPages: updatedJob.blankPages || 0,
          settings: {
            color: updatedJob.color,
            duplex: updatedJob.duplex,
            copies: updatedJob.copies,
            pageRangeType: updatedJob.pageRangeType,
            customRange: updatedJob.customRange
          },
          price: updatedJob.cost,
          encryptedKey: updatedJob.encryptedKey,
          iv: updatedJob.iv
        };
        
        if (updatedJob.machineId) {
          globalIo.to(`machine_${updatedJob.machineId}`).emit('physical_print_job', printData);
        } else {
          // No machineId assigned — cannot send to a specific printer
          // Log a warning instead of broadcasting to ALL sockets
          console.warn(`Job ${updatedJob.shortId} has no machineId — cannot route to printer agent`);
        }
      }
      
      console.log(`Job ${shortId} is now PRINTING. Waiting for agent feedback...`);
      // The physical printer agent will now respond with 'print_spooler_success' or 'print_spooler_error'
      // which will be handled in socket.js to mark the job as COMPLETED or FAILED.
    }
  } catch(e) {
    console.error(`Error processing job ${shortId}:`, e);
  }
};

const initWorker = (io) => {
  globalIo = io;
  if (!useRedis) return null;
  
  try {
    const worker = new Worker('printQueue', async (job) => {
      const { shortId } = job.data;
      await processJob(shortId);
    }, { connection });

    worker.on('failed', (job, err) => {
      console.error(`Job ${job.id} failed with error ${err.message}`);
    });
    worker.on('error', () => {});
    printWorker = worker;
    return worker;
  } catch(e) {
    useRedis = false;
    console.warn("Failed to start BullMQ worker, falling back to in-memory.");
    return null;
  }
};

const startPrintingProcess = async (shortId, io) => {
  if (!globalIo && io) globalIo = io;

  if (useRedis && printQueue && isRedisAvailable()) {
    try {
      // Race with a 2.5s timeout so a dead/limited Redis never blocks printing
      await Promise.race([
        printQueue.add('printJob', { shortId }, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 }
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Redis operation timed out')), 2500))
      ]);
    } catch(e) {
      console.warn(`Redis queue unavailable (${e.message}), executing print job in-memory fallback.`);
      processJob(shortId);
    }
  } else {
    // In-memory fallback: just process asynchronously
    processJob(shortId);
  }
};

const calculateEstimatedWaitTime = async (shortId) => {
  try {
    const queueJobs = await prisma.printJob.findMany({
      where: {
        status: { in: ['WAITING', 'PRINTING'] }
      },
      orderBy: { createdAt: 'asc' }
    });

    let waitTimeSeconds = 0;
    let jobsAhead = 0;

    for (const j of queueJobs) {
      if (j.shortId === shortId) break; 
      const pagesToPrint = j.pagesToPrint || 1;
      const copies = j.copies || 1;
      waitTimeSeconds += (pagesToPrint * copies * 2);
      jobsAhead++;
    }
    
    if (jobsAhead > 0) {
      waitTimeSeconds += (jobsAhead * 2); 
    }

    return Math.max(waitTimeSeconds, 3);
  } catch (error) {
    console.error('Error calculating ETA:', error);
    return 3;
  }
};

// Cleanup abandoned jobs, orphaned uploads, stuck PRINTING jobs, and stale telemetry every 15 minutes
const runCleanupCycle = async () => {
  try {
    const oneHourAgo = new Date(Date.now() - 3600000);
    const twoHoursAgo = new Date(Date.now() - 2 * 3600000);
    const fifteenMinsAgo = new Date(Date.now() - 15 * 60000);
    const parsedRetentionHours = Number(process.env.PRINTER_STATUS_RETENTION_HOURS);
    const statusRetentionHours = Number.isFinite(parsedRetentionHours) && parsedRetentionHours >= 1
      ? parsedRetentionHours
      : 24;
    const statusCutoff = new Date(Date.now() - statusRetentionHours * 3600000);
    const { deleteFile } = require('../utils/storage');

    // 1. Delete abandoned PENDING_PAYMENT jobs
    const abandonedJobs = await prisma.printJob.findMany({
      where: {
        status: 'PENDING_PAYMENT',
        createdAt: { lt: oneHourAgo }
      },
      include: { document: true }
    });

    for (const job of abandonedJobs) {
      if (job.document && job.document.filename) {
        await deleteFile(job.document.filename);
      }
    }

    const result = await prisma.printJob.deleteMany({
      where: {
        status: 'PENDING_PAYMENT',
        createdAt: { lt: oneHourAgo }
      }
    });
    if (result.count > 0) {
      console.log(`🧹 Cleaned up ${result.count} abandoned jobs from database.`);
    }

    // 2. Delete orphaned Documents (uploaded in Step 1 but abandoned before PrintJob creation)
    const orphanedDocs = await prisma.document.findMany({
      where: {
        createdAt: { lt: twoHoursAgo },
        printJobs: { none: {} }
      }
    });
    if (orphanedDocs.length > 0) {
      for (const doc of orphanedDocs) {
        if (doc.filename) await deleteFile(doc.filename);
      }
      await prisma.document.deleteMany({
        where: { id: { in: orphanedDocs.map((d) => d.id) } }
      });
      console.log(`🧹 Cleaned up ${orphanedDocs.length} orphaned documents.`);
    }

    // 3. P3-004: Fail and refund stuck PRINTING jobs (Agent crash recovery)
    const stuckJobs = await prisma.printJob.findMany({
      where: {
        status: 'PRINTING',
        updatedAt: { lt: fifteenMinsAgo }
      }
    });

    for (const job of stuckJobs) {
      try {
        console.error(`⚠️  Job ${job.shortId} stuck in PRINTING for >15 mins. Marking FAILED.`);
        await prisma.printJob.update({
          where: { id: job.id },
          data: { status: 'FAILED' }
        });

        if (job.paymentId) {
          console.log(`Initiating automated refund for stuck job ${job.shortId}...`);
          const paymentsService = require('../modules/payments/payments.service');
          await paymentsService.refundPayment(job.shortId);
        }
      } catch (refundErr) {
        console.error(`⚠️  Stuck-job recovery/refund failed for ${job.shortId}:`, refundErr.message);
      }
    }

    // 4. Delete files for COMPLETED, FAILED, and REFUNDED jobs older than 1 hour
    const oldFinishedJobs = await prisma.printJob.findMany({
      where: {
        status: { in: ['COMPLETED', 'FAILED', 'REFUNDED'] },
        updatedAt: { lt: oneHourAgo }
      },
      include: { document: true }
    });

    for (const job of oldFinishedJobs) {
      if (job.document && job.document.filename) {
        await deleteFile(job.document.filename);
        // Clear filename in DB so we don't try to delete it again
        await prisma.document.update({
          where: { id: job.document.id },
          data: { filename: null, originalName: 'File deleted (retention period ended)' }
        });
        console.log(`🧹 Deleted stale file for job ${job.shortId}.`);
      }
    }

    // 5. Prune old PrinterStatus telemetry rows to prevent unbounded growth across kiosk fleets
    if (prisma.printerStatus?.deleteMany) {
      const prunedStatuses = await prisma.printerStatus.deleteMany({
        where: {
          timestamp: { lt: statusCutoff }
        }
      });
      if (prunedStatuses.count > 0) {
        console.log(`🧹 Pruned ${prunedStatuses.count} stale PrinterStatus rows (older than ${statusRetentionHours}h).`);
      }
    }
  } catch (error) {
    console.error('Error during cleanup:', error);
  }
};

const cleanupInterval = setInterval(runCleanupCycle, 15 * 60 * 1000);
if (typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

const shutdownPrintQueue = async () => {
  clearInterval(cleanupInterval);
  const closers = [];
  if (printWorker) {
    closers.push(printWorker.close().catch(() => {}));
    printWorker = null;
  }
  if (printQueue) {
    closers.push(printQueue.close().catch(() => {}));
    printQueue = null;
  }
  await Promise.all(closers);
};

module.exports = {
  startPrintingProcess,
  calculateEstimatedWaitTime,
  initWorker,
  runCleanupCycle,
  shutdownPrintQueue
};
