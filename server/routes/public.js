'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, cleanText, notFound } = require('../lib/util');
const { getSettings, publicSettings } = require('../lib/settings');
const { loadPublicMenu } = require('../lib/catalog');
const { quote, publicQuote } = require('../lib/pricing');
const { createOrder, trackOrder, lookupDeviceOrders } = require('../lib/orders');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();

// ---- shared validators -------------------------------------------------------------------------------------
const text = (min, max) => z.string().transform((s) => cleanText(s, max)).refine((s) => s.length >= min, { message: min ? `Must be at least ${min} characters` : 'Required' });
const optText = (max, multiline = false) => z.string().optional().nullable().transform((s) => (s ? cleanText(s, max, { multiline }) : ''));
const id = z.coerce.number().int().positive();

function normalisePhone(v) {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
const phone = z.string().transform(normalisePhone).refine((p) => /^[6-9]\d{9}$/.test(p), { message: 'Enter a valid 10-digit Indian mobile number' });

const itemSchema = z.object({
  product_id: id, variant_id: id,
  qty: z.coerce.number().int().min(1).max(25),
  spice: z.string().max(30).optional().nullable().transform((s) => s || ''),
  addon_ids: z.array(id).max(10).default([]),
});
const basketSchema = {
  restaurant_id: id,
  items: z.array(itemSchema).min(1, 'Your bag is empty').max(60),
  coupon_code: z.string().max(30).optional().nullable(),
  zone_id: id.optional().nullable(),
};
const quoteSchema = z.object({ ...basketSchema, phone: phone.optional(), payment_method: z.enum(['cod', 'upi_whatsapp']).optional() });
const orderSchema = z.object({
  ...basketSchema,
  payment_method: z.enum(['cod', 'upi_whatsapp']),
  customer: z.object({ name: text(2, 80), phone }),
  address: z.object({
    tag: z.enum(['Home', 'Hostel / PG', 'Office']).default('Home'),
    house: text(2, 200), area: optText(200), landmark: optText(120), instructions: optText(300, true),
  }),
  idempotency_key: z.string().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
  expected_total: z.coerce.number().int().min(0).optional().nullable(),
});

// ---- limits ------------------------------------------------------------------------------------------------
const quoteLimit = rateLimit({ windowMs: 60_000, max: 90, name: 'quote' });
const orderLimit = rateLimit({ windowMs: 10 * 60_000, max: 15, name: 'order', message: 'Too many order attempts. Please wait a few minutes.' });
const trackLimit = rateLimit({ windowMs: 10 * 60_000, max: 40, name: 'track' });
const reviewLimit = rateLimit({ windowMs: 60 * 60_000, max: 8, name: 'review' });

// ---- health ------------------------------------------------------------------------------------------------
router.get('/health', asyncH(async (req, res) => {
  await db.query('SELECT 1');
  res.json({ ok: true });
}));

// ---- menu (cached briefly; admin edits clear the cache so changes are instant) --------------------------------
let menuCache = { at: 0, body: null, etag: null };
function invalidateMenuCache() { menuCache = { at: 0, body: null, etag: null }; }
router.invalidateMenuCache = invalidateMenuCache;

router.get('/menu', asyncH(async (req, res) => {
  const now = Date.now();
  if (!menuCache.body || now - menuCache.at > 10_000) {
    const [menu, settings] = await Promise.all([loadPublicMenu(), getSettings({ fresh: true })]);
    const body = JSON.stringify({ ...menu, settings: publicSettings(settings), server_time: new Date().toISOString() });
    menuCache = { at: now, body, etag: `W/"m${menu.version}-${body.length}-${require('crypto').createHash('sha1').update(body.replace(/"server_time":"[^"]+"/, '')).digest('hex').slice(0, 12)}"` };
  }
  res.set('Cache-Control', 'no-cache');
  res.set('ETag', menuCache.etag);
  if (req.get('if-none-match') === menuCache.etag) return res.status(304).end();
  res.type('json').send(menuCache.body);
}));

router.get('/menu/version', asyncH(async (req, res) => {
  const s = await getSettings();
  res.set('Cache-Control', 'no-store');
  res.json({ version: s.menu_version });
}));

// ---- quote & orders ------------------------------------------------------------------------------------------
router.post('/quote', quoteLimit, asyncH(async (req, res) => {
  const body = parse(quoteSchema, req.body);
  const q = await quote(db, body);
  res.json({ quote: publicQuote(q) });
}));

router.post('/orders', orderLimit, asyncH(async (req, res) => {
  const body = parse(orderSchema, req.body);
  const result = await createOrder(body);
  res.status(result.replay || result.duplicate ? 200 : 201).json({
    order: result.order, tracking_token: result.tracking_token, whatsapp_url: result.whatsapp_url,
    replay: !!result.replay, duplicate: !!result.duplicate,
  });
}));

router.post('/orders/track', trackLimit, asyncH(async (req, res) => {
  const body = parse(z.object({ order_id: z.string().min(6).max(20), phone: phone.optional(), token: z.string().max(100).optional() }), req.body);
  if (!body.phone && !body.token) throw notFound('We could not find an order with those details.');
  res.set('Cache-Control', 'no-store');
  res.json({ order: await trackOrder(body) });
}));

router.post('/orders/lookup', trackLimit, asyncH(async (req, res) => {
  const body = parse(z.object({ orders: z.array(z.object({ order_id: z.string().max(20), token: z.string().max(100) })).max(20) }), req.body);
  res.set('Cache-Control', 'no-store');
  res.json({ orders: await lookupDeviceOrders(body.orders) });
}));

// ---- reviews -------------------------------------------------------------------------------------------------
router.post('/reviews', reviewLimit, asyncH(async (req, res) => {
  const body = parse(z.object({
    customer_name: text(2, 80), rating: z.coerce.number().int().min(1).max(5), comment: text(3, 500), restaurant_id: id.optional().nullable(),
  }), req.body);
  await db.query(`INSERT INTO reviews(customer_name, rating, comment, restaurant_id, status) VALUES ($1,$2,$3,$4,'pending')`,
    [body.customer_name, body.rating, body.comment, body.restaurant_id || null]);
  res.status(201).json({ ok: true, message: 'Thank you! Your review will appear once approved.' });
}));

module.exports = router;
