'use strict';
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, HttpError, badRequest, notFound, conflict, forbidden, sha256, slugify, todayStr } = require('../lib/util');
const { text, optText, phone, normalisePhone, bool, money } = require('../lib/schemas');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/security');
const { sniff, saveImage } = require('../lib/media');
const { getSettings, bumpMenuVersion } = require('../lib/settings');
const { changeStatus } = require('../lib/orders');
const FF = require('../lib/flashFeast');
const { originCheck } = require('../middleware/auth');
const {
  createRestaurantPartnerSession,
  destroyRestaurantPartnerSession,
  attachRestaurantPartner,
  requireRestaurantPartner,
  requireApprovedRestaurantPartner,
} = require('../middleware/restaurantPartnerAuth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(originCheck);

const registerLimit = rateLimit({ windowMs: 15 * 60_000, max: 15, name: 'rest_partner_register', message: 'Too many registration attempts. Please wait 15 minutes.' });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 25, name: 'rest_partner_login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const DOC_TYPES = ['restaurant_photo', 'owner_photo', 'fssai', 'pan', 'aadhaar'];
const kycUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 5 },
});
const dishUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

const mapsUrl = z.string().nullish().transform((s) => (s || '').trim()).refine((s) => !s || (s.length <= 500 && /^https?:\/\/[^\s"'<>]+$/i.test(s)), 'Enter a valid Google Maps link starting with https://');

const restPartnerView = (p, docTypes = []) => ({
  id: p.id,
  partner_code: p.partner_code,
  owner_name: p.owner_name,
  restaurant_name: p.restaurant_name,
  phone: p.phone,
  email: p.email,
  address: p.address,
  city_area: p.city_area,
  vendor_type: p.vendor_type || 'restaurant',
  food_scope: p.food_scope || 'veg',
  service_areas: Array.isArray(p.service_areas) ? p.service_areas : [],
  description: p.description || null,
  cuisine_text: p.cuisine_text || null,
  maps_url: p.maps_url || null,
  fssai_number: p.fssai_number || null,
  gst_number: p.gst_number || null,
  pan_number: p.pan_number || null,
  aadhaar_masked: p.aadhaar_masked || null,
  bank_account_holder: p.bank_account_holder || null,
  bank_account_number: p.bank_account_number || null,
  bank_ifsc: p.bank_ifsc || null,
  upi_id: p.upi_id || null,
  restaurant_id: p.restaurant_id || null,
  is_online: !!p.is_online,
  last_seen_online_at: p.last_seen_online_at || null,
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
  vendor_type: z.enum(['restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet']).default('restaurant'),
  food_scope: z.enum(['veg', 'non_veg', 'both']).default('veg'),
  restaurant_name: text(2, 80),
  fssai_number: z.string().nullish().transform((s) => {
    const d = String(s || '').replace(/\D/g, '');
    return d || null;
  }).refine((d) => !d || /^\d{14}$/.test(d), 'FSSAI Licence Number must be 14 digits (or leave blank for street stalls)'),
  owner_name: text(2, 80),
  phone,
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  password: z.string().max(200),
  address: text(5, 300),
  city_area: text(2, 80),
  service_areas: z.array(text(2, 80)).max(25).optional().default([]),
  description: optText(400, true),
  cuisine_text: optText(160),
  maps_url: mapsUrl.transform((s) => s || null),
  upi_id: z.string().nullish().transform((s) => (s ? s.trim().toLowerCase() : null)).refine((v) => !v || /^[a-z0-9._-]{2,64}@[a-z]{2,32}$/.test(v), 'Enter a valid UPI ID (e.g. kitchen@upi)'),
  terms_accepted: bool.refine((v) => v === true, 'You must accept the Partner Terms & Conditions'),
}).refine((r) => r.vendor_type !== 'restaurant' || Boolean(r.fssai_number), {
  message: 'Enter a valid 14-digit FSSAI Licence Number for Restaurant registration (optional for Street Stalls & Local Outlets)',
  path: ['fssai_number'],
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or mobile number is required').max(120),
  password: z.string().min(1, 'Password is required').max(200),
});

async function processDocImage(file, label) {
  if (!file || !file.buffer) throw badRequest(`Please upload ${label}.`, 'MISSING_DOCUMENT');
  if (!sniff(file.buffer)) throw badRequest(`${label} must be a JPG, PNG, WebP, or GIF image.`, 'BAD_IMAGE');
  try {
    const out = await sharp(file.buffer, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    return { mime: 'image/webp', data: out, size_bytes: out.length };
  } catch (_) {
    throw badRequest(`Could not process ${label} image.`, 'BAD_IMAGE');
  }
}

async function computeWallet(partnerId, restaurantId) {
  const today = todayStr();
  const earnRow = restaurantId ? (await db.query(
    `SELECT COALESCE(SUM(restaurant_net_earning) FILTER (WHERE status = 'delivered'), 0)::int AS total_earnings,
            COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_count,
            COUNT(*) FILTER (WHERE status NOT IN ('delivered', 'cancelled'))::int AS active_count,
            COUNT(*) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date)::int AS today_orders,
            COALESCE(SUM(GREATEST(0, subtotal - COALESCE(coupon_discount, 0))) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date), 0)::int AS today_food_total,
            COALESCE(SUM(restaurant_net_earning) FILTER (WHERE status = 'delivered' AND (COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date = $3::date), 0)::int AS today_earnings
       FROM orders WHERE restaurant_id = $1`,
    [restaurantId, config.timezone, today],
  )).rows[0] : { total_earnings: 0, delivered_count: 0, active_count: 0, today_orders: 0, today_food_total: 0, today_earnings: 0 };

  const daily = restaurantId ? (await db.query(
    `SELECT ((COALESCE(delivered_at, created_at) AT TIME ZONE $2)::date)::text AS date,
            COUNT(*)::int AS orders,
            COALESCE(SUM(GREATEST(0, subtotal - COALESCE(coupon_discount, 0))), 0)::int AS food_total,
            COALESCE(SUM(restaurant_net_earning), 0)::int AS kitchen_earnings
       FROM orders
      WHERE restaurant_id = $1 AND status = 'delivered'
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 30`,
    [restaurantId, config.timezone],
  )).rows.map((r) => ({ ...r, platform_fee: Math.max(0, (r.food_total || 0) - (r.kitchen_earnings || 0)) })) : [];

  const wdRow = (await db.query(
    `SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::int AS withdrawn_paid,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0)::int AS withdrawn_pending
       FROM restaurant_partner_withdrawals WHERE partner_id = $1`,
    [partnerId],
  )).rows[0];
  const totalEarnings = earnRow.total_earnings || 0;
  const paid = wdRow.withdrawn_paid || 0;
  const pending = wdRow.withdrawn_pending || 0;
  return {
    total_earnings: totalEarnings,
    withdrawn_paid: paid,
    withdrawn_pending: pending,
    available_balance: Math.max(0, totalEarnings - paid - pending),
    delivered_count: earnRow.delivered_count || 0,
    active_count: earnRow.active_count || 0,
    today_date: today,
    today_orders: earnRow.today_orders || 0,
    today_food_total: earnRow.today_food_total || 0,
    today_earnings: earnRow.today_earnings || 0,
    today_platform_fee: Math.max(0, (earnRow.today_food_total || 0) - (earnRow.today_earnings || 0)),
    daily,
  };
}

router.get('/program-info', asyncH(async (req, res) => {
  const [s, areasRes] = await Promise.all([
    getSettings(),
    db.query(`SELECT id, name, short_name FROM delivery_zones WHERE is_active AND NOT is_custom_area ORDER BY sort_order, id`),
  ]);
  res.json({
    business: { name: s.business.name, tagline: s.business.tagline, phone: s.business.phone },
    branding: { logo_url: s.branding.logo_url },
    program: s.restaurant_program,
    areas: areasRes.rows,
  });
}));

router.post('/register', registerLimit, asyncH(async (req, res) => {
  const b = parse(registerSchema, req.body);
  const problem = passwordProblem(b.password, { min: 8 });
  if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD');

  const s = await getSettings();
  const pwHash = await hashPassword(b.password);
  const serviceAreas = [...new Set([b.city_area, ...(b.service_areas || [])].filter(Boolean))];

  const partner = await db.tx(async (client) => {
    const dupPhone = await client.query('SELECT id FROM restaurant_partners WHERE phone = $1', [b.phone]);
    if (dupPhone.rows[0]) throw conflict('A vendor/partner account with this mobile number already exists.', 'PHONE_EXISTS');
    const dupEmail = await client.query('SELECT id FROM restaurant_partners WHERE lower(email) = lower($1)', [b.email]);
    if (dupEmail.rows[0]) throw conflict('A vendor/partner account with this email already exists.', 'EMAIL_EXISTS');

    let inserted = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = `BKR-${crypto.randomInt(100000, 1000000)}`;
      try {
        inserted = (await client.query(
          `INSERT INTO restaurant_partners (
             partner_code, owner_name, restaurant_name, phone, email, password_hash, address, city_area,
             vendor_type, food_scope, service_areas,
             description, cuisine_text, maps_url, fssai_number, upi_id, status, terms_version
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],$12,$13,$14,$15,$16,'pending',$17)
           RETURNING *`,
          [
            code, b.owner_name, b.restaurant_name, b.phone, b.email, pwHash, b.address, b.city_area,
            b.vendor_type, b.food_scope, serviceAreas,
            b.description || null, b.cuisine_text || null, b.maps_url || null, b.fssai_number || null, b.upi_id || null,
            s.restaurant_program.policy_version || '1.0',
          ],
        )).rows[0];
        break;
      } catch (err) {
        if (err.code === '23505' && /partner_code/.test(err.constraint || '')) continue;
        throw err;
      }
    }
    if (!inserted) throw new HttpError(503, 'Could not allocate vendor partner code. Please try again.');
    return inserted;
  });

  const token = await createRestaurantPartnerSession(partner.id, req);
  setSessionCookie(req, res, 'restaurant_partner', token, config.sessionMaxDays * 86400_000);
  res.status(201).json({ partner: restPartnerView(partner, []) });
}));

router.post('/login', loginLimit, asyncH(async (req, res) => {
  const b = parse(loginSchema, req.body);
  const idRaw = b.identifier.trim();
  const isEmail = idRaw.includes('@');
  const idKey = isEmail ? idRaw.toLowerCase() : normalisePhone(idRaw);

  const ipFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE ip = $1 AND succeeded = false AND created_at > now() - interval '15 minutes'`,
    [req.ip],
  )).rows[0].n;
  if (ipFails >= MAX_FAILS_PER_IP) throw new HttpError(429, 'Too many failed attempts. Wait 15 minutes.', 'LOCKED');

  const acctFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE email = $1 AND succeeded = false AND created_at > now() - interval '15 minutes'`,
    [`rpartner:${idKey}`],
  )).rows[0].n;
  if (acctFails >= MAX_FAILS_PER_ACCOUNT) throw new HttpError(429, 'Too many wrong passwords. Wait 15 minutes.', 'LOCKED');

  const partner = (await db.query(
    isEmail
      ? 'SELECT * FROM restaurant_partners WHERE lower(email) = lower($1)'
      : 'SELECT * FROM restaurant_partners WHERE phone = $1',
    [idKey],
  )).rows[0];

  if (!partner) {
    await dummyVerify(b.password);
    await db.query('INSERT INTO login_attempts(email, ip, succeeded) VALUES ($1,$2,false)', [`rpartner:${idKey}`, req.ip]);
    throw new HttpError(401, 'Incorrect email/mobile or password.', 'INVALID_CREDENTIALS');
  }

  const ok = await verifyPassword(b.password, partner.password_hash);
  await db.query('INSERT INTO login_attempts(email, ip, succeeded) VALUES ($1,$2,$3)', [`rpartner:${idKey}`, req.ip, ok]);
  if (!ok) throw new HttpError(401, 'Incorrect email/mobile or password.', 'INVALID_CREDENTIALS');

  await db.query('UPDATE restaurant_partners SET last_login_at = now() WHERE id = $1', [partner.id]);
  const docs = (await db.query('SELECT doc_type FROM restaurant_partner_documents WHERE partner_id = $1', [partner.id])).rows.map((r) => r.doc_type);
  const token = await createRestaurantPartnerSession(partner.id, req);
  setSessionCookie(req, res, 'restaurant_partner', token, config.sessionMaxDays * 86400_000);
  res.json({ partner: restPartnerView(partner, docs) });
}));

router.post('/logout', asyncH(async (req, res) => {
  const token = getSessionToken(req, 'restaurant_partner');
  await destroyRestaurantPartnerSession(token);
  clearSessionCookie(req, res, 'restaurant_partner');
  res.json({ ok: true });
}));

router.use(attachRestaurantPartner);

router.get('/me', requireRestaurantPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const docs = (await db.query('SELECT doc_type FROM restaurant_partner_documents WHERE partner_id = $1', [req.restPartner.id])).rows.map((r) => r.doc_type);
  res.json({ partner: restPartnerView(req.restPartner, docs), program: s.restaurant_program });
}));

