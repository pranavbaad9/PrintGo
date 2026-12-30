const path = require('path');
const fs = require('fs');
const prisma = require('../../utils/prisma');
const AppError = require('../../utils/AppError');
const { useS3, getObjectStream } = require('../../utils/storage');

const serveDocument = async (req, res, next) => {
  try {
    const filename = path.basename(req.params.filename || '');
    if (!filename) {
      return next(new AppError('Filename is required', 400));
    }

    // fileAuth middleware ensures req.user, req.session, or req.machine is present
    
    // Find the document and its associated print job
    const document = await prisma.document.findFirst({
      where: { filename: { endsWith: filename } },
      include: {
        printJobs: {
          include: {
            machine: true
          }
        }
      }
    });

    if (!document) {
      return next(new AppError('File not found', 404));
    }

    // Ownership Validation
    let isAuthorized = false;

    if (req.machine) {
      // Requested by a Printer Agent (Machine)
      if (document.printJobs && document.printJobs.length > 0) {
        isAuthorized = document.printJobs.some(job => job.machineId === req.machine.id);
      }
    } else if (req.session) {
      // Security: Mobile sessions DO NOT need to download the physical file again.
      // Blocking session downloads physically prevents any possibility of BOLA/IDOR on files.
      // Only the authenticated Printer Agent (req.machine) or Admin (req.user) can download.
      isAuthorized = false;
    } else if (req.user) {
      // Requested by an Admin User
      if (req.user.role === 'SUPERADMIN') {
        isAuthorized = true;
      } else {
        // Normal admin can only view files for their company's machines
        if (document.printJobs && document.printJobs.length > 0) {
          isAuthorized = document.printJobs.some(job => job.machine && job.machine.companyId === req.user.companyId);
        }
      }
    }

    if (!isAuthorized) {
      return next(new AppError('Access denied: You do not have permission to view this file', 403));
    }

    if (useS3) {
      try {
        const s3Key = `uploads/${filename}`;
        const { stream, contentType } = await getObjectStream(s3Key);
        res.setHeader('Content-Type', contentType || document.mimetype || 'application/octet-stream');
        stream.on('error', (streamErr) => {
          if (!res.headersSent) {
            next(streamErr);
          } else {
            res.end();
          }
        });
        stream.pipe(res);
        return;
      } catch (s3Err) {
        const code = s3Err?.name || s3Err?.Code || s3Err?.$metadata?.httpStatusCode;
        if (code !== 'NoSuchKey' && code !== 404) {
          return next(s3Err);
        }
        // Fallback to local disk if file was uploaded before S3 was enabled
      }
    }

    const uploadsDir = path.join(__dirname, '../../../uploads');
    const filePath = path.join(uploadsDir, filename);

    if (!fs.existsSync(filePath)) {
      return next(new AppError('File not found on disk', 404));
    }

    res.sendFile(filePath);
  } catch (error) {
    next(error);
  }
};

module.exports = {
  serveDocument
};
