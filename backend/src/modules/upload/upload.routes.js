const express = require('express');
const multer = require('multer');
const path = require('path');
const uploadController = require('./upload.controller');
const AppError = require('../../utils/AppError');
const { getStorage } = require('../../utils/storage');
const { requireSessionOrUser } = require('../../middlewares/session');

const router = express.Router();

const ALLOWED_MIMETYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'application/octet-stream', // E2E encrypted payloads
]);

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.jpg', '.jpeg', '.png', '.bin',
]);

const upload = multer({
  storage: getStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB limit
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_MIMETYPES.has(file.mimetype) || (file.mimetype === '' && ALLOWED_EXTENSIONS.has(ext))) {
      cb(null, true);
    } else {
      cb(new AppError(`Unsupported file type (${file.mimetype || ext}). Allowed: PDF, Images, Word, PPT, Excel, TXT.`, 400), false);
    }
  }
});

router.post('/', requireSessionOrUser, upload.single('file'), uploadController.handleUpload);

module.exports = router;
