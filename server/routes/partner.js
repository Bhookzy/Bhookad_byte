'use strict';
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, HttpError, badRequest, notFound, conflict, forbidden, sha256, todayStr } = require('../lib/util');
const { text, optText, phone, normalisePhone, bool } = require('../lib/schemas');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/security');
const { sniff } = require('../lib/media');
const { getSettings } = require('../lib/settings');
const { changeStatus } = require('../lib/orders');
const { originCheck } = require('../middleware/auth');
const {
  createPartnerSession, destroyPartnerSession, attachPartner, requirePartner, requireApprovedPartner,
} = require('../middleware/partnerAuth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(originCheck);

const registerLimit = rateLimit({ windowMs: 15 * 60_000, max: 15, name: 'partner_register', message: 'Too many registration attempts. Please wait 15 minutes.' });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 25, name: 'partner_login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const kycUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 4 },
});

const DOC_TYPES = ['photo', 'aadhaar', 'pan', 'dl'];
const VEHICLE_TYPES = ['Bike', 'Scooter', 'EV Scooter', 'Cycle', 'Other'];

const partnerView = (p, docTypes = []) => ({
  id: p.id,
  partner_code: p.partner_code,
  full_name: p.full_name,
  phone: p.phone,
  email: p.email,
  address: p.address,
  emergency_contact: p.emergency_contact,
  vehicle_type: p.vehicle_type,
  vehicle_number: p.vehicle_number,
  aadhaar_masked: p.aadhaar_masked,
  pan_number: p.pan_number,
  dl_number: p.dl_number,
  bank_account_holder: p.bank_account_holder || null,
  bank_account_number: p.bank_account_number || null,
  bank_ifsc: p.bank_ifsc || null,
  upi_id: p.upi_id || null,
  is_online: !!p.is_online,
  last_seen_online_at: p.last_seen_online_at || null,
  current_lat: p.current_lat ?? null,
  current_lng: p.current_lng ?? null,
  location_updated_at: p.location_updated_at || null,
  status: p.status,
  rejection_reason: p.rejection_reason || null,
  terms_accepted_at: p.terms_accepted_at,
  terms_version: p.terms_version,
  verified_at: p.verified_at,
  last_login_at: p.last_login_at,
  created_at: p.created_at,
  documents: docTypes,
});

const registerSchema = z.object({
  full_name: text(2, 80),
  phone,
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  password: z.string().max(200),
  address: text(10, 300),
  emergency_contact: phone,
  vehicle_type: z.enum(VEHICLE_TYPES),
  vehicle_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,20}$/, 'Enter a valid vehicle registration number'),
  aadhaar_number: z.string().transform((s) => String(s || '').replace(/\D/g, '')).refine((d) => /^\d{12}$/.test(d), 'Enter a valid 12-digit Aadhaar number'),
  pan_number: z.string().trim().toUpperCase().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid 10-character PAN number (e.g. ABCDE1234F)'),
  dl_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{6,25}$/, 'Enter a valid Driving Licence number'),
  bank_account_holder: optText(80),
  bank_account_number: z.string().nullish().transform((s) => (s ? s.replace(/\s+/g, '') : null)).refine((v) => !v || /^\d{9,20}$/.test(v), 'Enter a valid 9-20 digit Bank Account number'),
  bank_ifsc: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : null)).refine((v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), 'Enter a valid 11-character IFSC code'),
  upi_id: z.string().nullish().transform((s) => (s ? s.trim().toLowerCase() : null)).refine((v) => !v || /^[a-z0-9._-]{2,64}@[a-z]{2,32}$/.test(v), 'Enter a valid UPI ID (e.g. name@upi)'),
  terms_accepted: bool.refine((v) => v === true, 'You must accept the Delivery Partner Terms & Conditions'),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or mobile number is required').max(120),
  password: z.string().min(1, 'Password is required').max(200),
});

