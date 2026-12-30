const prisma = require('./utils/prisma');
const logger = require('./utils/logger');
const { isValidJobTransition } = require('./utils/stateMachine');

const jwt = require('jsonwebtoken');

const deriveMachineHealth = (status) => {
  if (status?.isError && status?.errorMessage === 'Out of Paper') return 'PAPER_OUT';
  if (status?.isError) return 'ERROR';
  return 'ONLINE';
};

const setupSockets = (io) => {
  // WebSocket Authentication Middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const machineKey = socket.handshake.auth?.machineKey;

      if (token) {
        // Authenticate Mobile/Kiosk via Session Token or Admin User Token
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        socket.userType = decoded.type === 'session' ? 'session' : 'admin';
        if (decoded.type === 'session') {
          socket.sessionId = decoded.sessionId;
          socket.machineId = decoded.machineId; // Optional
        } else {
          const user = await prisma.user.findUnique({
            where: { id: decoded.id },
            select: { id: true, role: true, companyId: true }
          });
          if (!user) {
            return next(new Error('Authentication error: User not found'));
          }
          socket.userId = user.id;
          socket.userRole = user.role;
          socket.companyId = user.companyId;
        }
        return next();
      } 
      
      if (machineKey) {
        // Validate machineKey against database
        const machine = await prisma.machine.findUnique({ where: { machineKey } });
        if (!machine) {
          logger.warn(`Printer agent connection rejected: invalid machineKey`);
          return next(new Error('Authentication error: Invalid machine key'));
        }
        if (machine.status === 'SUSPENDED') {
          logger.warn(`Printer agent connection rejected: machine ${machine.id} is suspended`);
          return next(new Error('Authentication error: Machine is suspended'));
        }
        socket.userType = 'printer';
        socket.machineId = machine.id;
        socket.machineName = machine.name;
        socket.companyId = machine.companyId;
        logger.info(`Printer agent authenticated: ${machine.name} (${machine.id})`);
        return next();
      }

      next(new Error('Authentication error: Missing token or machineKey'));
    } catch (err) {
      logger.error('Socket authentication failed:', err);
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    logger.info(`A client connected: ${socket.id} (Type: ${socket.userType})`);

    if (socket.userType === 'printer') {
      socket.join(`machine_${socket.machineId}`);
      // Notify the printer it successfully registered
      socket.emit('printer_registered_success', { machineId: socket.machineId, name: socket.machineName });

      prisma.machine.update({
        where: { id: socket.machineId },
        data: { healthStatus: 'ONLINE', lastOnline: new Date() }
      }).catch((err) => logger.error(`Error marking machine ${socket.machineId} ONLINE:`, err));

      // P4: Recovery System for dropped socket messages.
      // If the printer dropped internet exactly when a payment succeeded, the socket message was lost.
      // Send any jobs that are stuck in PRINTING state back to the printer immediately upon reconnection.
      (async () => {
        try {
          const stuckJobs = await prisma.printJob.findMany({
            where: {
              machineId: socket.machineId,
              status: 'PRINTING'
            },
            include: { document: true }
          });
          
          for (const job of stuckJobs) {
            const printData = {
              jobId: job.shortId,
              fileUrl: job.document ? job.document.filename : '', 
              originalName: job.document ? job.document.originalName : '',
              pagesToPrint: job.pagesToPrint,
              blankPages: job.blankPages || 0,
              settings: {
                color: job.color,
                duplex: job.duplex,
                copies: job.copies,
                pageRangeType: job.pageRangeType,
                customRange: job.customRange
              },
              price: job.cost,
              encryptedKey: job.encryptedKey,
              iv: job.iv
            };
            logger.info(`Resending stuck PRINTING job ${job.shortId} to reconnected machine ${socket.machineId}`);
            socket.emit('physical_print_job', printData);
          }
        } catch (e) {
          logger.error('Error recovering stuck jobs for printer:', e);
        }
      })();
    } else if (socket.userType === 'session' && socket.machineId) {
      socket.join(`machine_${socket.machineId}`);
    }

    // Scope admin sockets so machine admins only receive their own company's updates
    if (socket.userType === 'admin') {
      if (socket.userRole === 'SUPERADMIN') {
        socket.join('admins');
      } else if (socket.companyId) {
        socket.join(`company_${socket.companyId}`);
        prisma.machine.findMany({
          where: { companyId: socket.companyId },
          select: { id: true }
        }).then((companyMachines) => {
          for (const m of companyMachines) {
            socket.join(`machine_${m.id}`);
          }
        }).catch((err) => logger.error(`Error joining company machine rooms for ${socket.companyId}:`, err));
      }
    }

    socket.on('register_public_key', async ({ publicKey }) => {
      if (socket.userType === 'printer' && socket.machineId) {
        try {
          await prisma.machine.update({
            where: { id: socket.machineId },
            data: { publicKey }
          });
          logger.info(`RSA Public Key registered for machine ${socket.machineId}`);
        } catch (err) {
          logger.error(`Error registering public key for machine ${socket.machineId}:`, err);
        }
      }
    });

    // Kiosk <-> Mobile Sync
    socket.on('join_session', (sessionId) => {
      // Validate: session tokens can only join their own session room
      if (socket.userType === 'session' && socket.sessionId && socket.sessionId !== sessionId) {
        logger.warn(`Socket ${socket.id} tried to join session ${sessionId} but owns ${socket.sessionId}`);
        return;
      }
      socket.join(sessionId);
      logger.info(`Socket ${socket.id} joined session ${sessionId}`);
    });

    // Helper: validate that the emitting socket owns the target session
    const validateSessionOwnership = (socket, targetSessionId) => {
      if (socket.userType !== 'session') return false;
      if (!socket.sessionId || socket.sessionId !== targetSessionId) {
        logger.warn(`Socket ${socket.id} tried to emit to session ${targetSessionId} but owns ${socket.sessionId}`);
        return false;
      }
      return true;
    };

    socket.on('mobile_connected', (sessionId) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      io.to(sessionId).emit('kiosk_user_connected');
    });

    socket.on('file_uploaded', ({ sessionId, fileData }) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      io.to(sessionId).emit('kiosk_file_uploaded', fileData);
    });

    socket.on('settings_updated', ({ sessionId, settingsData, price }) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      io.to(sessionId).emit('kiosk_settings_updated', { settingsData, price });
    });

    socket.on('track_job', async (jobId) => {
      if (!jobId || typeof jobId !== 'string' || socket.userType !== 'session') return;
      try {
        const job = await prisma.printJob.findUnique({ where: { shortId: jobId } });
        if (!job) return;
        if (socket.machineId ? job.machineId === socket.machineId : job.machineId === null) {
          socket.join(`job_${jobId}`);
        } else {
          logger.warn(`Socket ${socket.id} denied track_job access for ${jobId}`);
        }
      } catch (err) {
        logger.error('Error validating track_job ownership:', err);
      }
    });

    socket.on('payment_initiated', ({ sessionId, price, jobId }) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      if (jobId) socket.join(`job_${jobId}`);
      io.to(sessionId).emit('kiosk_payment_initiated', { price, jobId });
    });

    socket.on('payment_success', ({ sessionId, jobId }) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      io.to(sessionId).emit('kiosk_payment_success', { jobId });
      if (jobId) {
        io.to(`job_${jobId}`).emit('kiosk_payment_success', { jobId });
      }
    });

    socket.on('cancel_session', ({ sessionId }) => {
      if (!validateSessionOwnership(socket, sessionId)) return;
      io.to(sessionId).emit('session_cancelled');
    });

    socket.on('heartbeat', async () => {
      if (socket.machineId) {
        try {
          await prisma.machine.update({
            where: { id: socket.machineId },
            data: { lastOnline: new Date() }
          });
        } catch (err) {
          logger.error(`Error updating heartbeat for machine ${socket.machineId}:`, err);
        }
      }
    });

    socket.on('printer_status_update', async (status) => {
      let targetCompanyId = socket.companyId || null;
      if (socket.machineId) {
        try {
          const updatedMachine = await prisma.machine.update({
            where: { id: socket.machineId },
            data: { lastOnline: new Date(), healthStatus: deriveMachineHealth(status) },
            select: { id: true, companyId: true }
          });
          targetCompanyId = updatedMachine.companyId;

          await prisma.printerStatus.create({
            data: {
              machineId: socket.machineId,
              isOnline: !status.isError,
              paperStatus: status.errorMessage === 'Out of Paper' ? 'OUT' : 'OK',
              jamStatus: status.errorMessage === 'Paper Jam'
            }
          });
          
          // Telemetry would go here if we create a Telemetry model in the future
        } catch(err) {
          logger.error('Error saving printer status', err);
        }
      }
      const scopedStatus = socket.machineId ? { ...status, machineId: socket.machineId } : status;
      // Send printer status to Super Admins and ONLY the owning company room
      io.to('admins').emit('printer_status_update', scopedStatus);
      if (targetCompanyId) {
        io.to(`company_${targetCompanyId}`).emit('printer_status_update', scopedStatus);
      }
    });

    socket.on('print_spooler_success', async ({ jobId }) => {
      // Only printer agents should report spooler results
      if (socket.userType !== 'printer') return;
      logger.info(`Print spooler accepted job ${jobId}. Awaiting physical completion...`);
      // P3-001: We do NOT mark it COMPLETED here anymore. It stays PRINTING until physical success.
    });

    socket.on('print_physical_success', async ({ jobId }) => {
      if (socket.userType !== 'printer') return;
      logger.info(`Physical print success for job ${jobId}`);
      try {
        const currentJob = await prisma.printJob.findUnique({ where: { shortId: jobId }, include: { document: true } });
        if (!currentJob || !isValidJobTransition(currentJob.status, 'COMPLETED')) return;
        
        // P0: Enforce Machine Ownership
        if (currentJob.machineId !== socket.machineId) {
          logger.warn(`Machine ${socket.machineId} attempted to mark job ${jobId} as COMPLETED, but job belongs to ${currentJob.machineId}`);
          return;
        }
        
        const completedJob = await prisma.printJob.update({
          where: { shortId: jobId },
          data: { status: 'COMPLETED' },
          include: { document: true }
        });
      } catch (err) {
        logger.error(`Failed to update job ${jobId} to COMPLETED:`, err);
      }
    });

    socket.on('print_physical_error', async ({ jobId, error }) => {
      if (socket.userType !== 'printer') return;
      logger.error(`Physical print error for job ${jobId}: ${error}`);
      try {
        const currentJob = await prisma.printJob.findUnique({ where: { shortId: jobId } });
        if (!currentJob || !isValidJobTransition(currentJob.status, 'FAILED')) return;

        // P0: Enforce Machine Ownership
        if (currentJob.machineId !== socket.machineId) {
          logger.warn(`Machine ${socket.machineId} attempted to mark job ${jobId} as FAILED, but job belongs to ${currentJob.machineId}`);
          return;
        }

        const failedJob = await prisma.printJob.update({
          where: { shortId: jobId },
          data: { status: 'FAILED' },
          include: { document: true }
        });

        // P3-002: Automated Refund on Print Failure
        if (failedJob.paymentId) {
          logger.info(`Initiating automated refund for FAILED job ${jobId}...`);
          try {
            const paymentsService = require('./modules/payments/payments.service');
            await paymentsService.refundPayment(failedJob.shortId);
          } catch (refundErr) {
            logger.error(`Automated refund failed for ${jobId}:`, refundErr);
          }
        }
      } catch (err) {
        logger.error(`Failed to process physical error for job ${jobId}:`, err);
      }
    });

    socket.on('print_spooler_error', async ({ jobId, error }) => {
      if (socket.userType !== 'printer') {
        logger.warn(`Non-printer socket ${socket.id} tried to report spooler error`);
        return;
      }
      logger.error(`Print spooler failed for job ${jobId}: ${error}`);
      try {
        // Validate state transition before updating
        const currentJob = await prisma.printJob.findUnique({ where: { shortId: jobId } });
        if (!currentJob || !isValidJobTransition(currentJob.status, 'FAILED')) {
          logger.warn(`Ignoring spooler error for job ${jobId}: invalid transition from ${currentJob?.status}`);
          return;
        }

        // P0: Enforce Machine Ownership
        if (currentJob.machineId !== socket.machineId) {
          logger.warn(`Machine ${socket.machineId} attempted to mark job ${jobId} spooler error, but job belongs to ${currentJob.machineId}`);
          return;
        }

        const failedJob = await prisma.printJob.update({
          where: { shortId: jobId },
          data: { status: 'FAILED' },
          include: { document: true }
        });
      } catch (err) {
        logger.error(`Failed to update job ${jobId} to FAILED:`, err);
        io.to(`machine_${socket.machineId}`).emit('job_status_changed', { id: 'error', shortId: jobId, status: 'FAILED', error });
      }
    });

    socket.on('disconnect', async () => {
      logger.info(`User disconnected: ${socket.id}`);
      if (socket.userType === 'printer' && socket.machineId) {
        try {
          const room = io.sockets.adapter.rooms.get(`machine_${socket.machineId}`);
          let hasOtherPrinter = false;
          if (room) {
            for (const sid of room) {
              const s = io.sockets.sockets.get(sid);
              if (s && s.id !== socket.id && s.userType === 'printer') {
                hasOtherPrinter = true;
                break;
              }
            }
          }
          if (!hasOtherPrinter) {
            await prisma.machine.update({
              where: { id: socket.machineId },
              data: { healthStatus: 'OFFLINE' }
            });
          }
        } catch (err) {
          logger.error(`Error marking machine ${socket.machineId} OFFLINE:`, err);
        }
      }
    });
  });
};

setupSockets.deriveMachineHealth = deriveMachineHealth;
module.exports = setupSockets;
