const fs = require('fs');
const path = require('path');
const { Queue, QueueEvents } = require('bullmq');
const { connection, isRedisAvailable } = require('../../services/redisClient');
const { signFileToken } = require('../../utils/fileToken');
const { resolveUploadedFileUrl, useS3, getObjectBuffer } = require('../../utils/storage');
const uploadService = require('./upload.service');

let uploadQueue = null;
let sharedQueueEvents = null;

const getQueuePair = () => {
  if (!connection || !isRedisAvailable()) return null;
  if (!uploadQueue) {
    uploadQueue = new Queue('uploadQueue', { connection });
  }
  if (!sharedQueueEvents) {
    sharedQueueEvents = new QueueEvents('uploadQueue', { connection });
    sharedQueueEvents.on('error', () => {}); // Prevent unhandled error crashes
  }
  return { uploadQueue, sharedQueueEvents };
};

const handleUpload = async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400);
      throw new Error('No file uploaded.');
    }

    const fileUrl = resolveUploadedFileUrl(req);
    const safeOriginalName = path.basename(req.file.originalname || 'document').slice(0, 255);
    const isEncrypted = req.body.isEncrypted === 'true';
    const claimedPages = Math.max(1, Math.min(5000, parseInt(req.body.claimedPages, 10) || 1));
    const blankPages = Math.max(0, Math.min(500, parseInt(req.body.blankPages, 10) || 0));

    let localBuffer = null;
    if (!isEncrypted && req.file.path && fs.existsSync(req.file.path)) {
      localBuffer = await fs.promises.readFile(req.file.path);
    } else if (!isEncrypted && useS3 && req.file.key) {
      localBuffer = await getObjectBuffer(req.file.key);
    }

    let pages = 1;
    const pair = getQueuePair();
    if (pair && !isEncrypted && !localBuffer) {
      try {
        const job = await Promise.race([
          pair.uploadQueue.add('countPages', { fileUrl, mimetype: req.file.mimetype }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Redis enqueue timeout')), 2500))
        ]);
        pages = await Promise.race([
          job.waitUntilFinished(pair.sharedQueueEvents),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Upload worker timeout')), 6000))
        ]);
      } catch {
        pages = await uploadService.getPageCount(fileUrl, req.file.mimetype, isEncrypted, claimedPages, localBuffer);
      }
    } else {
      pages = await uploadService.getPageCount(fileUrl, req.file.mimetype, isEncrypted, claimedPages, localBuffer);
    }

    const fileToken = signFileToken({
      filename: fileUrl,
      mimetype: req.file.mimetype,
      size: req.file.size,
      pages,
      isEncrypted,
      blankPages,
    });

    res.json({
      success: true,
      file: {
        filename: fileUrl,
        originalName: safeOriginalName,
        size: req.file.size,
        mimetype: req.file.mimetype,
        pages,
        blankPages,
        isEncrypted,
        fileToken,
      }
    });
  } catch (error) {
    next(error);
  }
};

const closeUploadQueues = async () => {
  const closers = [];
  if (sharedQueueEvents) {
    closers.push(sharedQueueEvents.close().catch(() => {}));
    sharedQueueEvents = null;
  }
  if (uploadQueue) {
    closers.push(uploadQueue.close().catch(() => {}));
    uploadQueue = null;
  }
  await Promise.all(closers);
};

module.exports = { handleUpload, closeUploadQueues };
