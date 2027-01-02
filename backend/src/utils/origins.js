const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:5174',
];

/**
 * Collects trusted frontend/admin origins from environment variables
 * (CORS_ORIGINS comma-separated list, FRONTEND_URL, SUPERADMIN_URL, PUBLIC_APP_URL)
 * so deployments on custom startup domains do not rely on hardcoded hosts.
 */
const getAllowedOrigins = () => {
  const origins = new Set();

  if (process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEV_ORIGINS === 'true') {
    DEV_ORIGINS.forEach((o) => origins.add(o));
  }

  const rawList = [
    process.env.CORS_ORIGINS || '',
    process.env.FRONTEND_URL || '',
    process.env.SUPERADMIN_URL || '',
    process.env.PUBLIC_APP_URL || '',
    process.env.ROOT_URL || '',
    'https://print-go.co.in',
  ]
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const item of rawList) {
    try {
      origins.add(new URL(item).origin);
    } catch {
      // Ignore malformed env entry
    }
  }

  // Legacy transition origin when CORS_ORIGINS is not explicitly locked down
  if (!process.env.CORS_ORIGINS) {
    origins.add('https://print-go-steel.vercel.app');
  }

  return Array.from(origins);
};

module.exports = { getAllowedOrigins };
