const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.bin'
]);

const OFFICE_EXTENSIONS = new Set(['.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt']);

const isValidPrinterName = (printerName) => {
  if (!printerName || typeof printerName !== 'string') return false;
  return /^[a-zA-Z0-9_\-\s().]+$/.test(printerName);
};

const isValidJobId = (jobId) => {
  if (!jobId || typeof jobId !== 'string') return false;
  return /^[a-zA-Z0-9_-]+$/.test(jobId);
};

/**
 * Strips whitespace from custom page ranges and rejects non-numeric/range characters.
 */
const sanitizeCustomRange = (customRange) => {
  if (!customRange || typeof customRange !== 'string') return '';
  const stripped = customRange.replace(/\s+/g, '');
  return /^[0-9,-]+$/.test(stripped) ? stripped : '';
};

/**
 * Prevents SSRF by ensuring downloaded print files originate only from the configured
 * PrintGo backend /uploads/ path or trusted S3 / R2 / object storage domains.
 */
const isTrustedDownloadUrl = (fileUrl, backendUrl = process.env.BACKEND_URL || 'http://localhost:5000') => {
  if (!fileUrl || typeof fileUrl !== 'string') return false;
  if (fileUrl.startsWith('/uploads/') && !fileUrl.includes('..')) return true;

  try {
    const parsed = new URL(fileUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

    const backendParsed = new URL(backendUrl);
    if (
      parsed.origin === backendParsed.origin
      && /^\/uploads\/[a-zA-Z0-9._-]+$/.test(parsed.pathname)
      && !parsed.pathname.includes('..')
    ) {
      return true;
    }

    if (
      parsed.protocol === 'https:'
      && (parsed.hostname.endsWith('.amazonaws.com') || parsed.hostname.endsWith('.r2.cloudflarestorage.com'))
    ) {
      return true;
    }

    const extraUrls = [process.env.S3_PUBLIC_URL, ...(process.env.TRUSTED_FILE_HOSTS || '').split(',')]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    for (const candidate of extraUrls) {
      try {
        const host = candidate.includes('://') ? new URL(candidate).hostname : candidate.split(':')[0];
        if (parsed.protocol === 'https:' && parsed.hostname === host) return true;
      } catch {}
    }

    return false;
  } catch {
    return false;
  }
};

module.exports = {
  ALLOWED_EXTENSIONS,
  OFFICE_EXTENSIONS,
  isValidPrinterName,
  isValidJobId,
  sanitizeCustomRange,
  isTrustedDownloadUrl,
};
