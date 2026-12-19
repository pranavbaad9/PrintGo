const Redis = require('ioredis');

let connection = null;
let redisHealthy = false;
let redisDisabledReason = null;

if (process.env.REDIS_HOST && process.env.DISABLE_REDIS !== 'true' && process.env.NODE_ENV !== 'test') {
  const redisOptions = {
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT ? parseInt(process.env.REDIS_PORT, 10) : 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null, // Required by BullMQ
    connectTimeout: 5000,
    retryStrategy: (times) => {
      if (redisDisabledReason || times > 5) {
        return null; // Stop retrying if quota exhausted or repeatedly unreachable
      }
      return Math.min(times * 500, 5000);
    },
    tls: process.env.REDIS_HOST.includes('upstash') ? {} : undefined,
  };

  connection = new Redis(redisOptions);

  connection.on('ready', () => {
    redisHealthy = true;
    redisDisabledReason = null;
  });

  connection.on('error', (err) => {
    const msg = err?.message || String(err);
    if (msg.includes('max requests limit exceeded') || msg.includes('NOPERM') || msg.includes('WRONGPASS')) {
      redisDisabledReason = msg;
      redisHealthy = false;
      console.warn(`Redis disabled (${msg}) — running cleanly on in-memory queue fallback.`);
      try {
        connection.disconnect();
      } catch {}
    } else {
      redisHealthy = false;
      console.error('Redis connection error:', msg);
    }
  });

  connection.on('close', () => {
    redisHealthy = false;
  });
}

const isRedisAvailable = () => Boolean(connection && redisHealthy && !redisDisabledReason);

const closeRedis = async () => {
  if (!connection) return;
  try {
    await Promise.race([
      connection.quit(),
      new Promise((resolve) => setTimeout(resolve, 2000))
    ]);
  } catch {
    try {
      connection.disconnect();
    } catch {}
  }
};

module.exports = { connection, isRedisAvailable, closeRedis };