async function processDocImage(file, field) {
  if (!file || !file.buffer) throw badRequest(`Please upload ${field}.`, 'MISSING_DOCUMENT');
  if (!sniff(file.buffer)) throw badRequest(`${field} must be a JPG, PNG, WebP, or GIF image.`, 'BAD_IMAGE');
  try {
    const out = await sharp(file.buffer, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    return { mime: 'image/webp', data: out, size_bytes: out.length };
  } catch (_) {
    throw badRequest(`Could not process ${field} image. Try another photo.`, 'BAD_IMAGE');
  }
}

async function computeWallet(partnerId) {
  const today = todayStr();
  const earnRow = (await db.query(
    `SELECT COALESCE(SUM(delivery_fee) FILTER (WHERE status = 'delivered'), 0)::int AS total_delivery_fees,
            COALESCE(SUM(partner_earning) FILTER (WHERE status = 'delivered'), 0)::int AS total_earnings,
            COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_count,
            COUNT(*) FILTER (WHERE status NOT IN ('delivered', 'cancelled'))::int AS active_count,
            COUNT(*) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date)::int AS today_deliveries,
            COALESCE(SUM(delivery_fee) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date), 0)::int AS today_delivery_fees,
            COALESCE(SUM(partner_earning) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date), 0)::int AS today_earnings
       FROM orders WHERE delivery_partner_id = $1`,
    [partnerId, config.timezone, today],
  )).rows[0];
  const daily = (await db.query(
    `SELECT ((COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date)::text AS date,
            COUNT(*)::int AS deliveries,
            COALESCE(SUM(delivery_fee), 0)::int AS delivery_fees,
            COALESCE(SUM(partner_earning), 0)::int AS partner_earnings
       FROM orders
      WHERE delivery_partner_id = $1 AND status = 'delivered'
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 30`,
    [partnerId, config.timezone],
  )).rows.map((r) => ({ ...r, company_share: Math.max(0, (r.delivery_fees || 0) - (r.partner_earnings || 0)) }));
  const wdRow = (await db.query(
    `SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::int AS withdrawn_paid,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0)::int AS withdrawn_pending
       FROM partner_withdrawals WHERE partner_id = $1`,
    [partnerId],
  )).rows[0];
  const totalEarnings = earnRow.total_earnings || 0;
  const paid = wdRow.withdrawn_paid || 0;
  const pending = wdRow.withdrawn_pending || 0;
  return {
    total_delivery_fees: earnRow.total_delivery_fees || 0,
    total_earnings: totalEarnings,
    withdrawn_paid: paid,
    withdrawn_pending: pending,
    available_balance: Math.max(0, totalEarnings - paid - pending),
    delivered_count: earnRow.delivered_count || 0,
    active_count: earnRow.active_count || 0,
    today_date: today,
    today_deliveries: earnRow.today_deliveries || 0,
    today_delivery_fees: earnRow.today_delivery_fees || 0,
    today_earnings: earnRow.today_earnings || 0,
    today_company_share: Math.max(0, (earnRow.today_delivery_fees || 0) - (earnRow.today_earnings || 0)),
    daily,
  };
}

// Public program overview + Terms & Conditions + Business Branding
router.get('/program-info', asyncH(async (req, res) => {
  const s = await getSettings();
  res.json({
    business: { name: s.business.name, tagline: s.business.tagline, phone: s.business.phone },
    branding: { logo_url: s.branding.logo_url },
    program: s.partner_program,
  });
}));

// Register new Delivery Partner with KYC details & private documents
router.post('/register', registerLimit, kycUpload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'aadhaar', maxCount: 1 },
  { name: 'pan', maxCount: 1 },
  { name: 'dl', maxCount: 1 },
]), asyncH(async (req, res) => {
  const b = parse(registerSchema, req.body);
  const problem = passwordProblem(b.password, { min: 8 });
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const hasBank = !!(b.bank_account_holder && b.bank_account_number && b.bank_ifsc);
  const hasUpi = !!b.upi_id;
  if (!hasBank && !hasUpi) {
    throw badRequest('Provide either a valid UPI ID or complete Bank Account details (holder, account number, and IFSC).', 'PAYOUT_DETAILS_REQUIRED');
  }
  if (b.emergency_contact === b.phone) {
    throw badRequest('Emergency contact number must be different from your primary mobile number.', 'SAME_EMERGENCY_PHONE');
  }

  const files = req.files || {};
  const processedDocs = {};
  const labels = {
    photo: 'Profile Photograph',
    aadhaar: 'Aadhaar Card Photo',
    pan: 'PAN Card Photo',
    dl: 'Driving Licence Photo',
  };
  for (const docType of DOC_TYPES) {
    const file = Array.isArray(files[docType]) ? files[docType][0] : null;
    processedDocs[docType] = await processDocImage(file, labels[docType]);
  }

  const s = await getSettings();
  const pwHash = await hashPassword(b.password);
  const aadhaarMasked = `XXXX-XXXX-${b.aadhaar_number.slice(-4)}`;
  const aadhaarHash = sha256(b.aadhaar_number);

  const partner = await db.tx(async (client) => {
    const dupPhone = await client.query('SELECT id FROM delivery_partners WHERE phone = $1', [b.phone]);
    if (dupPhone.rows[0]) throw conflict('A delivery partner account with this mobile number already exists.', 'PHONE_EXISTS');
    const dupEmail = await client.query('SELECT id FROM delivery_partners WHERE lower(email) = lower($1)', [b.email]);
    if (dupEmail.rows[0]) throw conflict('A delivery partner account with this email already exists.', 'EMAIL_EXISTS');

    let inserted = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = `BKP-${crypto.randomInt(100000, 1000000)}`;
      try {
        inserted = (await client.query(
          `INSERT INTO delivery_partners (
             partner_code, full_name, phone, email, password_hash, address, emergency_contact,
             vehicle_type, vehicle_number, aadhaar_masked, aadhaar_hash, pan_number, dl_number,
             bank_account_holder, bank_account_number, bank_ifsc, upi_id, status, terms_version
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'pending',$18)
           RETURNING *`,
          [
            code, b.full_name, b.phone, b.email, pwHash, b.address, b.emergency_contact,
            b.vehicle_type, b.vehicle_number, aadhaarMasked, aadhaarHash, b.pan_number, b.dl_number,
            b.bank_account_holder || null, b.bank_account_number || null, b.bank_ifsc || null, b.upi_id || null,
            s.partner_program.policy_version || '1.0',
          ],
        )).rows[0];
        break;
      } catch (err) {
        if (err.code === '23505' && /partner_code/.test(err.constraint || '')) continue;
        throw err;
      }
    }
    if (!inserted) throw new HttpError(503, 'Could not allocate partner ID. Please try again.');

    for (const docType of DOC_TYPES) {
      const doc = processedDocs[docType];
      await client.query(
        `INSERT INTO partner_documents (partner_id, doc_type, mime, data, size_bytes) VALUES ($1,$2,$3,$4,$5)`,
        [inserted.id, docType, doc.mime, doc.data, doc.size_bytes],
      );
    }
    return inserted;
  });

  const token = await createPartnerSession(partner.id, req);
  setSessionCookie(req, res, 'partner', token, config.sessionMaxDays * 86400_000);
  res.status(201).json({ partner: partnerView(partner, DOC_TYPES) });
}));

