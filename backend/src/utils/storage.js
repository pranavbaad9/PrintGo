const { S3Client, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const multer = require('multer');
const multerS3 = require('multer-s3');
const path = require('path');
const fs = require('fs');
const { randomUUID: uuidv4 } = require('crypto');
const logger = require('./logger');

const S3_BUCKET = process.env.AWS_S3_BUCKET || process.env.AWS_S3_BUCKET_NAME;
// Works with AWS S3 as well as S3-compatible providers (Cloudflare R2, DigitalOcean Spaces, MinIO)
const useS3 = Boolean(S3_BUCKET);

let s3Client;
if (useS3) {
  const clientConfig = {
    region: process.env.AWS_REGION || (process.env.S3_ENDPOINT ? 'auto' : 'ap-south-1'),
  };
  if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    clientConfig.credentials = {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    };
  }
  if (process.env.S3_ENDPOINT) {
    clientConfig.endpoint = process.env.S3_ENDPOINT;
    clientConfig.forcePathStyle = process.env.S3_FORCE_PATH_STYLE !== 'false';
  }
  s3Client = new S3Client(clientConfig);
  logger.info(`Storage Service initialized with S3-compatible object storage (${process.env.S3_ENDPOINT || 'AWS S3'})`);
} else {
  logger.info('Storage Service initialized with Local Disk (AWS_S3_BUCKET not set)');
}

const getSafeExtension = (mimetype, originalname = '') => {
  const map = {
    'application/pdf': '.pdf',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-powerpoint': '.ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/plain': '.txt',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'application/octet-stream': '.bin',
  };
  if (map[mimetype]) return map[mimetype];
  const ext = path.extname(originalname || '').toLowerCase();
  const allowedExts = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.jpg', '.jpeg', '.png', '.bin'];
  return allowedExts.includes(ext) ? ext : '.bin';
};

const getStorage = () => {
  if (useS3) {
    return multerS3({
      s3: s3Client,
      bucket: S3_BUCKET,
      metadata: function (req, file, cb) {
        cb(null, { fieldName: file.fieldname });
      },
      key: function (req, file, cb) {
        const ext = getSafeExtension(file.mimetype, file.originalname);
        cb(null, `uploads/${uuidv4()}${ext}`);
      }
    });
  }

  return multer.diskStorage({
    destination: function (req, file, cb) {
      const uploadDir = path.join(__dirname, '../../uploads');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
      const ext = getSafeExtension(file.mimetype, file.originalname);
      cb(null, `${uuidv4()}${ext}`);
    }
  });
};

const resolveUploadedFileUrl = (req) => {
  if (useS3 && process.env.S3_PUBLIC_URL && req.file?.key) {
    return `${process.env.S3_PUBLIC_URL.replace(/\/+$/, '')}/${req.file.key}`;
  }
  if (useS3 && req.file?.key) {
    const baseName = path.basename(req.file.key);
    if (process.env.PUBLIC_API_URL) {
      return `${process.env.PUBLIC_API_URL.replace(/\/+$/, '')}/uploads/${baseName}`;
    }
    return `${req.protocol}://${req.get('host')}/uploads/${baseName}`;
  }
  if (req.file?.location) {
    return req.file.location;
  }
  if (process.env.PUBLIC_API_URL) {
    return `${process.env.PUBLIC_API_URL.replace(/\/+$/, '')}/uploads/${req.file.filename}`;
  }
  return `${req.protocol}://${req.get('host')}/uploads/${req.file.filename}`;
};

const getObjectStream = async (key) => {
  if (!useS3 || !s3Client) {
    throw new Error('S3 object storage is not configured');
  }
  const response = await s3Client.send(new GetObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  }));
  return {
    stream: response.Body,
    contentType: response.ContentType,
  };
};

const getObjectBuffer = async (key) => {
  const { stream } = await getObjectStream(key);
  const bytes = await stream.transformToByteArray();
  return Buffer.from(bytes);
};

const extractS3Key = (filename) => {
  if (!filename) return null;
  if (isRemoteObjectUrl(filename)) {
    const url = new URL(filename);
    let key = url.pathname.replace(/^\/+/, '');
    if (process.env.S3_FORCE_PATH_STYLE !== 'false' && key.startsWith(`${S3_BUCKET}/`)) {
      key = key.slice(S3_BUCKET.length + 1);
    }
    return key || null;
  }
  try {
    const pathname = filename.startsWith('http://') || filename.startsWith('https://')
      ? new URL(filename).pathname
      : filename;
    if (pathname.startsWith('/uploads/')) {
      return `uploads/${path.basename(pathname)}`;
    }
  } catch {
    return null;
  }
  return `uploads/${path.basename(filename)}`;
};

const isRemoteObjectUrl = (filename) => {
  if (!filename.startsWith('http://') && !filename.startsWith('https://')) return false;
  try {
    const parsed = new URL(filename);
    if (parsed.hostname.endsWith('.amazonaws.com') || parsed.hostname.endsWith('.r2.cloudflarestorage.com')) {
      return true;
    }
    if (process.env.S3_PUBLIC_URL) {
      try {
        if (parsed.origin === new URL(process.env.S3_PUBLIC_URL).origin) return true;
      } catch {}
    }
    if (process.env.S3_ENDPOINT) {
      try {
        if (parsed.origin === new URL(process.env.S3_ENDPOINT).origin) return true;
      } catch {}
    }
  } catch {
    return false;
  }
  return false;
};

const deleteFile = async (filename) => {
  if (!filename) return;

  try {
    if (useS3) {
      const key = extractS3Key(filename);
      if (key) {
        await s3Client.send(new DeleteObjectCommand({
          Bucket: S3_BUCKET,
          Key: key
        }));
        logger.info(`Deleted object storage file: ${key}`);
      }
    } else if (isRemoteObjectUrl(filename)) {
      logger.warn(`Cannot delete remote object ${filename} because object storage is not configured`);
      return;
    }

    if (!isRemoteObjectUrl(filename)) {
      const filePath = filename.startsWith('/uploads/')
        ? path.join(__dirname, '..', '..', filename)
        : path.join(__dirname, '..', '..', 'uploads', path.basename(filename));

      if (fs.existsSync(filePath)) {
        fs.unlink(filePath, (err) => {
          if (err) logger.error(`Failed to delete local file: ${filePath}`, err);
          else logger.info(`Deleted local file: ${filePath}`);
        });
      }
    }
  } catch (error) {
    logger.error(`Error deleting file ${filename}:`, error);
  }
};

module.exports = {
  getStorage,
  resolveUploadedFileUrl,
  getObjectStream,
  getObjectBuffer,
  extractS3Key,
  deleteFile,
  useS3,
  S3_BUCKET
};