router.get('/documents/:docType', requireRestaurantPartner, asyncH(async (req, res) => {
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found');
  const row = (await db.query('SELECT mime, data FROM restaurant_partner_documents WHERE partner_id = $1 AND doc_type = $2', [req.restPartner.id, docType])).rows[0];
  if (!row) throw notFound('Document not found');
  res.set({
    'Content-Type': row.mime,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(row.data);
}));

router.post('/online', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const b = parse(z.object({ is_online: bool }), req.body);
  const row = (await db.query(
    `UPDATE restaurant_partners SET is_online = $2, last_seen_online_at = now() WHERE id = $1 RETURNING is_online, last_seen_online_at`,
    [req.restPartner.id, b.is_online],
  )).rows[0];
  await db.query(`UPDATE restaurants SET online_ordering_enabled = $2 WHERE id = $1`, [req.restPartner.restaurant_id, b.is_online]);
  await bumpMenuVersion(db);
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json(row);
}));

// Lightweight poll for incoming restaurant orders (notifies the specific kitchen/restaurant selected by customer)
router.get('/orders/poll', requireRestaurantPartner, asyncH(async (req, res) => {
  if (req.restPartner.status !== 'approved' || !req.restPartner.restaurant_id) {
    return res.json({ is_online: !!req.restPartner.is_online, pending_orders: [] });
  }
  if (req.restPartner.is_online) {
    await db.query(`UPDATE restaurant_partners SET last_seen_online_at = now() WHERE id = $1`, [req.restPartner.id]);
  }
  await FF.syncExpiredHotDeals(db);
  const restId = req.restPartner.restaurant_id;
  const pending_orders = (await db.query(
    `SELECT o.id, o.order_code, o.status, o.customer_name, o.address_area, o.subtotal, o.coupon_discount, o.total,
            o.payment_method, p.status AS payment_status, o.created_at,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id) FROM order_items oi WHERE oi.order_id = o.id) AS items_summary
       FROM orders o
       JOIN payments p ON p.order_id = o.id
      WHERE o.restaurant_id = $1 AND o.status IN ('new', 'pending_confirmation')
      ORDER BY o.created_at DESC LIMIT 20`,
    [restId],
  )).rows;
  const ffAgg = restId ? (await db.query(
    `SELECT (SELECT count(*)::int FROM cancelled_orders WHERE restaurant_id = $1 AND is_eligible_hot_deal AND owner_decision = 'PENDING') AS eligible_pending,
            (SELECT count(*)::int FROM flash_feast_notifications WHERE audience = 'restaurant_partner' AND restaurant_id = $1 AND NOT is_read) AS unread_notifs,
            (SELECT COALESCE(max(id), 0)::bigint FROM flash_feast_notifications WHERE audience = 'restaurant_partner' AND restaurant_id = $1) AS latest_notif_id`,
    [restId],
  )).rows[0] : { eligible_pending: 0, unread_notifs: 0, latest_notif_id: 0 };
  const latest_flash_notif = Number(ffAgg.latest_notif_id) > 0
    ? (await db.query(`SELECT id, type, title, message, created_at FROM flash_feast_notifications WHERE id = $1`, [ffAgg.latest_notif_id])).rows[0]
    : null;
  res.json({
    is_online: !!req.restPartner.is_online,
    pending_orders,
    flash_feast: {
      eligible_pending: ffAgg.eligible_pending,
      unread_notifs: ffAgg.unread_notifs,
      latest_notif: latest_flash_notif,
    },
  });
}));