// Partner sign-in (email or 10-digit mobile number)
router.post('/login', loginLimit, asyncH(async (req, res) => {
  const b = parse(loginSchema, req.body);
  const idRaw = b.identifier.trim();
  const isEmail = idRaw.includes('@');
  const idKey = isEmail ? idRaw.toLowerCase() : normalisePhone(idRaw);

  const ipFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE ip = $1 AND succeeded = false AND created_at > now() - interval '15 minutes'`,
    [req.ip],
  )).rows[0].n;
  if (ipFails >= MAX_FAILS_PER_IP) throw new HttpError(429, 'Too many failed attempts from this network. Try again in 15 minutes.', 'LOCKED');

  const acctFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE email = $1 AND succeeded = false AND created_at > now() - interval '15 minutes'`,
    [`partner:${idKey}`],
  )).rows[0].n;
  if (acctFails >= MAX_FAILS_PER_ACCOUNT) throw new HttpError(429, 'Too many wrong passwords. Wait 15 minutes before trying again.', 'LOCKED');

  const partner = (await db.query(
    isEmail
      ? 'SELECT * FROM delivery_partners WHERE lower(email) = lower($1)'
      : 'SELECT * FROM delivery_partners WHERE phone = $1',
    [idKey],
  )).rows[0];

  if (!partner) {
    await dummyVerify(b.password);
    await db.query('INSERT INTO login_attempts(email, ip, succeeded) VALUES ($1,$2,false)', [`partner:${idKey}`, req.ip]);
    throw new HttpError(401, 'Incorrect email/mobile or password.', 'INVALID_CREDENTIALS');
  }

  const ok = await verifyPassword(b.password, partner.password_hash);
  await db.query('INSERT INTO login_attempts(email, ip, succeeded) VALUES ($1,$2,$3)', [`partner:${idKey}`, req.ip, ok]);
  if (!ok) throw new HttpError(401, 'Incorrect email/mobile or password.', 'INVALID_CREDENTIALS');

  await db.query('UPDATE delivery_partners SET last_login_at = now() WHERE id = $1', [partner.id]);
  const docs = (await db.query('SELECT doc_type FROM partner_documents WHERE partner_id = $1', [partner.id])).rows.map((r) => r.doc_type);
  const token = await createPartnerSession(partner.id, req);
  setSessionCookie(req, res, 'partner', token, config.sessionMaxDays * 86400_000);
  res.json({ partner: partnerView(partner, docs) });
}));

