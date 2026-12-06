'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, HttpError, conflict, sha256 } = require('../lib/util');
const { text, phone, normalisePhone } = require('../lib/schemas');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/security');
const { getSettings } = require('../lib/settings');
const { originCheck, attachAdmin } = require('../middleware/auth');
const {
  createCustomerSession, destroyCustomerSession, requireCustomer,
} = require('../middleware/customerAuth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(originCheck);

const signupLimit = rateLimit({ windowMs: 15 * 60_000, max: 20, name: 'cust_signup', message: 'Too many sign-up attempts. Please wait 15 minutes.' });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 30, name: 'cust_login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const customerMeView = (u) => ({
  id: u.id,
  full_name: u.full_name,
  email: u.email,
  phone: u.phone,
  created_at: u.created_at,
  last_login_at: u.last_login_at,
});

const signupSchema = z.object({
  full_name: text(2, 80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  phone,
  password: z.string().max(200),
});

const loginSchema = z.object({
  identifier: z.string().trim().max(120).optional(),
  email: z.string().trim().max(120).optional(),
  password: z.string().min(1, 'Password is required').max(200),
});

router.get('/branding', attachAdmin, asyncH(async (req, res) => {
  const s = await getSettings();
  res.json({
    business: { name: s.business.name, tagline: s.business.tagline, service_area_text: s.business.service_area_text },
    branding: { logo_url: s.branding.logo_url, hero_title: s.branding.hero_title },
    ...(req.admin ? { admin: { role: req.admin.role, full_name: req.admin.full_name } } : {}),
  });
}));

router.get('/me', requireCustomer, attachAdmin, asyncH(async (req, res) => {
  res.json({
    user: customerMeView(req.customer),
    ...(req.admin ? { admin: { role: req.admin.role, full_name: req.admin.full_name } } : {}),
  });
}));

router.post('/signup', signupLimit, asyncH(async (req, res) => {
  const b = parse(signupSchema, req.body);
  const problem = passwordProblem(b.password, { min: 8 });
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const pwHash = await hashPassword(b.password);
  const user = await db.tx(async (client) => {
    const emailTaken = (await client.query('SELECT 1 FROM users WHERE lower(email) = $1', [b.email])).rows[0];
    if (emailTaken) throw conflict('An account with this email already exists. Please sign in.', 'EMAIL_IN_USE');

    const phoneTaken = (await client.query(`SELECT 1 FROM users WHERE phone = $1 AND kind = 'customer'`, [b.phone])).rows[0];
    if (phoneTaken) throw conflict('An account with this mobile number already exists. Please sign in.', 'PHONE_IN_USE');

    const inserted = (await client.query(
      `INSERT INTO users (kind, email, phone, full_name, password_hash, last_login_at)
       VALUES ('customer', $1, $2, $3, $4, now())
       RETURNING id, email, phone, full_name, created_at, last_login_at`,
      [b.email, b.phone, b.full_name, pwHash],
    )).rows[0];

    await client.query(
      `INSERT INTO customers (user_id, phone, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (phone) DO UPDATE
       SET user_id = COALESCE(customers.user_id, EXCLUDED.user_id),
           name = EXCLUDED.name`,
      [inserted.id, b.phone, b.full_name],
    );
    return inserted;
  });

  const token = await createCustomerSession(user.id, req);
  setSessionCookie(req, res, 'customer', token, config.customerSessionTtlDays * 86400 * 1000);
  res.status(201).json({ user: customerMeView(user) });
}));

router.post('/login', loginLimit, asyncH(async (req, res) => {
  const b = parse(loginSchema, req.body);
  const rawIdent = (b.identifier || b.email || '').trim();
  if (!rawIdent) throw new HttpError(400, 'Enter your email address or 10-digit mobile number.', 'VALIDATION');

  const normPhone = normalisePhone(rawIdent);
  const isPhone = /^[6-9]\d{9}$/.test(normPhone) && !rawIdent.includes('@');
  const identValue = isPhone ? normPhone : rawIdent.toLowerCase();
  const attemptKey = `cust:${identValue}`;
  const lockMsg = 'Too many failed sign-in attempts. Please wait 15 minutes and try again.';

  const fails = (await db.query(
    `SELECT (SELECT count(*)::int FROM login_attempts WHERE identifier = $1 AND NOT success AND created_at > now() - interval '15 minutes') AS acct,
            (SELECT count(*)::int FROM login_attempts WHERE ip = $2 AND NOT success AND created_at > now() - interval '15 minutes') AS ip`,
    [attemptKey, req.ip],
  )).rows[0];
  if (fails.acct >= MAX_FAILS_PER_ACCOUNT || fails.ip >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, lockMsg, 'LOCKED');
  }

  const sql = isPhone
    ? `SELECT id, email, phone, full_name, password_hash, is_active, created_at, last_login_at
         FROM users WHERE phone = $1 AND kind = 'customer'`
    : `SELECT id, email, phone, full_name, password_hash, is_active, created_at, last_login_at
         FROM users WHERE lower(email) = $1 AND kind = 'customer'`;
  const user = (await db.query(sql, [identValue])).rows[0];

  let ok = false;
  if (user && user.is_active && user.password_hash) ok = await verifyPassword(b.password, user.password_hash);
  else await dummyVerify(b.password);

  await db.query('INSERT INTO login_attempts(identifier, ip, success) VALUES ($1,$2,$3)', [attemptKey, req.ip, ok]);
  if (!ok) throw new HttpError(401, 'Incorrect email/mobile or password.', 'BAD_LOGIN');

  const token = await createCustomerSession(user.id, req);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  await db.query('DELETE FROM customer_sessions WHERE expires_at < now()');
  setSessionCookie(req, res, 'customer', token, config.customerSessionTtlDays * 86400 * 1000);
  res.json({ user: customerMeView({ ...user, last_login_at: new Date().toISOString() }) });
}));

router.post('/logout', asyncH(async (req, res) => {
  await destroyCustomerSession(getSessionToken(req, 'customer'));
  clearSessionCookie(req, res, 'customer');
  res.json({ ok: true });
}));

router.post('/change-password', requireCustomer, asyncH(async (req, res) => {
  const b = parse(z.object({ current_password: z.string().max(200), new_password: z.string().max(200) }), req.body);
  const problem = passwordProblem(b.new_password, { min: 8 });
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const row = (await db.query('SELECT password_hash FROM users WHERE id = $1', [req.customer.id])).rows[0];
  if (!row || !(await verifyPassword(b.current_password, row.password_hash))) {
    throw new HttpError(400, 'Your current password is incorrect.', 'BAD_PASSWORD');
  }
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.customer.id, await hashPassword(b.new_password)]);
  const token = getSessionToken(req, 'customer');
  if (token) {
    await db.query('DELETE FROM customer_sessions WHERE user_id = $1 AND token_hash <> $2', [req.customer.id, sha256(token)]);
  }
  res.json({ ok: true });
}));

module.exports = router;