router.get('/dashboard', requireRestaurantPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const restId = req.restPartner.restaurant_id;
  const sharePct = Number(s.restaurant_program?.partner_share_pct ?? 85);
  const wallet = await computeWallet(req.restPartner.id, restId);

  const orders = restId ? (await db.query(
    `SELECT o.id, o.order_code, o.status, o.customer_name, o.address_area,
            o.subtotal, o.coupon_discount, o.delivery_fee, o.total, o.payment_method, p.status AS payment_status,
            COALESCE(o.restaurant_commission_rate, $2::numeric) AS share_rate,
            o.restaurant_net_earning, o.created_at, o.delivered_at,
            dp.full_name AS rider_name, dp.partner_code AS rider_code, dp.phone AS rider_phone,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id) FROM order_items oi WHERE oi.order_id = o.id) AS items_summary
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
      WHERE o.restaurant_id = $1
      ORDER BY (o.status NOT IN ('delivered', 'cancelled')) DESC, o.created_at DESC
      LIMIT 100`,
    [restId, sharePct],
  )).rows : [];

  const categories = restId ? (await db.query(
    `SELECT id, name, is_active FROM restaurant_categories WHERE restaurant_id = $1 ORDER BY sort_order, id`,
    [restId],
  )).rows : [];

  const dishes = restId ? (await db.query(
    `SELECT p.id, p.name, p.description, p.image_url, p.food_type, p.is_active, p.category_id, c.name AS category_name,
            COALESCE(a.in_stock, TRUE) AS in_stock,
            (SELECT json_agg(json_build_object('id', v.id, 'label', v.label, 'price', v.price, 'mrp', v.mrp) ORDER BY v.sort_order, v.id)
               FROM product_variants v WHERE v.product_id = p.id) AS variants
       FROM products p
       JOIN restaurant_categories c ON c.id = p.category_id
       LEFT JOIN product_availability a ON a.product_id = p.id
      WHERE p.restaurant_id = $1 AND p.is_active
      ORDER BY c.sort_order, p.sort_order, p.id`,
    [restId],
  )).rows : [];

  const withdrawals = (await db.query(
    `SELECT id, amount, payout_method, payout_details, status, transaction_ref, admin_note, processed_at, created_at
       FROM restaurant_partner_withdrawals WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.restPartner.id],
  )).rows;

  const tickets = (await db.query(
    `SELECT id, subject, message, status, admin_reply, created_at, updated_at
       FROM restaurant_partner_tickets WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.restPartner.id],
  )).rows;

  const reviews_feedback = restId ? (await db.query(
    `SELECT id, order_code, customer_name, rating, comment, feedback_text, status, is_verified_order,
            partner_reply, partner_replied_at, created_at
       FROM reviews
      WHERE restaurant_id = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    [restId],
  )).rows : [];

  res.json({
    wallet,
    orders,
    categories,
    dishes,
    withdrawals,
    tickets,
    reviews_feedback,
    program: s.restaurant_program,
  });
}));

router.post('/reviews/:id/reply', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const rid = Number(req.params.id);
  if (!Number.isInteger(rid) || rid <= 0) throw badRequest('Invalid review id');
  const b = parse(z.object({ reply: text(2, 500) }), req.body);
  const restId = req.restPartner.restaurant_id;
  const row = (await db.query(
    `UPDATE reviews
        SET partner_reply = $3, partner_replied_at = now()
      WHERE id = $1 AND restaurant_id = $2
      RETURNING id, partner_reply, partner_replied_at`,
    [rid, restId, b.reply],
  )).rows[0];
  if (!row) throw notFound('Review not found for your kitchen.');
  await bumpMenuVersion(db);
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json({ review: row });
}));

// Accept/prepare/cancel orders belonging to this Restaurant Partner's kitchen
router.post('/orders/:id/status', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order id');
  const b = parse(z.object({
    to: z.enum(['confirmed', 'preparing', 'out_for_delivery', 'cancelled']),
    cancel_reason: optText(200),
  }), req.body);

  const ord = (await db.query('SELECT id, restaurant_id FROM orders WHERE id = $1', [orderId])).rows[0];
  if (!ord || Number(ord.restaurant_id) !== Number(req.restPartner.restaurant_id)) {
    throw forbidden('This order does not belong to your restaurant.');
  }

  const out = await changeStatus(
    orderId,
    {
      to: b.to,
      cancel_reason: b.cancel_reason,
      note: `Updated by Restaurant Partner ${req.restPartner.partner_code}`,
    },
    { id: null, role: 'staff', isPartner: true },
    { all: true },
  );
  res.json(out);
}));

// Add a new dish live to this partner's restaurant menu
router.post('/dishes', requireApprovedRestaurantPartner, dishUpload.single('image'), asyncH(async (req, res) => {
  const b = parse(z.object({
    name: text(2, 120),
    category_name: text(2, 60),
    price: money.refine((v) => v >= 1, 'Enter a valid selling price'),
    mrp: money.optional(),
    description: optText(500, true),
    food_type: z.enum(['veg', 'vegan', 'non_veg', 'egg', 'other']).default('veg'),
  }), req.body);
  const mrp = b.mrp && b.mrp >= b.price ? b.mrp : b.price;
  const restId = req.restPartner.restaurant_id;

  let imageUrl = null;
  if (req.file && req.file.buffer) {
    const saved = await saveImage(req.file.buffer, null);
    imageUrl = saved.url;
  }

  const created = await db.tx(async (client) => {
    const catSlug = slugify(b.category_name);
    let cat = (await client.query(
      `SELECT id FROM restaurant_categories WHERE restaurant_id = $1 AND lower(name) = lower($2) LIMIT 1`,
      [restId, b.category_name],
    )).rows[0];
    if (!cat) {
      const catOrder = (await client.query('SELECT COALESCE(max(sort_order),0)+1 AS n FROM restaurant_categories WHERE restaurant_id = $1', [restId])).rows[0].n;
      cat = (await client.query(
        `INSERT INTO restaurant_categories (restaurant_id, name, slug, is_active, sort_order) VALUES ($1,$2,$3,true,$4) RETURNING id`,
        [restId, b.category_name, `${catSlug}-${Date.now().toString().slice(-4)}`, catOrder],
      )).rows[0];
    }

    const pOrder = (await client.query('SELECT COALESCE(max(sort_order),0)+10 AS n FROM products WHERE restaurant_id = $1', [restId])).rows[0].n;
    const prod = (await client.query(
      `INSERT INTO products (restaurant_id, category_id, name, description, image_url, food_type, is_active, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,true,$7) RETURNING *`,
      [restId, cat.id, b.name, b.description || null, imageUrl, b.food_type, pOrder],
    )).rows[0];

    await client.query(
      `INSERT INTO product_variants (product_id, label, mrp, price, cost, is_default, is_active, sort_order)
       VALUES ($1,'Regular',$2,$3,0,true,true,1)`,
      [prod.id, mrp, b.price],
    );
    await client.query(
      `INSERT INTO product_availability (product_id, in_stock) VALUES ($1, true)`,
      [prod.id],
    );
    await bumpMenuVersion(client);
    return prod;
  });

  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json({ dish: created });
}));

router.post('/dishes/:id/toggle', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const pid = Number(req.params.id);
  if (!Number.isInteger(pid) || pid <= 0) throw badRequest('Invalid dish id');
  const b = parse(z.object({ in_stock: bool }), req.body);

  const prod = (await db.query('SELECT id, restaurant_id FROM products WHERE id = $1', [pid])).rows[0];
  if (!prod || Number(prod.restaurant_id) !== Number(req.restPartner.restaurant_id)) {
    throw forbidden('That dish does not belong to your restaurant.');
  }

  await db.tx(async (client) => {
    await client.query(
      `INSERT INTO product_availability (product_id, in_stock) VALUES ($1,$2)
       ON CONFLICT (product_id) DO UPDATE SET in_stock = EXCLUDED.in_stock`,
      [pid, b.in_stock],
    );
    await bumpMenuVersion(client);
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json({ id: pid, in_stock: b.in_stock });
}));

// Create a menu category for this vendor
router.post('/categories', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const b = parse(z.object({ name: text(2, 60) }), req.body);
  const restId = req.restPartner.restaurant_id;
  const row = await db.tx(async (client) => {
    const existing = (await client.query(
      `SELECT id, name, is_active FROM restaurant_categories WHERE restaurant_id = $1 AND lower(name) = lower($2) LIMIT 1`,
      [restId, b.name],
    )).rows[0];
    if (existing) return existing;
    const catOrder = (await client.query('SELECT COALESCE(max(sort_order),0)+1 AS n FROM restaurant_categories WHERE restaurant_id = $1', [restId])).rows[0].n;
    const created = (await client.query(
      `INSERT INTO restaurant_categories (restaurant_id, name, slug, is_active, sort_order) VALUES ($1,$2,$3,true,$4) RETURNING id, name, is_active`,
      [restId, b.name, `${slugify(b.name)}-${Date.now().toString().slice(-4)}`, catOrder],
    )).rows[0];
    await bumpMenuVersion(client);
    return created;
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json({ category: row });
}));

// Edit dish details/price for this vendor
router.put('/dishes/:id', requireApprovedRestaurantPartner, dishUpload.single('image'), asyncH(async (req, res) => {
  const pid = Number(req.params.id);
  if (!Number.isInteger(pid) || pid <= 0) throw badRequest('Invalid dish id');
  const b = parse(z.object({
    name: text(2, 120),
    category_name: text(2, 60),
    price: money.refine((v) => v >= 1, 'Enter a valid selling price'),
    mrp: money.optional(),
    description: optText(500, true),
    food_type: z.enum(['veg', 'vegan', 'non_veg', 'egg', 'other']).default('veg'),
  }), req.body);
  const mrp = b.mrp && b.mrp >= b.price ? b.mrp : b.price;
  const restId = req.restPartner.restaurant_id;

  const prod = (await db.query('SELECT id, restaurant_id, image_url FROM products WHERE id = $1', [pid])).rows[0];
  if (!prod || Number(prod.restaurant_id) !== Number(restId)) {
    throw forbidden('That dish does not belong to your outlet.');
  }

  let nextImg = prod.image_url;
  if (req.file && req.file.buffer) {
    const saved = await saveImage(req.file.buffer, null);
    nextImg = saved.url;
  }

  await db.tx(async (client) => {
    let cat = (await client.query(
      `SELECT id FROM restaurant_categories WHERE restaurant_id = $1 AND lower(name) = lower($2) LIMIT 1`,
      [restId, b.category_name],
    )).rows[0];
    if (!cat) {
      const catOrder = (await client.query('SELECT COALESCE(max(sort_order),0)+1 AS n FROM restaurant_categories WHERE restaurant_id = $1', [restId])).rows[0].n;
      cat = (await client.query(
        `INSERT INTO restaurant_categories (restaurant_id, name, slug, is_active, sort_order) VALUES ($1,$2,$3,true,$4) RETURNING id`,
        [restId, b.category_name, `${slugify(b.category_name)}-${Date.now().toString().slice(-4)}`, catOrder],
      )).rows[0];
    }
    await client.query(
      `UPDATE products SET category_id = $2, name = $3, description = $4, image_url = $5, food_type = $6 WHERE id = $1`,
      [pid, cat.id, b.name, b.description || null, nextImg, b.food_type],
    );
    const defVar = (await client.query(
      `SELECT id FROM product_variants WHERE product_id = $1 ORDER BY is_default DESC, sort_order, id LIMIT 1`,
      [pid],
    )).rows[0];
    if (defVar) {
      await client.query(`UPDATE product_variants SET price = $2, mrp = $3 WHERE id = $1`, [defVar.id, b.price, mrp]);
    } else {
      await client.query(
        `INSERT INTO product_variants (product_id, label, mrp, price, cost, is_default, is_active, sort_order) VALUES ($1,'Regular',$2,$3,0,true,true,1)`,
        [pid, mrp, b.price],
      );
    }
    await bumpMenuVersion(client);
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json({ ok: true, id: pid });
}));

// Remove or archive dish for this vendor (preserves order history)
router.delete('/dishes/:id', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const pid = Number(req.params.id);
  if (!Number.isInteger(pid) || pid <= 0) throw badRequest('Invalid dish id');
  const restId = req.restPartner.restaurant_id;
  const prod = (await db.query('SELECT id, restaurant_id FROM products WHERE id = $1', [pid])).rows[0];
  if (!prod || Number(prod.restaurant_id) !== Number(restId)) {
    throw forbidden('That dish does not belong to your outlet.');
  }
  const hasOrders = (await db.query('SELECT 1 FROM order_items WHERE product_id = $1 LIMIT 1', [pid])).rows[0];
  await db.tx(async (client) => {
    if (hasOrders) await client.query('UPDATE products SET is_active = false WHERE id = $1', [pid]);
    else await client.query('DELETE FROM products WHERE id = $1', [pid]);
    await bumpMenuVersion(client);
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json({ ok: true, archived: Boolean(hasOrders) });
}));

router.post('/withdrawals', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const minWd = Number(s.restaurant_program?.min_withdrawal ?? 200);
  const b = parse(z.object({
    amount: z.coerce.number().int().min(minWd, `Minimum withdrawal amount is ₹${minWd}`),
    payout_method: z.enum(['upi', 'bank']),
  }), req.body);

  let details = {};
  if (b.payout_method === 'upi') {
    if (!req.restPartner.upi_id) throw badRequest('No UPI ID saved on your restaurant profile.');
    details = { upi_id: req.restPartner.upi_id };
  } else {
    if (!req.restPartner.bank_account_number || !req.restPartner.bank_ifsc) {
      throw badRequest('No Bank Account saved on your restaurant profile.');
    }
    details = {
      account_holder: req.restPartner.bank_account_holder,
      account_number_masked: `XXXX${String(req.restPartner.bank_account_number).slice(-4)}`,
      ifsc: req.restPartner.bank_ifsc,
    };
  }

  const row = await db.tx(async (client) => {
    await client.query('SELECT id FROM restaurant_partners WHERE id = $1 FOR UPDATE', [req.restPartner.id]);
    const earnRow = (await client.query(
      `SELECT COALESCE(SUM(restaurant_net_earning) FILTER (WHERE status = 'delivered'), 0)::int AS total_earnings
         FROM orders WHERE restaurant_id = $1`,
      [req.restPartner.restaurant_id],
    )).rows[0];
    const wdRow = (await client.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status IN ('paid', 'pending')), 0)::int AS locked
         FROM restaurant_partner_withdrawals WHERE partner_id = $1`,
      [req.restPartner.id],
    )).rows[0];
    const available = Math.max(0, (earnRow.total_earnings || 0) - (wdRow.locked || 0));
    if (b.amount > available) {
      throw badRequest(`Insufficient wallet balance. Available balance: ₹${available}.`, 'INSUFFICIENT_BALANCE');
    }
    return (await client.query(
      `INSERT INTO restaurant_partner_withdrawals (partner_id, amount, payout_method, payout_details)
       VALUES ($1,$2,$3,$4::jsonb) RETURNING *`,
      [req.restPartner.id, b.amount, b.payout_method, JSON.stringify(details)],
    )).rows[0];
  });
  res.status(201).json(row);
}));