router.post('/logout', asyncH(async (req, res) => {
  const token = getSessionToken(req, 'partner');
  await destroyPartnerSession(token);
  clearSessionCookie(req, res, 'partner');
  res.json({ ok: true });
}));

// Authenticated routes
router.use(attachPartner);

router.get('/me', requirePartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const docs = (await db.query('SELECT doc_type FROM partner_documents WHERE partner_id = $1', [req.partner.id])).rows.map((r) => r.doc_type);
  res.json({ partner: partnerView(req.partner, docs), program: s.partner_program });
}));

// Strictly private KYC documents (only the owning partner may inspect their uploaded docs)
router.get('/documents/:docType', requirePartner, asyncH(async (req, res) => {
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found');
  const row = (await db.query('SELECT mime, data FROM partner_documents WHERE partner_id = $1 AND doc_type = $2', [req.partner.id, docType])).rows[0];
  if (!row) throw notFound('Document not found');
  res.set({
    'Content-Type': row.mime,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(row.data);
}));

async function loadAvailableBroadcastOrders(commissionPct) {
  return (await db.query(
    `SELECT o.id, o.order_code, o.status, o.restaurant_name, r.address AS restaurant_address,
            o.address_area, o.delivery_fee, o.total, o.payment_method, p.status AS payment_status,
            $1::numeric AS commission_rate,
            ROUND((COALESCE(o.delivery_fee, 0) * $1::numeric) / 100)::int AS estimated_earning,
            o.created_at
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.delivery_partner_id IS NULL
        AND o.status IN ('new', 'confirmed', 'preparing')
        AND (o.payment_method <> 'upi_whatsapp' OR p.status IN ('verified', 'paid'))
      ORDER BY o.created_at DESC
      LIMIT 30`,
    [Number(commissionPct ?? 75)],
  )).rows;
}

// Toggle connected / online availability for incoming broadcast alerts
router.post('/online', requireApprovedPartner, asyncH(async (req, res) => {
  const b = parse(z.object({ is_online: bool }), req.body);
  const row = (await db.query(
    `UPDATE delivery_partners SET is_online = $2, last_seen_online_at = now() WHERE id = $1 RETURNING is_online, last_seen_online_at`,
    [req.partner.id, b.is_online],
  )).rows[0];
  res.json(row);
}));

// Update delivery partner's live GPS coordinates (broadcasts to assigned active orders for live Google Map customer tracking)
router.post('/location', requireApprovedPartner, asyncH(async (req, res) => {
  const b = parse(z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  }), req.body);
  const row = await db.tx(async (client) => {
    const dp = (await client.query(
      `UPDATE delivery_partners SET current_lat = $2, current_lng = $3, location_updated_at = now() WHERE id = $1
       RETURNING current_lat, current_lng, location_updated_at`,
      [req.partner.id, b.lat, b.lng],
    )).rows[0];
    await client.query(
      `UPDATE orders SET rider_lat = $2, rider_lng = $3, rider_location_at = now()
        WHERE delivery_partner_id = $1 AND status IN ('confirmed', 'preparing', 'out_for_delivery')`,
      [req.partner.id, b.lat, b.lng],
    );
    return dp;
  });
  res.json({ ok: true, lat: row.current_lat, lng: row.current_lng, updated_at: row.location_updated_at });
}));

