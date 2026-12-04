'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, HttpError } = require('../lib/util');
const { verifyPassword, dummyVerify, hashPassword, passwordProblem } = require('../lib/security');
const { createSession, destroySession, requireAdmin, audit } = require('../middleware/auth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');
const config = require('../config');

const router = express.Router();
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 30, name: 'login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const meView = (a) => ({ id: a.id, email: a.email, full_name: a.full_name, role: a.role, restaurant_ids: a.restaurantIds });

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

module.exports = router;
