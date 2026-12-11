'use strict';
// Central configuration. Every secret comes from environment variables — nothing is hardcoded.
require('dotenv').config();

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function bool(v, d = false) {
  if (v === undefined || v === '') return d;
  const clean = String(v).split('#')[0].trim().toLowerCase();
  if (clean === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(clean);
}
function int(v, d) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
}

const config = {
  env: env.NODE_ENV || 'development',
  isProd,
  port: int(env.PORT, 3000),
  databaseUrl: env.DATABASE_URL || '',
  // 'require' = encrypted connection (works with Supabase/Neon/Render), 'verify' = also verify the certificate,
  // 'disable' = plain TCP (local development only). 'auto' = require when the host is not localhost.
  databaseSsl: (env.DATABASE_SSL || 'auto').toLowerCase(),
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  trustProxy: env.TRUST_PROXY === undefined ? (isProd ? 1 : false) : (/^\d+$/.test(env.TRUST_PROXY) ? int(env.TRUST_PROXY, 1) : bool(env.TRUST_PROXY)),
  cookieSecure: bool(env.COOKIE_SECURE, isProd),
  useFirebaseSessionCookie: bool(env.FIREBASE_HOSTING, Boolean(env.FUNCTION_TARGET || env.K_SERVICE)),
  sessionTtlHours: int(env.SESSION_TTL_HOURS, 12),          // idle timeout (admin)
  sessionMaxDays: int(env.SESSION_MAX_DAYS, 7),             // absolute lifetime (admin)
  customerSessionTtlDays: int(env.CUSTOMER_SESSION_TTL_DAYS, 7),
  customerSessionMaxDays: int(env.CUSTOMER_SESSION_MAX_DAYS, 30),
  timezone: env.APP_TIMEZONE || 'Asia/Kolkata',
  autoMigrate: bool(env.AUTO_MIGRATE, true),
  autoSeed: bool(env.AUTO_SEED, true),                         // load the starter menu once, into an empty database
  allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  bootstrapAdmin: {
    email: env.BOOTSTRAP_ADMIN_EMAIL || '',
    password: env.BOOTSTRAP_ADMIN_PASSWORD || '',
    name: env.BOOTSTRAP_ADMIN_NAME || 'Owner',
  },
  adminResetKey: env.ADMIN_RESET_KEY || '',
  cloudinary: {
    cloudName: env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: env.CLOUDINARY_API_KEY || '',
    apiSecret: env.CLOUDINARY_API_SECRET || '',
  },
  maxUploadBytes: int(env.MAX_UPLOAD_MB, 4) * 1024 * 1024,
  rateLimitScale: Math.max(1, int(env.RATE_LIMIT_SCALE, 1)),   // tests raise this; leave at 1 in production
  logLevel: env.LOG_LEVEL || (isProd ? 'info' : 'debug'),
};

if (!/^[A-Za-z0-9_\/+-]+$/.test(config.timezone)) throw new Error('APP_TIMEZONE is not a valid IANA time zone name');

module.exports = config;