// Lightweight poll for connected partners to receive unassigned incoming order broadcasts
router.get('/available', requirePartner, asyncH(async (req, res) => {
  if (req.partner.status !== 'approved' || !req.partner.is_online) {
    return res.json({ is_online: !!req.partner.is_online, available_orders: [] });
  }
  await db.query(`UPDATE delivery_partners SET last_seen_online_at = now() WHERE id = $1`, [req.partner.id]);
  const s = await getSettings();
  const available_orders = await loadAvailableBroadcastOrders(s.partner_program?.commission_pct ?? 75);
  res.json({ is_online: true, available_orders });
}));

// First-to-accept atomic order claim: first connected partner wins; all others stop seeing it immediately
router.post('/orders/:id/accept', requireApprovedPartner, asyncH(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order id');
  const s = await getSettings();
  const rate = Number(s.partner_program?.commission_pct ?? 75);

  const claimed = await db.tx(async (client) => {
    const check = (await client.query(
      `SELECT o.id, o.delivery_partner_id, o.status, o.payment_method, p.status AS payment_status
         FROM orders o JOIN payments p ON p.order_id = o.id
        WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId],
    )).rows[0];
    if (!check) throw notFound('Order not found.');
    if (check.delivery_partner_id) {
      throw conflict('Already accepted by another Delivery Partner!', 'ALREADY_CLAIMED');
    }
    if (!['new', 'confirmed', 'preparing'].includes(check.status)) {
      throw conflict('This order is no longer available for pickup.', 'ORDER_UNAVAILABLE');
    }
    if (check.payment_method === 'upi_whatsapp' && !['verified', 'paid'].includes(check.payment_status)) {
      throw conflict('This UPI order is awaiting payment verification.', 'PAYMENT_UNVERIFIED');
    }

    const updated = (await client.query(
      `UPDATE orders
          SET delivery_partner_id = $2,
              partner_assigned_at = now(),
              partner_commission_rate = $3
        WHERE id = $1 AND delivery_partner_id IS NULL
        RETURNING id, order_code, status, delivery_fee`,
      [orderId, req.partner.id, rate],
    )).rows[0];
    if (!updated) throw conflict('Already accepted by another Delivery Partner!', 'ALREADY_CLAIMED');

    await client.query(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note)
       VALUES ($1, $2, $2, NULL, $3)`,
      [orderId, check.status, `Accepted by connected Delivery Partner ${req.partner.full_name} (${req.partner.partner_code})`],
    );
    await client.query(`UPDATE delivery_partners SET is_online = true, last_seen_online_at = now() WHERE id = $1`, [req.partner.id]);
    return updated;
  });

  res.json({ accepted: true, order: claimed });
}));

// Dashboard snapshot: wallet, deliveries, withdrawals, tickets, policy, available broadcasts
router.get('/dashboard', requirePartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const wallet = await computeWallet(req.partner.id);
  const pct = Number(s.partner_program.commission_pct ?? 75);
  const available_orders = (req.partner.status === 'approved' && req.partner.is_online)
    ? await loadAvailableBroadcastOrders(pct)
    : [];
  const deliveries = (await db.query(
    `SELECT o.id, o.order_code, o.status, o.restaurant_name, r.address AS restaurant_address, r.phone AS restaurant_phone,
            r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.maps_url AS restaurant_maps_url,
            o.customer_name, o.customer_lat, o.customer_lng,
            CASE WHEN o.status IN ('delivered', 'cancelled') THEN ('XXXXXX' || RIGHT(o.customer_phone, 4)) ELSE o.customer_phone END AS customer_phone,
            CASE WHEN o.status IN ('delivered', 'cancelled') THEN o.address_area ELSE CONCAT_WS(', ', o.address_house, o.address_area, NULLIF(o.address_landmark, '')) END AS delivery_address,
            o.delivery_instructions,
            o.delivery_fee, o.total, o.payment_method, p.status AS payment_status,
            COALESCE(o.partner_commission_rate, $2::numeric) AS commission_rate,
            o.partner_earning, o.partner_assigned_at, o.delivered_at, o.created_at
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.delivery_partner_id = $1
      ORDER BY (o.status NOT IN ('delivered', 'cancelled')) DESC, o.created_at DESC
      LIMIT 100`,
    [req.partner.id, Number(s.partner_program.commission_pct ?? 75)],
  )).rows;
  const withdrawals = (await db.query(
    `SELECT id, amount, payout_method, payout_details, status, transaction_ref, admin_note, processed_at, created_at
       FROM partner_withdrawals WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.partner.id],
  )).rows;
  const tickets = (await db.query(
    `SELECT id, subject, message, status, admin_reply, created_at, updated_at
       FROM partner_tickets WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.partner.id],
  )).rows;
  res.json({
    wallet,
    available_orders,
    deliveries,
    withdrawals,
    tickets,
    program: s.partner_program,
  });
}));