router.post('/tickets', requireRestaurantPartner, asyncH(async (req, res) => {
  const b = parse(z.object({
    subject: text(3, 120),
    message: text(5, 1000),
  }), req.body);
  const row = (await db.query(
    `INSERT INTO restaurant_partner_tickets (partner_id, subject, message) VALUES ($1,$2,$3) RETURNING *`,
    [req.restPartner.id, b.subject, b.message],
  )).rows[0];
  res.status(201).json(row);
}));

// ---- Flash Feast: Cancelled Orders & Hot Deals for this Kitchen ----------------------------------------------
router.get('/flash-feast', requireRestaurantPartner, asyncH(async (req, res) => {
  await FF.syncExpiredHotDeals(db);
  const s = await getSettings({ fresh: true });
  const restId = req.restPartner.restaurant_id;
  if (!restId) {
    return res.json({ settings: s.flash_feast, cancelled_orders: [], hot_deals: [], notifications: [], stats: {} });
  }
  const [cancelledRes, dealsRes, notifRes, statsRes] = await Promise.all([
    db.query(
      `SELECT co.*,
              (SELECT hd.id FROM hot_deals hd WHERE hd.cancelled_order_id = co.id ORDER BY hd.id DESC LIMIT 1) AS linked_deal_id,
              (SELECT hd.deal_code FROM hot_deals hd WHERE hd.cancelled_order_id = co.id ORDER BY hd.id DESC LIMIT 1) AS linked_deal_code,
              (SELECT hd.status FROM hot_deals hd WHERE hd.cancelled_order_id = co.id ORDER BY hd.id DESC LIMIT 1) AS linked_deal_status
         FROM cancelled_orders co
        WHERE co.restaurant_id = $1
        ORDER BY (co.is_eligible_hot_deal AND co.owner_decision = 'PENDING') DESC, co.cancelled_at DESC
        LIMIT 60`,
      [restId],
    ),
    db.query(
      `SELECT hd.*,
              GREATEST(0, EXTRACT(EPOCH FROM (hd.expires_at - now())))::int AS seconds_left,
              (SELECT count(*)::int FROM orders o WHERE o.hot_deal_id = hd.id AND o.status <> 'cancelled') AS orders_count,
              (SELECT COALESCE(sum(o.subtotal), 0)::int FROM orders o WHERE o.hot_deal_id = hd.id AND o.status <> 'cancelled') AS revenue
         FROM hot_deals hd
        WHERE hd.restaurant_id = $1
        ORDER BY (hd.status = 'ACTIVE') DESC, (hd.status = 'PENDING_APPROVAL') DESC, hd.created_at DESC
        LIMIT 60`,
      [restId],
    ),
    db.query(
      `SELECT id, type, title, message, payload, is_read, created_at
         FROM flash_feast_notifications
        WHERE audience = 'restaurant_partner' AND restaurant_id = $1
        ORDER BY created_at DESC LIMIT 30`,
      [restId],
    ),
    db.query(
      `SELECT (SELECT count(*)::int FROM cancelled_orders WHERE restaurant_id = $1 AND is_eligible_hot_deal AND owner_decision = 'PENDING') AS eligible_pending,
              (SELECT count(*)::int FROM hot_deals WHERE restaurant_id = $1 AND status = 'ACTIVE') AS active_deals,
              (SELECT COALESCE(sum(food_saved_qty), 0)::int FROM orders WHERE restaurant_id = $1 AND is_hot_deal_order AND status <> 'cancelled') AS portions_saved,
              (SELECT COALESCE(sum(subtotal), 0)::int FROM orders WHERE restaurant_id = $1 AND is_hot_deal_order AND status <> 'cancelled') AS revenue`,
      [restId],
    ),
  ]);

  res.json({
    settings: s.flash_feast,
    cancelled_orders: cancelledRes.rows,
    hot_deals: dealsRes.rows,
    notifications: notifRes.rows,
    stats: statsRes.rows[0] || {},
  });
}));

