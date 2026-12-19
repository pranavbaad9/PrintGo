const axios = require('axios');
const { PDFDocument } = require('pdf-lib');
const mammoth = require('mammoth');
const officeParser = require('officeparser');
const logger = require('../../utils/logger');
const { isTrustedFileUrl } = require('../../utils/fileToken');

const withTimeout = (promise, ms) => {
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error('Operation timed out (possible decompression bomb)')), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeout));
};

const fetchFileBuffer = async (fileUrl) => {
  if (!isTrustedFileUrl(fileUrl)) {
    throw new Error('Blocked untrusted upload URL');
  }
  const response = await axios.get(fileUrl, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxContentLength: 55 * 1024 * 1024,
  });
  return Buffer.from(response.data);
};

const getPageCount = async (fileUrl, mimetype, isEncrypted = false, claimedPages = 1, fileBuffer = null) => {
  if (isEncrypted) {
    const safeClaimed = Math.max(1, Math.min(5000, parseInt(claimedPages, 10) || 1));
    logger.info(`E2E Encrypted file detected. Using client-claimed pages (verified on edge agent): ${safeClaimed}`);
    return safeClaimed;
  }

  try {
    const buffer = fileBuffer || await fetchFileBuffer(fileUrl);

    if (mimetype === 'application/pdf') {
      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
      return pdfDoc.getPageCount();
    }

    if (mimetype.startsWith('image/')) {
      return 1;
    }

    if (mimetype === 'text/plain') {
      const text = buffer.toString('utf8');
      const lines = text.split(/\r?\n/).length;
      return Math.max(1, Math.ceil(lines / 48));
    }

    if (mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const result = await withTimeout(mammoth.extractRawText({ buffer }), 5000);
      const wordCount = (result.value || '').split(/\s+/).filter(Boolean).length;
      const estimatedPages = Math.max(1, Math.ceil(wordCount / 400));
      logger.info(`DOCX page estimation: ${wordCount} words -> ${estimatedPages} pages`);
      return estimatedPages;
    }

    if (
      mimetype === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
      mimetype === 'application/vnd.ms-powerpoint' ||
      mimetype === 'application/msword' ||
      mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      mimetype === 'application/vnd.ms-excel'
    ) {
      const parsed = await withTimeout(officeParser.parseOfficeAsync(buffer), 5000);
      const text = typeof parsed === 'string' ? parsed : String(parsed || '');
      const blocks = text.split(/\n\n+/).filter(block => block.trim().length > 0);
      const estimated = Math.max(1, mimetype.includes('presentation') || mimetype.includes('powerpoint')
        ? blocks.length
        : Math.ceil(blocks.length / 8));
      logger.info(`Office page estimation (${mimetype}): ${estimated} pages`);
      return estimated;
    }
  } catch (err) {
    logger.error('Error getting page count:', err.message);
    return Math.max(1, parseInt(claimedPages, 10) || 1);
  }

  return 1;
};

module.exports = {
  getPageCount,
  fetchFileBuffer,
};
