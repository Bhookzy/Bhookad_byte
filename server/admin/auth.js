'use strict';
const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, HttpError, forbidden, sha256 } = require('../lib/util');
const { text } = require('../lib/schemas');
const { verifyPassword, dummyVerify, hashPassword, passwordProblem } = require('../lib/security');
const { createAdmin } = require('../lib/admins');
const { createSession, destroySession, requireAdmin, audit } = require('../middleware/auth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');
const config = require('../config');

const router = express.Router();
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 30, name: 'login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const meView = (a) => ({ id: a.id, email: a.email, full_name: a.full_name, role: a.role, restaurant_ids: a.restaurantIds });

function safeKeyEq(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

router.get('/setup-status', asyncH(async (req, res) => {
  const n = (await db.query('SELECT count(*)::int AS n FROM admin_users')).rows[0].n;
  res.json({ needs_setup: n === 0 });
}));

router.post('/setup', loginLimit, asyncH(async (req, res) => {
  const b = parse(z.object({
    full_name: text(2, 80),
    email: z.string().trim().toLowerCase().email('Enter a valid Admin ID email address').max(120),
    password: z.string().max(200),
    recovery_key: z.string().trim().min(6, 'Recovery key must be at least 6 characters').max(100),
  }), req.body);
  const problem = passwordProblem(b.password);
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const uid = await db.tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727009)');
    const n = (await c.query('SELECT count(*)::int AS n FROM admin_users')).rows[0].n;
    if (n > 0) throw forbidden('Initial admin setup is already complete. Please sign in.');
    const existing = (await c.query('SELECT id FROM users WHERE lower(email) = $1', [b.email])).rows[0];
    if (existing) throw new HttpError(409, 'This email is already in use. Choose a different Admin ID email.', 'EMAIL_IN_USE');
    const pwHash = await hashPassword(b.password);
    const recHash = await hashPassword(b.recovery_key);
    const u = (await c.query(
      `INSERT INTO users(kind, email, full_name, password_hash) VALUES ('admin', $1, $2, $3) RETURNING id`,
      [b.email, b.full_name, pwHash],
    )).rows[0];
    await c.query('INSERT INTO admin_users(user_id, role, recovery_hash) VALUES ($1, $2, $3)', [u.id, 'owner', recHash]);
    return u.id;
  });

  const token = await createSession(uid, req);
  await db.query('UPDATE admin_users SET last_login_at = now() WHERE user_id = $1', [uid]);
  setSessionCookie(req, res, 'admin', token, config.sessionTtlHours * 3600 * 1000);
  req.admin = { id: uid };
  await audit(req, 'admin_initial_setup', 'user', uid);
  res.status(201).json({ user: meView({ id: uid, email: b.email, full_name: b.full_name, role: 'owner', restaurantIds: [] }) });
}));

router.post('/forgot-password', loginLimit, asyncH(async (req, res) => {
  const b = parse(z.object({
    email: z.string().trim().toLowerCase().max(200),
    recovery_key: z.string().trim().min(1, 'Enter your recovery key').max(200),
    new_password: z.string().max(200),
  }), req.body);
  const problem = passwordProblem(b.new_password);
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const attemptKey = `forgot:${b.email}`;
  const fails = (await db.query(
    `SELECT (SELECT count(*)::int FROM login_attempts WHERE identifier = $1 AND NOT success AND created_at > now() - interval '15 minutes') AS acct,
            (SELECT count(*)::int FROM login_attempts WHERE ip = $2 AND NOT success AND created_at > now() - interval '15 minutes') AS ip`,
    [attemptKey, req.ip],
  )).rows[0];
  if (fails.acct >= MAX_FAILS_PER_ACCOUNT || fails.ip >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, 'Too many password reset attempts. Please wait 15 minutes and try again.', 'LOCKED');
  }

  const user = (await db.query(
    `SELECT u.id, u.email, u.is_active, a.recovery_hash
       FROM users u JOIN admin_users a ON a.user_id = u.id
      WHERE lower(u.email) = $1 AND u.kind = 'admin'`,
    [b.email],
  )).rows[0];

  let ok = false;
  if (user && user.is_active) {
    if (user.recovery_hash) ok = await verifyPassword(b.recovery_key, user.recovery_hash);
    else await dummyVerify(b.recovery_key);
    if (!ok && config.adminResetKey) ok = safeKeyEq(b.recovery_key, config.adminResetKey);
  } else {
    await dummyVerify(b.recovery_key);
  }

  await db.query('INSERT INTO login_attempts(identifier, ip, success) VALUES ($1,$2,$3)', [attemptKey, req.ip, ok]);
  if (!ok) throw new HttpError(401, 'Incorrect Admin ID or recovery key.', 'BAD_RECOVERY');

  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(b.new_password)]);
  await db.query('DELETE FROM admin_sessions WHERE user_id = $1', [user.id]);
  await db.query('DELETE FROM login_attempts WHERE identifier = ANY($1)', [[user.email, attemptKey]]);
  req.admin = { id: user.id };
  await audit(req, 'forgot_password_reset', 'user', user.id);
  res.json({ ok: true, message: 'Password has been reset. You can sign in with your new password now.' });
}));

