'use strict';
const express = require('express');
const db = require('../db');
const { asyncH, parse, slugify, notFound, conflict } = require('../lib/util');
const { z, text, optText, money, optMoney, id, bool, imageUrl, timeStr } = require('../lib/schemas');
const { requireOwner, assertRestaurantAccess, audit } = require('../middleware/auth');
const { bumpMenuVersion } = require('../lib/settings');

const router = express.Router();

const mapsUrl = z.string().nullish().transform((s) => (s || '').trim()).refine((s) => !s || (s.length <= 500 && /^https?:\/\/[^\s"'<>]+$/i.test(s)), 'Enter a valid Google Maps link starting with https://');

const schema = z.object({
  name: text(2, 80),
  description: optText(600, true),
  cuisine_text: optText(160),
  food_scope: z.enum(['veg', 'non_veg', 'both']).default('veg'),
  vendor_type: z.enum(['restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet']).default('restaurant'),
  logo_url: imageUrl, cover_url: imageUrl,
  address: optText(240), area: optText(80),
  service_areas: z.array(text(2, 80)).max(25).optional().default([]),
  phone: optText(20),
  contact_numbers: z.array(text(5, 20)).max(6).optional().default([]),
  maps_url: mapsUrl.transform((s) => s || null),
  latitude: z.union([z.null(), z.literal(''), z.coerce.number().min(-90).max(90)]).optional().transform((v) => (v === '' || v === undefined ? null : v)),
  longitude: z.union([z.null(), z.literal(''), z.coerce.number().min(-180).max(180)]).optional().transform((v) => (v === '' || v === undefined ? null : v)),
  delivery_available: bool.default(true),
  min_order_value: money.default(0),
  delivery_charge: optMoney, free_delivery_above: optMoney,
  prep_time_min: z.coerce.number().int().min(0).max(240).default(20),
  est_delivery_min: z.coerce.number().int().min(0).max(240).default(25),
  est_delivery_max: z.coerce.number().int().min(0).max(240).default(35),
  online_ordering_enabled: bool.default(true),
  is_featured: bool.default(false),
  is_active: bool.default(true),
  sort_order: z.coerce.number().int().min(0).max(9999).default(0),
  rating: z.union([z.null(), z.literal(''), z.coerce.number().min(0).max(5)]).optional().transform((v) => (v === '' || v === undefined ? null : v)),
  rating_count_text: optText(40),
}).refine((r) => r.est_delivery_max >= r.est_delivery_min, { message: 'Max delivery time must be at least the min', path: ['est_delivery_max'] })
  .transform((r) => {
    const nums = [...new Set((r.contact_numbers || []).filter(Boolean))];
    if (!nums.length && r.phone) nums.push(r.phone);
    return { ...r, contact_numbers: nums, phone: nums[0] || r.phone || null };
  });

const COLS = ['name', 'description', 'cuisine_text', 'food_scope', 'vendor_type', 'logo_url', 'cover_url', 'address', 'area', 'service_areas', 'phone', 'contact_numbers', 'maps_url', 'latitude', 'longitude', 'delivery_available',
  'min_order_value', 'delivery_charge', 'free_delivery_above', 'prep_time_min', 'est_delivery_min', 'est_delivery_max', 'online_ordering_enabled',
  'is_featured', 'is_active', 'sort_order', 'rating', 'rating_count_text'];

const colVal = (b, k) => {
  if (k === 'contact_numbers') return JSON.stringify(b.contact_numbers || []);
  if (k === 'service_areas') return Array.isArray(b.service_areas) ? b.service_areas : [];
  return b[k];
};

const hoursSchema = z.array(z.object({
  day_of_week: z.coerce.number().int().min(0).max(6), opens_at: timeStr, closes_at: timeStr, is_closed: bool.default(false),
})).length(7);

async function uniqueSlug(name, exceptId) {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const r = await db.query('SELECT id FROM restaurants WHERE slug = $1 AND ($2::bigint IS NULL OR id <> $2)', [slug, exceptId || null]);
    if (!r.rows[0]) return slug;
  }
  return `${base}-${Date.now()}`;
}

async function withHours(rows) {
  if (!rows.length) return rows;
  const h = (await db.query('SELECT * FROM restaurant_hours WHERE restaurant_id = ANY($1) ORDER BY day_of_week', [rows.map((r) => r.id)])).rows;
  return rows.map((r) => {
    const mine = h.filter((x) => x.restaurant_id === r.id);
    const days = [];
    for (let d = 0; d < 7; d++) days.push(mine.find((x) => x.day_of_week === d) || { restaurant_id: r.id, day_of_week: d, opens_at: '17:00:00', closes_at: '22:30:00', is_closed: false });
    return { ...r, hours: days.map((x) => ({ day_of_week: x.day_of_week, opens_at: String(x.opens_at).slice(0, 5), closes_at: String(x.closes_at).slice(0, 5), is_closed: x.is_closed })) };
  });
}

router.get('/', asyncH(async (req, res) => {
  const params = [];
  let where = 'TRUE';
  if (!req.scope.all) { params.push(req.scope.restaurantIds.length ? req.scope.restaurantIds : [0]); where = `r.id = ANY($1)`; }
  const rows = (await db.query(
    `SELECT r.*, (SELECT count(*)::int FROM products p WHERE p.restaurant_id = r.id) AS item_count,
            (SELECT count(*)::int FROM restaurant_categories c WHERE c.restaurant_id = r.id) AS category_count,
            (SELECT count(*)::int FROM orders o WHERE o.restaurant_id = r.id) AS order_count
       FROM restaurants r WHERE ${where} ORDER BY r.sort_order, r.id`, params)).rows;
  res.json({ restaurants: await withHours(rows) });
}));

router.get('/:id', asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  assertRestaurantAccess(req, rid);
  const rows = (await db.query('SELECT * FROM restaurants WHERE id = $1', [rid])).rows;
  if (!rows[0]) throw notFound('Restaurant not found');
  res.json({ restaurant: (await withHours(rows))[0] });
}));

