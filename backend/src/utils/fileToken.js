const crypto = require('crypto');

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const getSigningSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required to sign or verify upload tokens');
  }
  return secret;
};

const parseTrustedOrigins = () => {
  const hosts = new Set(['localhost', '127.0.0.1']);
  const originCandidates = [
    process.env.BACKEND_URL,
    process.env.PUBLIC_API_URL,
    process.env.PUBLIC_APP_URL,
    process.env.S3_PUBLIC_URL,
    process.env.S3_ENDPOINT,
  ].filter(Boolean);

  for (const candidate of originCandidates) {
    try { hosts.add(new URL(candidate).hostname); } catch {}
  }

  if (process.env.RENDER_EXTERNAL_HOSTNAME) {
    hosts.add(process.env.RENDER_EXTERNAL_HOSTNAME);
  }

  if (process.env.TRUSTED_FILE_HOSTS) {
    for (const raw of process.env.TRUSTED_FILE_HOSTS.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        hosts.add(trimmed.includes('://') ? new URL(trimmed).hostname : trimmed.split(':')[0]);
      } catch {}
    }
  }
  return hosts;
};

/**
 * Validates that a file URL points only to an allowed PrintGo upload endpoint
 * or configured S3 / S3-compatible (R2/Spaces) object storage (prevents SSRF).
 */
const isTrustedFileUrl = (fileUrl) => {
  if (!fileUrl || typeof fileUrl !== 'string') return false;

  if (fileUrl.startsWith('/uploads/') && !fileUrl.includes('..')) {
    return true;
  }

  let parsed;
  try {
    parsed = new URL(fileUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const allowedHosts = parseTrustedOrigins();

  // Backend /uploads/<filename> on configured hosts
  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(parsed.pathname) && !parsed.pathname.includes('..')) {
    if (allowedHosts.has(parsed.hostname) || parsed.hostname.endsWith('.onrender.com')) {
      return true;
    }
  }

  // Configured public CDN / R2 / S3 custom host (allows object keys directly under public bucket URL)
  if (process.env.S3_PUBLIC_URL) {
    try {
      if (parsed.protocol === 'https:' && parsed.origin === new URL(process.env.S3_PUBLIC_URL).origin) {
        return true;
      }
    } catch {}
  }

  if (process.env.S3_ENDPOINT) {
    try {
      if (parsed.origin === new URL(process.env.S3_ENDPOINT).origin) {
        return true;
      }
    } catch {}
  }

  // Configured AWS S3 bucket URL
  const bucket = process.env.AWS_S3_BUCKET || process.env.AWS_S3_BUCKET_NAME;
  if (bucket && parsed.protocol === 'https:' && parsed.hostname.startsWith(`${bucket}.s3`) && parsed.hostname.endsWith('.amazonaws.com')) {
    return true;
  }

  return false;
};

/**
 * Creates an HMAC-SHA256 signature binding uploaded file metadata so clients
 * cannot tamper with page counts, sizes, or URLs before job creation.
 */
const signFileToken = ({ filename, mimetype, size, pages, isEncrypted = false, blankPages = 0 }) => {
  const payload = {
    filename,
    mimetype,
    size,
    pages,
    isEncrypted: Boolean(isEncrypted),
    blankPages: Number(blankPages) || 0,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
};

/**
 * Verifies a signed upload token and confirms it matches the submitted file object.
 */
const verifyFileToken = (token, fileData) => {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, reason: 'Missing or malformed upload token' };
  }

  const [encoded, providedSig] = token.split('.');
  if (!encoded || !providedSig) {
    return { valid: false, reason: 'Malformed upload token' };
  }

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(providedSig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid upload token signature' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'Unreadable upload token payload' };
  }

  if (!payload.exp || Date.now() > payload.exp) {
    return { valid: false, reason: 'Upload token expired, please re-upload document' };
  }

  if (
    payload.filename !== fileData.filename ||
    payload.mimetype !== fileData.mimetype ||
    payload.size !== fileData.size
  ) {
    return { valid: false, reason: 'File metadata does not match verified upload' };
  }

  if (fileData.pages !== undefined && Number(fileData.pages) !== Number(payload.pages)) {
    return { valid: false, reason: 'Submitted page count does not match verified upload' };
  }

  if (fileData.blankPages !== undefined && Number(fileData.blankPages) !== Number(payload.blankPages)) {
    return { valid: false, reason: 'Submitted blank page count does not match verified upload' };
  }

  return { valid: true, payload };
};

module.exports = {
  isTrustedFileUrl,
  signFileToken,
  verifyFileToken,
};
