'use strict';
const db = require('../db');
const config = require('../config');
const { HttpError, randomToken, sha256 } = require('../lib/util');
const { CUST_COOKIE, cookieOptions, getSessionToken } = require('../lib/sessionCookie');

const custCookieOptions = cookieOptions;

async function createCustomerSession(userId, req) {
  const token = randomToken(32);
  const idleMs = config.customerSessionTtlDays * 86400 * 1000;
  await db.query(
    `INSERT INTO customer_sessions (token_hash, user_id, expires_at, ip, user_agent)
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval, $4, $5)`,
    [sha256(token), userId, String(idleMs), req.ip, String(req.get('user-agent') || '').slice(0, 250)],
  );
  return token;
}

async function destroyCustomerSession(token) {
  if (token && typeof token === 'string') {
    await db.query('DELETE FROM customer_sessions WHERE token_hash = $1', [sha256(token)]);
  }
}

/** Loads req.customer from the customer session cookie (if any). Does not reject. */
async function attachCustomer(req, res, next) {
  try {
    const token = getSessionToken(req, 'customer');
    if (!token || typeof token !== 'string' || token.length > 120) return next();
    const { rows } = await db.query(
      `SELECT s.id AS session_id, s.created_at AS session_created, s.last_seen_at,
              u.id, u.email, u.phone, u.full_name, u.is_active, u.created_at, u.last_login_at
         FROM customer_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.kind = 'customer'`,
      [sha256(token)],
    );
    const s = rows[0];
    if (!s || !s.is_active) return next();
    const absolute = new Date(s.session_created).getTime() + config.customerSessionMaxDays * 86400000;
    if (Date.now() > absolute) {
      await destroyCustomerSession(token);
      return next();
    }
    if (Date.now() - new Date(s.last_seen_at).getTime() > 60000) {
      await db.query(
        `UPDATE customer_sessions
            SET last_seen_at = now(),
                expires_at = LEAST(now() + ($2 || ' milliseconds')::interval, $3::timestamptz)
          WHERE id = $1`,
        [s.session_id, String(config.customerSessionTtlDays * 86400 * 1000), new Date(absolute).toISOString()],
      );
    }
    req.customer = {
      id: s.id,
      email: s.email,
      phone: s.phone,
      full_name: s.full_name,
      created_at: s.created_at,
      last_login_at: s.last_login_at,
    };
    next();
  } catch (e) {
    next(e);
  }
}

function requireCustomer(req, res, next) {
  if (!req.customer) return next(new HttpError(401, 'Please sign in to continue.', 'UNAUTHENTICATED'));
  next();
}

module.exports = {
  CUST_COOKIE,
  custCookieOptions,
  createCustomerSession,
  destroyCustomerSession,
  attachCustomer,
  requireCustomer,
};
