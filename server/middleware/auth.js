'use strict';
const db = require('../db');
const config = require('../config');
const { HttpError, forbidden, randomToken, sha256 } = require('../lib/util');
const { ADMIN_COOKIE, cookieOptions, getSessionToken } = require('../lib/sessionCookie');

const COOKIE = ADMIN_COOKIE;

async function createSession(userId, req) {
  const token = randomToken(32);
  const idleMs = config.sessionTtlHours * 3600 * 1000;
  await db.query(
    `INSERT INTO admin_sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES ($1,$2, now() + ($3 || ' milliseconds')::interval, $4, $5)`,
    [sha256(token), userId, String(idleMs), req.ip, String(req.get('user-agent') || '').slice(0, 250)]);
  return token;
}

async function destroySession(token) {
  if (token) await db.query('DELETE FROM admin_sessions WHERE token_hash = $1', [sha256(token)]);
}

/** Loads req.admin / req.scope from the session cookie (if any). Does not reject. */
async function attachAdmin(req, res, next) {
  try {
    const token = getSessionToken(req, 'admin');
    if (!token || typeof token !== 'string' || token.length > 120) return next();
    const { rows } = await db.query(
      `SELECT s.id AS session_id, s.created_at AS session_created, s.last_seen_at, u.id, u.email, u.full_name, u.is_active, a.role
         FROM admin_sessions s JOIN users u ON u.id = s.user_id JOIN admin_users a ON a.user_id = u.id
        WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(token)]);
    const s = rows[0];
    if (!s || !s.is_active) return next();
    const absolute = new Date(s.session_created).getTime() + config.sessionMaxDays * 86400000;
    if (Date.now() > absolute) { await destroySession(token); return next(); }
    // sliding idle expiry, written at most once a minute
    if (Date.now() - new Date(s.last_seen_at).getTime() > 60000) {
      await db.query(
        `UPDATE admin_sessions SET last_seen_at = now(), expires_at = LEAST(now() + ($2 || ' milliseconds')::interval, $3::timestamptz) WHERE id = $1`,
        [s.session_id, String(config.sessionTtlHours * 3600 * 1000), new Date(absolute).toISOString()]);
    }
    let restaurantIds = [];
    if (s.role !== 'owner') {
      restaurantIds = (await db.query('SELECT restaurant_id FROM admin_restaurants WHERE admin_user_id = $1', [s.id])).rows.map((r) => r.restaurant_id);
    }
    req.admin = { id: s.id, email: s.email, full_name: s.full_name, role: s.role, restaurantIds };
    req.scope = s.role === 'owner' ? { all: true } : { all: false, restaurantIds };
    next();
  } catch (e) { next(e); }
}

function requireAdmin(req, res, next) {
  if (!req.admin) return next(new HttpError(401, 'Please sign in.', 'UNAUTHENTICATED'));
  next();
}
function requireOwner(req, res, next) {
  if (!req.admin) return next(new HttpError(401, 'Please sign in.', 'UNAUTHENTICATED'));
  if (req.admin.role !== 'owner') return next(forbidden('Only the owner can do that.'));
  next();
}

/** Throws unless the admin may manage this restaurant. */
function assertRestaurantAccess(req, restaurantId) {
  if (req.scope.all) return;
  if (!req.scope.restaurantIds.includes(Number(restaurantId))) throw forbidden('You do not have access to this restaurant.');
}

/**
 * CSRF defence for cookie-authenticated writes (in addition to SameSite=Strict):
 * a state-changing request must come from our own origin.
 */
function originCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin') || (req.get('referer') ? new URL(req.get('referer')).origin : '');
  if (!origin) return next(new HttpError(403, 'Missing origin.', 'CSRF'));
  let host;
  try { host = new URL(origin).host; } catch (_) { return next(new HttpError(403, 'Bad origin.', 'CSRF')); }
  const allowed = new Set([req.get('host'), ...config.allowedOrigins.map((o) => { try { return new URL(o).host; } catch (_) { return o; } })]);
  if (config.trustProxy && req.get('x-forwarded-host')) {
    allowed.add(req.get('x-forwarded-host').split(',')[0].trim());
  }
  if (config.publicUrl) { try { allowed.add(new URL(config.publicUrl).host); } catch (_) { /* ignore */ } }
  if (!allowed.has(host)) return next(new HttpError(403, 'Cross-site request blocked.', 'CSRF'));
  next();
}

async function audit(req, action, entity, entityId, details) {
  try {
    await db.query(
      'INSERT INTO admin_audit_log(user_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5::jsonb,$6)',
      [req.admin ? req.admin.id : null, action, entity || null, entityId === undefined ? null : String(entityId), details ? JSON.stringify(details) : null, req.ip]);
  } catch (e) { console.error('[audit] failed', e.message); }
}

module.exports = { COOKIE, cookieOptions, createSession, destroySession, attachAdmin, requireAdmin, requireOwner, assertRestaurantAccess, originCheck, audit };
