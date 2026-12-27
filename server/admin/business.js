'use strict';
// Owner-only business configuration: coupons, delivery zones, website/service settings, customers, reviews, team.
const express = require('express');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, notFound, conflict, forbidden, badRequest, cleanText } = require('../lib/util');
const { z, text, optText, money, optMoney, id, bool, imageUrl, timeStr, dateOnly, waNumber } = require('../lib/schemas');
const { requireOwner, audit } = require('../middleware/auth');
const { getSettings, storeStatus, saveGroup, DEFAULTS, bumpMenuVersion } = require('../lib/settings');
const { createAdmin } = require('../lib/admins');
const { hashPassword, passwordProblem } = require('../lib/security');

const router = express.Router();
router.use(requireOwner);
const afterChange = async (req) => { await bumpMenuVersion(); req.app.locals.invalidateMenuCache(); };
const TZ = config.timezone;

// ---------------------------------------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------------------------------------
const couponSchema = z.object({
  code: z.string().transform((s) => s.trim().toUpperCase()).refine((s) => /^[A-Z0-9_-]{3,20}$/.test(s), 'Use 3–20 letters, numbers, - or _'),
  description: optText(160),
  discount_type: z.enum(['flat', 'percent']),
  discount_value: z.coerce.number().int().min(1).max(100000),
  max_discount: optMoney, min_order: money.default(0),
  starts_on: dateOnly, expires_on: dateOnly,
  usage_limit: optMoney,
  per_customer_limit: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? 1 : v),
    z.coerce.number().int().min(1, 'Per-ID limit must be 1').max(1, 'Each coupon can only be used once per ID'),
  ).default(1),
  restaurant_id: z.union([z.null(), z.literal(''), id]).optional().transform((v) => (v === '' || v === undefined ? null : v)),
  is_public: bool.default(true), is_active: bool.default(true),
}).refine((c) => c.discount_type !== 'percent' || c.discount_value <= 100, { message: 'A percentage cannot be more than 100', path: ['discount_value'] })
  .refine((c) => !c.starts_on || !c.expires_on || c.starts_on <= c.expires_on, { message: 'Expiry must be after the start date', path: ['expires_on'] });

const COUPON_SELECT = `
  SELECT c.id, c.code, c.description, c.discount_type, c.discount_value, c.max_discount, c.min_order, c.usage_limit, c.per_customer_limit,
         c.restaurant_id, c.is_public, c.is_active,
         to_char(c.starts_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS starts_on,
         to_char((c.expires_at AT TIME ZONE '${TZ}') - interval '1 second', 'YYYY-MM-DD') AS expires_on,
         (SELECT count(*)::int FROM orders o WHERE upper(o.coupon_code) = upper(c.code) AND o.status <> 'cancelled') AS redeemed
    FROM coupons c`;

async function saveCoupon(req, cid) {
  const b = parse(couponSchema, req.body);
  const vals = [b.code, b.description, b.discount_type, b.discount_value, b.max_discount, b.min_order, b.starts_on, b.expires_on, b.usage_limit, b.per_customer_limit, b.restaurant_id, b.is_public, b.is_active, TZ];
  const cols = `code=$1, description=$2, discount_type=$3, discount_value=$4, max_discount=$5, min_order=$6,
    starts_at = CASE WHEN $7::text IS NULL THEN NULL ELSE ($7::date)::timestamp AT TIME ZONE $14 END,
    expires_at = CASE WHEN $8::text IS NULL THEN NULL ELSE (($8::date) + 1)::timestamp AT TIME ZONE $14 END,
    usage_limit=$9, per_customer_limit=$10, restaurant_id=$11, is_public=$12, is_active=$13`;
  let row;
  if (cid) row = (await db.query(`UPDATE coupons SET ${cols} WHERE id = $15 RETURNING id`, [...vals, cid])).rows[0];
  else row = (await db.query(`INSERT INTO coupons (code, description, discount_type, discount_value, max_discount, min_order, starts_at, expires_at, usage_limit, per_customer_limit, restaurant_id, is_public, is_active)
      VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7::text IS NULL THEN NULL ELSE ($7::date)::timestamp AT TIME ZONE $14 END,
              CASE WHEN $8::text IS NULL THEN NULL ELSE (($8::date) + 1)::timestamp AT TIME ZONE $14 END, $9,$10,$11,$12,$13) RETURNING id`, vals)).rows[0];
  if (!row) throw notFound('Coupon not found');
  await afterChange(req);
  return (await db.query(`${COUPON_SELECT} WHERE c.id = $1`, [row.id])).rows[0];
}