// Advance assigned delivery status (out_for_delivery / delivered)
router.post('/deliveries/:id/status', requireApprovedPartner, asyncH(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order id');
  const b = parse(z.object({
    to: z.enum(['out_for_delivery', 'delivered']),
    collect_cod: z.boolean().optional(),
  }), req.body);

  const ord = (await db.query('SELECT id, delivery_partner_id FROM orders WHERE id = $1', [orderId])).rows[0];
  if (!ord || Number(ord.delivery_partner_id) !== Number(req.partner.id)) {
    throw forbidden('This order is not assigned to you.');
  }

  const out = await changeStatus(
    orderId,
    {
      to: b.to,
      note: `Updated by Delivery Partner ${req.partner.partner_code}`,
      collect_cod: !!b.collect_cod,
    },
    { id: null, role: 'staff', isPartner: true },
    { all: true },
  );
  res.json(out);
}));

// Request wallet withdrawal to verified Bank Account or UPI
router.post('/withdrawals', requireApprovedPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const minWd = Number(s.partner_program.min_withdrawal ?? 100);
  const b = parse(z.object({
    amount: z.coerce.number().int().min(minWd, `Minimum withdrawal amount is ₹${minWd}`),
    payout_method: z.enum(['upi', 'bank']),
  }), req.body);

  let details = {};
  if (b.payout_method === 'upi') {
    if (!req.partner.upi_id) throw badRequest('No UPI ID saved on your profile. Use Bank transfer or contact support.');
    details = { upi_id: req.partner.upi_id };
  } else {
    if (!req.partner.bank_account_number || !req.partner.bank_ifsc) {
      throw badRequest('No Bank Account saved on your profile. Use UPI payout or contact support.');
    }
    details = {
      account_holder: req.partner.bank_account_holder,
      account_number_masked: `XXXX${String(req.partner.bank_account_number).slice(-4)}`,
      ifsc: req.partner.bank_ifsc,
    };
  }

  const row = await db.tx(async (client) => {
    await client.query('SELECT id FROM delivery_partners WHERE id = $1 FOR UPDATE', [req.partner.id]);
    const earnRow = (await client.query(
      `SELECT COALESCE(SUM(partner_earning) FILTER (WHERE status = 'delivered'), 0)::int AS total_earnings
         FROM orders WHERE delivery_partner_id = $1`,
      [req.partner.id],
    )).rows[0];
    const wdRow = (await client.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status IN ('paid', 'pending')), 0)::int AS locked
         FROM partner_withdrawals WHERE partner_id = $1`,
      [req.partner.id],
    )).rows[0];
    const available = Math.max(0, (earnRow.total_earnings || 0) - (wdRow.locked || 0));
    if (b.amount > available) {
      throw badRequest(`Insufficient wallet balance. Available balance: ₹${available}.`, 'INSUFFICIENT_BALANCE');
    }
    return (await client.query(
      `INSERT INTO partner_withdrawals (partner_id, amount, payout_method, payout_details)
       VALUES ($1,$2,$3,$4::jsonb) RETURNING *`,
      [req.partner.id, b.amount, b.payout_method, JSON.stringify(details)],
    )).rows[0];
  });
  res.status(201).json(row);
}));

// Raise a support complaint/ticket
router.post('/tickets', requirePartner, asyncH(async (req, res) => {
  const b = parse(z.object({
    subject: text(3, 120),
    message: text(5, 1000),
  }), req.body);
  const row = (await db.query(
    `INSERT INTO partner_tickets (partner_id, subject, message) VALUES ($1,$2,$3) RETURNING *`,
    [req.partner.id, b.subject, b.message],
  )).rows[0];
  res.status(201).json(row);
}));

module.exports = router;