router.post('/login', loginLimit, asyncH(async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }), req.body);
  const lockMsg = 'Too many failed sign-in attempts. Please wait 15 minutes and try again.';

  const fails = (await db.query(
    `SELECT (SELECT count(*)::int FROM login_attempts WHERE identifier = $1 AND NOT success AND created_at > now() - interval '15 minutes') AS acct,
            (SELECT count(*)::int FROM login_attempts WHERE ip = $2 AND NOT success AND created_at > now() - interval '15 minutes') AS ip`, [email, req.ip])).rows[0];
  if (fails.acct >= MAX_FAILS_PER_ACCOUNT || fails.ip >= MAX_FAILS_PER_IP) throw new HttpError(429, lockMsg, 'LOCKED');

  const user = (await db.query(
    `SELECT u.id, u.email, u.full_name, u.password_hash, u.is_active, a.role FROM users u JOIN admin_users a ON a.user_id = u.id
      WHERE lower(u.email) = $1 AND u.kind = 'admin'`, [email])).rows[0];
  let ok = false;
  if (user && user.is_active) ok = await verifyPassword(password, user.password_hash);
  else await dummyVerify(password);        // same timing whether or not the account exists

  await db.query('INSERT INTO login_attempts(identifier, ip, success) VALUES ($1,$2,$3)', [email, req.ip, ok]);
  if (!ok) throw new HttpError(401, 'Incorrect email or password.', 'BAD_LOGIN');

  const token = await createSession(user.id, req);
  await db.query('UPDATE admin_users SET last_login_at = now() WHERE user_id = $1', [user.id]);
  await db.query(`DELETE FROM admin_sessions WHERE expires_at < now()`);
  setSessionCookie(req, res, 'admin', token, config.sessionTtlHours * 3600 * 1000);
  req.admin = { id: user.id };
  await audit(req, 'login', 'user', user.id);
  const restaurantIds = user.role === 'owner' ? [] : (await db.query('SELECT restaurant_id FROM admin_restaurants WHERE admin_user_id = $1', [user.id])).rows.map((r) => r.restaurant_id);
  res.json({ user: meView({ ...user, restaurantIds }) });
}));

router.post('/logout', asyncH(async (req, res) => {
  await destroySession(getSessionToken(req, 'admin'));
  clearSessionCookie(req, res, 'admin');
  res.json({ ok: true });
}));

router.get('/me', asyncH(async (req, res) => {
  if (!req.admin) throw new HttpError(401, 'Not signed in.', 'UNAUTHENTICATED');
  res.json({ user: meView(req.admin) });
}));

// Single-round-trip boot endpoint for /admin (avoids sequential /me 401 -> /setup-status waterfall)
router.get('/session', asyncH(async (req, res) => {
  if (req.admin) {
    return res.json({ authenticated: true, needs_setup: false, user: meView(req.admin) });
  }
  const n = (await db.query('SELECT count(*)::int AS n FROM admin_users')).rows[0].n;
  res.json({ authenticated: false, needs_setup: n === 0, user: null });
}));

router.post('/change-password', requireAdmin, asyncH(async (req, res) => {
  const body = parse(z.object({ current_password: z.string().max(200), new_password: z.string().max(200) }), req.body);
  const problem = passwordProblem(body.new_password);
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');
  const row = (await db.query('SELECT password_hash FROM users WHERE id = $1', [req.admin.id])).rows[0];
  if (!(await verifyPassword(body.current_password, row.password_hash))) throw new HttpError(400, 'Your current password is incorrect.', 'BAD_PASSWORD');
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.admin.id, await hashPassword(body.new_password)]);
  // sign out every other device
  const token = getSessionToken(req, 'admin');
  if (token) await db.query('DELETE FROM admin_sessions WHERE user_id = $1 AND token_hash <> $2', [req.admin.id, require('../lib/util').sha256(token)]);
  await audit(req, 'change_password', 'user', req.admin.id);
  res.json({ ok: true });
}));

router.post('/recovery-key', requireAdmin, asyncH(async (req, res) => {
  const b = parse(z.object({
    current_password: z.string().max(200),
    recovery_key: z.string().trim().min(6, 'Recovery key must be at least 6 characters').max(100),
  }), req.body);
  const row = (await db.query('SELECT password_hash FROM users WHERE id = $1', [req.admin.id])).rows[0];
  if (!row || !(await verifyPassword(b.current_password, row.password_hash))) {
    throw new HttpError(400, 'Your current password is incorrect.', 'BAD_PASSWORD');
  }
  await db.query('UPDATE admin_users SET recovery_hash = $2 WHERE user_id = $1', [req.admin.id, await hashPassword(b.recovery_key)]);
  await audit(req, 'recovery_key_update', 'user', req.admin.id);
  res.json({ ok: true });
}));

module.exports = router;
