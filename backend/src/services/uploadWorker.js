const { Worker } = require('bullmq');
const { connection } = require('./redisClient');
const uploadService = require('../modules/upload/upload.service');

const initUploadWorker = () => {
  if (!connection || process.env.NODE_ENV === 'test') {
    return null;
  }

  try {
    const worker = new Worker('uploadQueue', async (job) => {
      const { fileUrl, mimetype } = job.data;
      return await uploadService.getPageCount(fileUrl, mimetype);
    }, { connection, concurrency: 5 });

    worker.on('failed', (job, err) => {
      console.error(`Upload Job ${job?.id} failed with error ${err.message}`);
    });
    worker.on('error', () => {});

    return worker;
  } catch (err) {
    console.warn('Upload worker disabled:', err.message);
    return null;
  }
};

module.exports = { initUploadWorker };