router.post('/', requireOwner, asyncH(async (req, res) => {
  const b = parse(schema, req.body);
  const slug = await uniqueSlug(b.name);
  const r = await db.tx(async (c) => {
    const cols = ['slug', ...COLS];
    const vals = [slug, ...COLS.map((k) => colVal(b, k))];
    const row = (await c.query(`INSERT INTO restaurants (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, vals)).rows[0];
    for (let d = 0; d < 7; d++) await c.query('INSERT INTO restaurant_hours(restaurant_id, day_of_week) VALUES ($1,$2)', [row.id, d]);
    await bumpMenuVersion(c);
    return row;
  });
  req.app.locals.invalidateMenuCache();
  await audit(req, 'restaurant_create', 'restaurant', r.id, { name: r.name });
  res.status(201).json({ restaurant: (await withHours([r]))[0] });
}));

router.put('/:id', requireOwner, asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  const b = parse(schema, req.body);
  const sets = COLS.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const r = (await db.query(`UPDATE restaurants SET ${sets} WHERE id = $1 RETURNING *`, [rid, ...COLS.map((k) => colVal(b, k))])).rows[0];
  if (!r) throw notFound('Restaurant not found');
  await bumpMenuVersion(); req.app.locals.invalidateMenuCache();
  await audit(req, 'restaurant_update', 'restaurant', rid, { name: r.name });
  res.json({ restaurant: (await withHours([r]))[0] });
}));

router.put('/:id/hours', requireOwner, asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  const hours = parse(hoursSchema, req.body.hours);
  if (new Set(hours.map((h) => h.day_of_week)).size !== 7) throw conflict('Send one entry for each day of the week.', 'VALIDATION');
  await db.tx(async (c) => {
    if (!(await c.query('SELECT 1 FROM restaurants WHERE id = $1', [rid])).rows[0]) throw notFound('Restaurant not found');
    for (const h of hours) {
      await c.query(
        `INSERT INTO restaurant_hours(restaurant_id, day_of_week, opens_at, closes_at, is_closed) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (restaurant_id, day_of_week) DO UPDATE SET opens_at = EXCLUDED.opens_at, closes_at = EXCLUDED.closes_at, is_closed = EXCLUDED.is_closed`,
        [rid, h.day_of_week, h.opens_at, h.closes_at, h.is_closed]);
    }
    await bumpMenuVersion(c);
  });
  req.app.locals.invalidateMenuCache();
  await audit(req, 'restaurant_hours', 'restaurant', rid);
  res.json({ ok: true });
}));

router.post('/reorder', requireOwner, asyncH(async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).min(1).max(200) }), req.body);
  await db.tx(async (c) => {
    for (let i = 0; i < ids.length; i++) await c.query('UPDATE restaurants SET sort_order = $2 WHERE id = $1', [ids[i], (i + 1) * 10]);
    await bumpMenuVersion(c);
  });
  req.app.locals.invalidateMenuCache();
  res.json({ ok: true });
}));

// Restaurants with order history can never be erased: deactivate them instead (is_active = false).
router.delete('/:id', requireOwner, asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  const n = (await db.query('SELECT count(*)::int AS n FROM orders WHERE restaurant_id = $1', [rid])).rows[0].n;
  if (n > 0) throw conflict(`This restaurant has ${n} order${n === 1 ? '' : 's'} on record, so it can't be deleted. Deactivate it instead — it will disappear from the website but your history stays intact.`, 'HAS_ORDERS');
  const r = await db.query('DELETE FROM restaurants WHERE id = $1 RETURNING name', [rid]);
  if (!r.rows[0]) throw notFound('Restaurant not found');
  await bumpMenuVersion(); req.app.locals.invalidateMenuCache();
  await audit(req, 'restaurant_delete', 'restaurant', rid, { name: r.rows[0].name });
  res.json({ ok: true });
}));

module.exports = router;