router.get('/coupons', asyncH(async (req, res) => res.json({ coupons: (await db.query(`${COUPON_SELECT} ORDER BY c.is_active DESC, c.id DESC`)).rows })));
router.post('/coupons', asyncH(async (req, res) => { const c = await saveCoupon(req, null); await audit(req, 'coupon_create', 'coupon', c.id, { code: c.code }); res.status(201).json({ coupon: c }); }));
router.put('/coupons/:id', asyncH(async (req, res) => { const c = await saveCoupon(req, parse(id, req.params.id)); await audit(req, 'coupon_update', 'coupon', c.id, { code: c.code }); res.json({ coupon: c }); }));
router.delete('/coupons/:id', asyncH(async (req, res) => {
  const r = await db.query('DELETE FROM coupons WHERE id = $1 RETURNING code', [parse(id, req.params.id)]);
  if (!r.rows[0]) throw notFound('Coupon not found');
  await afterChange(req); await audit(req, 'coupon_delete', 'coupon', req.params.id, { code: r.rows[0].code });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Delivery zones
// ---------------------------------------------------------------------------------------------------------
const zoneSchema = z.object({
  name: text(2, 120), short_name: text(2, 60), delivery_charge: money, free_delivery_threshold: money, min_order_value: money.default(0),
  is_default: bool.default(false), is_custom_area: bool.default(false), is_active: bool.default(true), sort_order: z.coerce.number().int().min(0).max(999).default(0),
});
router.get('/zones', asyncH(async (req, res) => res.json({ zones: (await db.query('SELECT * FROM delivery_zones ORDER BY sort_order, id')).rows })));
router.post('/zones', asyncH(async (req, res) => {
  const b = parse(zoneSchema, req.body);
  const z1 = await db.tx(async (c) => {
    if (b.is_default) await c.query('UPDATE delivery_zones SET is_default = FALSE');
    return (await c.query(`INSERT INTO delivery_zones(name, short_name, delivery_charge, free_delivery_threshold, min_order_value, is_default, is_custom_area, is_active, sort_order)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [b.name, b.short_name, b.delivery_charge, b.free_delivery_threshold, b.min_order_value, b.is_default, b.is_custom_area, b.is_active, b.sort_order])).rows[0];
  });
  await afterChange(req); await audit(req, 'zone_create', 'zone', z1.id);
  res.status(201).json({ zone: z1 });
}));
router.put('/zones/:id', asyncH(async (req, res) => {
  const zid = parse(id, req.params.id); const b = parse(zoneSchema, req.body);
  const z1 = await db.tx(async (c) => {
    if (b.is_default) await c.query('UPDATE delivery_zones SET is_default = FALSE WHERE id <> $1', [zid]);
    return (await c.query(`UPDATE delivery_zones SET name=$2, short_name=$3, delivery_charge=$4, free_delivery_threshold=$5, min_order_value=$6, is_default=$7, is_custom_area=$8, is_active=$9, sort_order=$10
      WHERE id = $1 RETURNING *`, [zid, b.name, b.short_name, b.delivery_charge, b.free_delivery_threshold, b.min_order_value, b.is_default, b.is_custom_area, b.is_active, b.sort_order])).rows[0];
  });
  if (!z1) throw notFound('Zone not found');
  await afterChange(req); await audit(req, 'zone_update', 'zone', zid);
  res.json({ zone: z1 });
}));
router.delete('/zones/:id', asyncH(async (req, res) => {
  const zid = parse(id, req.params.id);
  const active = (await db.query('SELECT count(*)::int AS n FROM delivery_zones WHERE is_active AND id <> $1', [zid])).rows[0].n;
  if (!active) throw conflict('You need at least one active delivery area.', 'LAST_ZONE');
  const r = await db.query('DELETE FROM delivery_zones WHERE id = $1 RETURNING id', [zid]);
  if (!r.rows[0]) throw notFound('Zone not found');
  await afterChange(req); await audit(req, 'zone_delete', 'zone', zid);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Settings (website, business, delivery & service, payments)
// ---------------------------------------------------------------------------------------------------------
const url = z.string().nullish().transform((s) => (s || '').trim()).refine((s) => !s || /^https?:\/\/[^\s"'<>]+$/i.test(s), 'Enter a full link starting with https://');
const SETTINGS_SCHEMAS = {
  business: z.object({
    name: text(2, 60),
    tagline: optText(120).transform((s) => s || ''),
    phone: z.string().transform((s) => s.replace(/\D/g, '').slice(-10)).refine((s) => /^\d{10}$/.test(s), 'Enter a 10-digit phone number'),
    contact_numbers: z.array(text(5, 20)).max(6).optional(),
    email: z.string().trim().email().max(120),
    address: optText(240).transform((s) => s || ''),
    maps_url: url,
    service_area_text: optText(120).transform((s) => s || ''),
  }).transform((b) => {
    const nums = [...new Set((b.contact_numbers || []).filter(Boolean))];
    if (!nums.length && b.phone) nums.push(b.phone);
    return { ...b, contact_numbers: nums };
  }),
  whatsapp: z.object({ order_number: waNumber, support_number: waNumber }),
  branding: z.object({
    logo_url: imageUrl.transform((s) => s || ''),
    favicon_url: imageUrl.transform((s) => s || ''),
    seo_title: optText(120).transform((s) => s || ''),
    seo_description: optText(240).transform((s) => s || ''),
    hero_title: text(2, 100),
    hero_bullets: z.array(text(1, 80)).max(5),
    hero_image: imageUrl.transform((s) => s || ''),
    nonveg_hero_title: optText(100).transform((s) => s || 'Delicious Non-Veg Food Delivered to You'),
    nonveg_hero_bullets: z.array(text(1, 80)).max(5).optional().default(['Fresh & Quality Meat', 'Hygienic & Safe Kitchen', 'Free Delivery on ₹149+']),
    nonveg_hero_image: imageUrl.transform((s) => s || ''),
    veg_world_badge: optText(40).transform((s) => s || '🌿 VEG WORLD'),
    nonveg_world_badge: optText(40).transform((s) => s || '🍗 NON-VEG WORLD'),
    search_placeholder: optText(120).transform((s) => s || ''),
    banner_enabled: bool.default(false),
    banner_text: optText(200).transform((s) => s || ''),
    banner_link: url,
  }),
  site_controls: z.object({
    default_world: z.enum(['veg', 'nonveg']).default('veg'),
    enable_nonveg_world: bool.default(true),
    default_language: z.enum(['en', 'hi']).default('en'),
    show_language_switcher: bool.default(true),
    show_pure_veg_filter: bool.default(true),
    show_hero_banner: bool.default(true),
    show_quick_actions: bool.default(true),
    home_show_dishes: bool.default(false),
    show_deals_section: bool.default(false),
    show_upfront_ratings: bool.default(false),
    show_bestseller_carousel: bool.default(true),
    carousel_interval_sec: z.coerce.number().int().min(2).max(15).default(3),
    show_trust_section: bool.default(true),
    show_local_food_section: bool.default(true),
    show_app_install_card: bool.default(true),
    show_delivery_partner_join: bool.default(true),
    show_restaurant_partner_join: bool.default(true),
    show_location_selector: bool.default(true),
    show_detect_location: bool.default(true),
    require_login_to_order: bool.default(true),
    allow_customer_cancel: bool.default(true),
    allow_reviews_submission: bool.default(true),
    auto_approve_reviews: bool.default(false),
    support_require_order_phone: bool.default(true),
    auto_open_whatsapp_on_order: bool.default(true),
    why_choose_title: optText(60).transform((s) => s || 'Why Choose Bhookzy?'),
    why_choose_points: z.array(text(1, 90)).max(5).optional().default(['Dedicated Veg & Non-Veg Kitchens', 'Great Combos & FREE Delivery ₹149+', 'Direct WhatsApp Order & UPI/COD']),
    app_card_badge: optText(40).transform((s) => s || 'HOME SCREEN APP'),
    app_card_title: optText(80).transform((s) => s || 'Use Bhookzy Like an App'),
    app_card_subtitle: optText(120).transform((s) => s || 'Tap browser menu (⋮) → "Add to Home Screen"'),
  }),
  social: z.object({ instagram: url, facebook: url, youtube: url, x: url }),
  footer: z.object({ text: optText(240).transform((s) => s || '') }),
  hours: z.object({ open: timeStr, close: timeStr, days: z.array(z.coerce.number().int().min(0).max(6)).max(7) }),
  service: z.object({ accepting_orders: bool, temporarily_closed: bool, closed_message: optText(200).transform((s) => s || ''), enforce_hours: bool,
    default_delivery_charge: money, default_free_delivery_threshold: money, min_order_value: money, delivery_info: optText(300).transform((s) => s || '') }),
  payment: z.object({
    cod_enabled: bool,
    upi_whatsapp_enabled: bool,
    upi_number: z.string().nullish().transform((s) => String(s || '').replace(/\D/g, '').slice(-10)).refine((s) => !s || /^\d{10}$/.test(s), 'Enter a valid 10-digit UPI mobile number').optional().transform((s) => s || '9110062453'),
    upi_id: z.string().trim().max(80).regex(/^([A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,})?$/, 'Enter a valid UPI ID like name@bank').optional().transform((s) => s || ''),
    upi_name: optText(60).transform((s) => s || 'Bhookzy'),
    upi_qr_url: imageUrl.transform((s) => s || ''),
    manual_verification_enabled: bool.default(true),
    razorpay_enabled: bool.default(false),
    razorpay_key_id: z.string().trim().max(120).optional().transform((s) => s || ''),
    razorpay_key_secret: z.string().trim().max(200).optional().transform((s) => s || ''),
  }),
  cloudinary: z.object({
    cloud_name: z.string().trim().max(100).optional().transform((s) => s || ''),
    api_key: z.string().trim().max(100).optional().transform((s) => s || ''),
    api_secret: z.string().trim().max(200).optional().transform((s) => s || ''),
  }),
};

function safeAdminSettings(s) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = s[k];
  out.cloudinary = {
    cloud_name: s.cloudinary?.cloud_name || '',
    api_key: s.cloudinary?.api_key || '',
    api_secret: '',
    has_secret: Boolean(s.cloudinary?.api_secret),
    env_configured: Boolean(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret),
  };
  out.payment = {
    ...s.payment,
    razorpay_key_id: s.payment?.razorpay_key_id || '',
    razorpay_key_secret: '',
    has_razorpay_secret: Boolean(s.payment?.razorpay_key_secret),
  };
  return out;
}

router.get('/settings', asyncH(async (req, res) => {
  const s = await getSettings({ fresh: true });
  res.json({ settings: safeAdminSettings(s) });
}));
router.put('/settings/:group', asyncH(async (req, res) => {
  const group = req.params.group;
  if (!SETTINGS_SCHEMAS[group]) throw notFound('Unknown settings section');
  let value = parse(SETTINGS_SCHEMAS[group], req.body);
  if (group === 'cloudinary' && !value.api_secret) {
    const cur = (await getSettings({ fresh: true })).cloudinary || {};
    if (value.cloud_name && value.api_key && cur.api_secret) {
      value = { ...value, api_secret: cur.api_secret };
    }
  }
  if (group === 'payment') {
    const cur = (await getSettings({ fresh: true })).payment || {};
    if (!value.razorpay_key_secret && value.razorpay_key_id && cur.razorpay_key_secret) {
      value = { ...value, razorpay_key_secret: cur.razorpay_key_secret };
    }
    if (value.razorpay_enabled && (!value.razorpay_key_id || !value.razorpay_key_secret)) {
      throw badRequest('Enter both Razorpay Key ID and Key Secret to enable Razorpay.', 'RAZORPAY_KEYS_REQUIRED');
    }
  }
  await saveGroup(group, value, req.admin.id);
  await afterChange(req);
  await audit(req, 'settings_update', 'settings', group);
  const fresh = await getSettings({ fresh: true });
  res.json({ ok: true, settings: { [group]: safeAdminSettings(fresh)[group] }, store: storeStatus(fresh) });
}));

router.patch('/store-status', asyncH(async (req, res) => {
  const b = parse(z.object({
    open: z.boolean(),
    closed_message: optText(200).optional(),
  }), req.body);
  const cur = (await getSettings({ fresh: true })).service;
  const next = {
    ...cur,
    accepting_orders: b.open ? true : cur.accepting_orders,
    temporarily_closed: !b.open,
    ...(b.open ? { enforce_hours: false } : {}),
    ...(b.closed_message ? { closed_message: b.closed_message } : {}),
  };
  await saveGroup('service', next, req.admin.id);
  await afterChange(req);
  await audit(req, 'store_status', 'settings', 'service', { open: b.open });
  const fresh = await getSettings({ fresh: true });
  res.json({ ok: true, store: storeStatus(fresh), service: fresh.service });
}));

// ---------------------------------------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------------------------------------
router.get('/customers', asyncH(async (req, res) => {
  const params = []; let where = 'TRUE';
  if (req.query.q) { params.push(`%${String(req.query.q).slice(0, 40).replace(/[%_\\]/g, '\\$&')}%`); where += ` AND (c.name ILIKE $1 OR c.phone LIKE $1)`; }
  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.page_size, 10) || 30));
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const total = (await db.query(`SELECT count(*)::int AS n FROM customers c WHERE ${where}`, params)).rows[0].n;
  params.push(pageSize, (page - 1) * pageSize);
  const rows = (await db.query(
    `SELECT c.id, c.name, c.phone, c.created_at,
            count(o.id) FILTER (WHERE o.status <> 'cancelled')::int AS orders,
            COALESCE(sum(o.total) FILTER (WHERE o.status = 'delivered'), 0)::int AS total_spent,
            max(o.created_at) AS last_order_at,
            (count(o.id) FILTER (WHERE o.status <> 'cancelled')) >= 2 AS is_repeat
       FROM customers c LEFT JOIN orders o ON o.customer_id = c.id WHERE ${where}
      GROUP BY c.id ORDER BY max(o.created_at) DESC NULLS LAST, c.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
  res.json({ customers: rows, total, page, page_size: pageSize });
}));
router.get('/customers/:id', asyncH(async (req, res) => {
  const cid = parse(id, req.params.id);
  const c = (await db.query('SELECT id, name, phone, notes, created_at FROM customers WHERE id = $1', [cid])).rows[0];
  if (!c) throw notFound('Customer not found');
  const orders = (await db.query(
    `SELECT o.id, o.order_code, o.created_at, o.status, o.total, o.restaurant_name, o.payment_method, p.status AS payment_status,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id) FROM order_items oi WHERE oi.order_id = o.id) AS items_summary
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.customer_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [cid])).rows;
  res.json({ customer: c, orders });
}));
router.patch('/customers/:id', asyncH(async (req, res) => {
  const { notes } = parse(z.object({ notes: optText(500, true) }), req.body);
  await db.query('UPDATE customers SET notes = $2 WHERE id = $1', [parse(id, req.params.id), notes]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Reviews (moderation)
// ---------------------------------------------------------------------------------------------------------
router.get('/reviews', asyncH(async (req, res) => {
  const params = []; let where = 'TRUE';
  if (['pending', 'approved', 'hidden'].includes(req.query.status)) { params.push(req.query.status); where = 'r.status = $1'; }
  res.json({ reviews: (await db.query(
    `SELECT r.*, rs.name AS restaurant_name FROM reviews r LEFT JOIN restaurants rs ON rs.id = r.restaurant_id WHERE ${where} ORDER BY r.created_at DESC LIMIT 200`, params)).rows });
}));
router.patch('/reviews/:id', asyncH(async (req, res) => {
  const { status, partner_reply } = parse(z.object({
    status: z.enum(['pending', 'approved', 'hidden']).optional(),
    partner_reply: optText(500, true).optional(),
  }), req.body);
  const rid = parse(id, req.params.id);
  const cur = (await db.query('SELECT id, status, partner_reply FROM reviews WHERE id = $1', [rid])).rows[0];
  if (!cur) throw notFound('Review not found');
  const nextStatus = status || cur.status;
  const nextReply = partner_reply !== undefined ? (partner_reply || null) : cur.partner_reply;
  await db.query(
    `UPDATE reviews
        SET status = $2,
            partner_reply = $3,
            partner_replied_at = CASE WHEN $3 IS NOT NULL AND $3 <> '' THEN COALESCE(partner_replied_at, now()) ELSE NULL END
      WHERE id = $1`,
    [rid, nextStatus, nextReply],
  );
  await afterChange(req);
  await audit(req, 'review_update', 'review', rid, { status: nextStatus, replied: Boolean(nextReply) });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Priority Support & Complaints Desk
// ---------------------------------------------------------------------------------------------------------
router.get('/support-tickets', asyncH(async (req, res) => {
  const params = [];
  let where = 'TRUE';
  if (['open', 'in_progress', 'resolved'].includes(req.query.status)) {
    params.push(req.query.status);
    where = 't.status = $1';
  }
  const [ticketsRes, countsRes] = await Promise.all([
    db.query(
      `SELECT t.*, u.email AS user_email, rb.full_name AS resolved_by_name
         FROM support_tickets t
         LEFT JOIN users u ON u.id = t.user_id
         LEFT JOIN users rb ON rb.id = t.resolved_by
        WHERE ${where}
        ORDER BY (t.status = 'open') DESC, (t.status = 'in_progress') DESC, t.created_at DESC
        LIMIT 200`,
      params,
    ),
    db.query(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
              count(*) FILTER (WHERE status = 'resolved')::int AS resolved
         FROM support_tickets`,
    ),
  ]);
  res.json({ tickets: ticketsRes.rows, counts: countsRes.rows[0] || { open: 0, in_progress: 0, resolved: 0 } });
}));

router.patch('/support-tickets/:id', asyncH(async (req, res) => {
  const tid = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['open', 'in_progress', 'resolved']),
    admin_note: optText(600, true).optional(),
  }), req.body);
  const r = await db.query(
    `UPDATE support_tickets
        SET status = $2,
            admin_note = COALESCE($3, admin_note),
            resolved_by = CASE WHEN $2 = 'resolved' THEN $4 ELSE resolved_by END,
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [tid, b.status, b.admin_note !== undefined ? b.admin_note : null, req.admin.id],
  );
  if (!r.rows[0]) throw notFound('Support ticket not found');
  await audit(req, 'support_ticket_update', 'support_ticket', tid, { status: b.status });
  res.json({ ok: true, ticket: r.rows[0] });
}));

router.delete('/support-tickets/:id', asyncH(async (req, res) => {
  await db.query('DELETE FROM support_tickets WHERE id = $1', [parse(id, req.params.id)]);
  res.json({ ok: true });
}));
router.delete('/reviews/:id', asyncH(async (req, res) => {
  await db.query('DELETE FROM reviews WHERE id = $1', [parse(id, req.params.id)]);
  await afterChange(req);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Team (owner + restaurant managers)
// ---------------------------------------------------------------------------------------------------------
const TEAM_SQL = `
  SELECT u.id, u.email, u.full_name, u.is_active, a.role, a.last_login_at, a.created_at,
         COALESCE((SELECT json_agg(ar.restaurant_id) FROM admin_restaurants ar WHERE ar.admin_user_id = u.id), '[]'::json) AS restaurant_ids
    FROM users u JOIN admin_users a ON a.user_id = u.id`;
router.get('/team', asyncH(async (req, res) => res.json({ team: (await db.query(`${TEAM_SQL} ORDER BY a.role, u.id`)).rows })));
router.post('/team', asyncH(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().email().max(120), full_name: text(2, 80), password: z.string().max(200), role: z.enum(['owner', 'manager']), restaurant_ids: z.array(id).max(50).default([]) }), req.body);
  if (b.role === 'manager' && !b.restaurant_ids.length) throw badRequest('Choose at least one restaurant for a manager.', 'VALIDATION');
  const uid = await createAdmin({ email: b.email, password: b.password, name: b.full_name, role: b.role, restaurantIds: b.restaurant_ids, createdBy: req.admin.id });
  await audit(req, 'team_create', 'user', uid, { role: b.role });
  res.status(201).json({ member: (await db.query(`${TEAM_SQL} WHERE u.id = $1`, [uid])).rows[0] });
}));
router.patch('/team/:id', asyncH(async (req, res) => {
  const uid = parse(id, req.params.id);
  const b = parse(z.object({ full_name: text(2, 80).optional(), is_active: bool.optional(), restaurant_ids: z.array(id).max(50).optional(), new_password: z.string().max(200).optional() }), req.body);
  const cur = (await db.query(`${TEAM_SQL} WHERE u.id = $1`, [uid])).rows[0];
  if (!cur) throw notFound('Team member not found');
  if (b.is_active === false) {
    if (uid === req.admin.id) throw forbidden('You cannot deactivate your own account.');
    if (cur.role === 'owner') {
      const others = (await db.query(`SELECT count(*)::int AS n FROM users u JOIN admin_users a ON a.user_id = u.id WHERE a.role='owner' AND u.is_active AND u.id <> $1`, [uid])).rows[0].n;
      if (!others) throw conflict('There must always be at least one active owner.', 'LAST_OWNER');
    }
  }
  await db.tx(async (c) => {
    if (b.full_name) await c.query('UPDATE users SET full_name = $2 WHERE id = $1', [uid, b.full_name]);
    if (b.is_active !== undefined) {
      await c.query('UPDATE users SET is_active = $2 WHERE id = $1', [uid, b.is_active]);
      if (!b.is_active) await c.query('DELETE FROM admin_sessions WHERE user_id = $1', [uid]);
    }
    if (b.new_password) {
      const problem = passwordProblem(b.new_password); if (problem) throw badRequest(problem, 'WEAK_PASSWORD');
      await c.query('UPDATE users SET password_hash = $2 WHERE id = $1', [uid, await hashPassword(b.new_password)]);
      await c.query('DELETE FROM admin_sessions WHERE user_id = $1', [uid]);
    }
    if (b.restaurant_ids && cur.role === 'manager') {
      await c.query('DELETE FROM admin_restaurants WHERE admin_user_id = $1', [uid]);
      for (const rid of b.restaurant_ids) await c.query('INSERT INTO admin_restaurants(admin_user_id, restaurant_id) VALUES ($1,$2)', [uid, rid]);
    }
  });
  await audit(req, 'team_update', 'user', uid, { fields: Object.keys(b).filter((k) => k !== 'new_password') });
  res.json({ member: (await db.query(`${TEAM_SQL} WHERE u.id = $1`, [uid])).rows[0] });
}));

// ---------------------------------------------------------------------------------------------------------
// Activity log (read-only)
// ---------------------------------------------------------------------------------------------------------
router.get('/activity', asyncH(async (req, res) => {
  res.json({ activity: (await db.query(
    `SELECT l.id, l.action, l.entity, l.entity_id, l.details, l.created_at, u.full_name FROM admin_audit_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 150`)).rows });
}));

module.exports = router;