router.post('/cancelled-orders/:id/hot-deal', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const coId = Number(req.params.id);
  if (!Number.isInteger(coId) || coId <= 0) throw badRequest('Invalid cancelled order id');
  const b = parse(z.object({
    discount_percent: z.coerce.number().int().min(1).max(95),
    duration_hours: z.coerce.number().int().refine((v) => v === 1 || v === 2, 'Choose 1 Hour or 2 Hours'),
    qty: z.coerce.number().int().min(1).optional(),
    safety_confirmed: z.boolean(),
    safety_notes: optText(250),
  }), req.body);

  const deal = await FF.publishHotDeal({
    cancelledOrderId: coId,
    actorType: 'restaurant_partner',
    restaurantId: req.restPartner.restaurant_id,
    partnerId: req.restPartner.id,
    partnerCode: req.restPartner.partner_code,
    discountPercent: b.discount_percent,
    durationHours: b.duration_hours,
    qty: b.qty ?? null,
    safetyConfirmed: b.safety_confirmed,
    safetyNotes: b.safety_notes || '',
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json({ deal });
}));

router.post('/cancelled-orders/:id/decline', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const coId = Number(req.params.id);
  if (!Number.isInteger(coId) || coId <= 0) throw badRequest('Invalid cancelled order id');
  const out = await FF.declineCancelledOrder({
    cancelledOrderId: coId,
    restaurantId: req.restPartner.restaurant_id,
    decidedBy: req.restPartner.partner_code,
  });
  res.json(out);
}));

router.post('/hot-deals/:id/deactivate', requireApprovedRestaurantPartner, asyncH(async (req, res) => {
  const dealId = Number(req.params.id);
  if (!Number.isInteger(dealId) || dealId <= 0) throw badRequest('Invalid hot deal id');
  const deal = await FF.partnerDeactivateHotDeal({ dealId, restaurantId: req.restPartner.restaurant_id });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.json({ deal });
}));

router.post('/flash-feast/notifications/read', requireRestaurantPartner, asyncH(async (req, res) => {
  if (req.restPartner.restaurant_id) {
    await db.query(
      `UPDATE flash_feast_notifications SET is_read = TRUE WHERE audience = 'restaurant_partner' AND restaurant_id = $1 AND NOT is_read`,
      [req.restPartner.restaurant_id],
    );
  }
  res.json({ ok: true });
}));

module.exports = router;
