'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound, conflict } = require('../lib/util');
const { text, optText, id, bool, phone } = require('../lib/schemas');
const { getSettings } = require('../lib/settings');
const { isAvailableNow } = require('../lib/catalog');
const { listUserOrders, getUserOrder, getOrderForReorder, cancelByCustomer } = require('../lib/orders');
const { submitDeliveredOrderReview } = require('../lib/reviews');
const { originCheck } = require('../middleware/auth');
const { requireCustomer } = require('../middleware/customerAuth');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(originCheck);
router.use(requireCustomer);

const MAX_SAVED_ADDRESSES = 15;

const profilePatchSchema = z.object({
  full_name: text(2, 80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  phone,
});

const addressSchema = z.object({
  label: z.enum(['Home', 'Hostel / PG', 'Office', 'Other']).default('Home'),
  recipient_name: text(2, 80),
  phone,
  house: text(2, 200),
  zone_id: id.optional().nullable(),
  custom_area: optText(200).transform((s) => s || ''),
  landmark: optText(120).transform((s) => s || ''),
  instructions: optText(300, true).transform((s) => s || ''),
  is_default: bool.default(false),
});

const ADDRESS_SELECT = `
  SELECT a.id, a.label, a.recipient_name, a.phone, a.house, a.zone_id, a.custom_area,
         a.landmark, a.instructions, a.is_default, a.created_at, a.updated_at,
         z.name AS zone_name, z.short_name AS zone_short_name, z.is_custom_area AS zone_is_custom
    FROM customer_addresses a
    LEFT JOIN delivery_zones z ON z.id = a.zone_id`;

async function resolveAddressZone(client, zoneId, customArea) {
  let zone = null;
  if (zoneId) {
    zone = (await client.query('SELECT id, name, is_custom_area FROM delivery_zones WHERE id = $1 AND is_active', [zoneId])).rows[0];
    if (!zone) throw badRequest('Please choose a valid delivery area.', 'ZONE_INVALID');
  } else {
    zone = (await client.query('SELECT id, name, is_custom_area FROM delivery_zones WHERE is_active ORDER BY is_default DESC, sort_order, id LIMIT 1')).rows[0];
  }
  if (zone && zone.is_custom_area && (!customArea || customArea.trim().length < 2)) {
    throw badRequest('Please enter your area / locality.', 'VALIDATION', { custom_area: 'Required' });
  }
  return { zoneId: zone ? zone.id : null, customArea: zone && zone.is_custom_area ? customArea.trim() : null };
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
router.get('/profile', asyncH(async (req, res) => {
  const user = (await db.query(
    `SELECT id, full_name, email, phone, created_at, last_login_at FROM users WHERE id = $1 AND kind = 'customer'`,
    [req.customer.id],
  )).rows[0];
  if (!user) throw notFound('Account not found.');
  const stats = (await db.query(
    `SELECT count(*)::int AS total_orders,
            count(*) FILTER (WHERE status NOT IN ('delivered', 'cancelled'))::int AS active_orders,
            (SELECT count(*)::int FROM customer_addresses WHERE user_id = $1) AS addresses_count
       FROM orders WHERE user_id = $1`,
    [req.customer.id],
  )).rows[0];
  res.json({ user, stats });
}));

router.patch('/profile', asyncH(async (req, res) => {
  const b = parse(profilePatchSchema, req.body);
  const user = await db.tx(async (client) => {
    const emailConflict = (await client.query('SELECT 1 FROM users WHERE lower(email) = $1 AND id <> $2', [b.email, req.customer.id])).rows[0];
    if (emailConflict) throw conflict('That email address is already linked to another account.', 'EMAIL_IN_USE');

    const phoneConflict = (await client.query(`SELECT 1 FROM users WHERE phone = $1 AND kind = 'customer' AND id <> $2`, [b.phone, req.customer.id])).rows[0];
    if (phoneConflict) throw conflict('That mobile number is already linked to another account.', 'PHONE_IN_USE');

    const updated = (await client.query(
      `UPDATE users SET full_name = $2, email = $3, phone = $4 WHERE id = $1
       RETURNING id, full_name, email, phone, created_at, last_login_at`,
      [req.customer.id, b.full_name, b.email, b.phone],
    )).rows[0];

    await client.query(
      `UPDATE customers SET name = $2 WHERE user_id = $1`,
      [req.customer.id, b.full_name],
    );
    return updated;
  });
  res.json({ user });
}));

// ---------------------------------------------------------------------------
// Saved Delivery Addresses
// ---------------------------------------------------------------------------
router.get('/addresses', asyncH(async (req, res) => {
  const { rows } = await db.query(
    `${ADDRESS_SELECT} WHERE a.user_id = $1 ORDER BY a.is_default DESC, a.id DESC`,
    [req.customer.id],
  );
  res.json({ addresses: rows });
}));

router.post('/addresses', asyncH(async (req, res) => {
  const b = parse(addressSchema, req.body);
  const address = await db.tx(async (client) => {
    const count = (await client.query('SELECT count(*)::int AS n FROM customer_addresses WHERE user_id = $1', [req.customer.id])).rows[0].n;
    if (count >= MAX_SAVED_ADDRESSES) throw badRequest(`You can save up to ${MAX_SAVED_ADDRESSES} delivery addresses.`, 'ADDRESS_LIMIT');

    const { zoneId, customArea } = await resolveAddressZone(client, b.zone_id, b.custom_area);
    const makeDefault = b.is_default || count === 0;
    if (makeDefault) {
      await client.query('UPDATE customer_addresses SET is_default = FALSE WHERE user_id = $1', [req.customer.id]);
    }
    const ins = (await client.query(
      `INSERT INTO customer_addresses (user_id, label, recipient_name, phone, house, zone_id, custom_area, landmark, instructions, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [req.customer.id, b.label, b.recipient_name, b.phone, b.house, zoneId, customArea, b.landmark || null, b.instructions || null, makeDefault],
    )).rows[0];
    return (await client.query(`${ADDRESS_SELECT} WHERE a.id = $1`, [ins.id])).rows[0];
  });
  res.status(201).json({ address });
}));

router.put('/addresses/:id', asyncH(async (req, res) => {
  const aid = parse(id, req.params.id);
  const b = parse(addressSchema, req.body);
  const address = await db.tx(async (client) => {
    const cur = (await client.query('SELECT id, is_default FROM customer_addresses WHERE id = $1 AND user_id = $2 FOR UPDATE', [aid, req.customer.id])).rows[0];
    if (!cur) throw notFound('Address not found');

    const { zoneId, customArea } = await resolveAddressZone(client, b.zone_id, b.custom_area);
    const makeDefault = b.is_default || cur.is_default;
    if (makeDefault) {
      await client.query('UPDATE customer_addresses SET is_default = FALSE WHERE user_id = $1 AND id <> $2', [req.customer.id, aid]);
    }
    await client.query(
      `UPDATE customer_addresses
          SET label = $3, recipient_name = $4, phone = $5, house = $6, zone_id = $7,
              custom_area = $8, landmark = $9, instructions = $10, is_default = $11
        WHERE id = $1 AND user_id = $2`,
      [aid, req.customer.id, b.label, b.recipient_name, b.phone, b.house, zoneId, customArea, b.landmark || null, b.instructions || null, makeDefault],
    );
    return (await client.query(`${ADDRESS_SELECT} WHERE a.id = $1`, [aid])).rows[0];
  });
  res.json({ address });
}));

router.patch('/addresses/:id/default', asyncH(async (req, res) => {
  const aid = parse(id, req.params.id);
  const address = await db.tx(async (client) => {
    const cur = (await client.query('SELECT id FROM customer_addresses WHERE id = $1 AND user_id = $2', [aid, req.customer.id])).rows[0];
    if (!cur) throw notFound('Address not found');
    await client.query('UPDATE customer_addresses SET is_default = (id = $2) WHERE user_id = $1', [req.customer.id, aid]);
    return (await client.query(`${ADDRESS_SELECT} WHERE a.id = $1`, [aid])).rows[0];
  });
  res.json({ address });
}));

router.delete('/addresses/:id', asyncH(async (req, res) => {
  const aid = parse(id, req.params.id);
  await db.tx(async (client) => {
    const del = (await client.query('DELETE FROM customer_addresses WHERE id = $1 AND user_id = $2 RETURNING is_default', [aid, req.customer.id])).rows[0];
    if (!del) throw notFound('Address not found');
    if (del.is_default) {
      await client.query(
        `UPDATE customer_addresses SET is_default = TRUE
          WHERE id = (SELECT id FROM customer_addresses WHERE user_id = $1 ORDER BY id DESC LIMIT 1)`,
        [req.customer.id],
      );
    }
  });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Orders, Tracking & Reorder (strictly scoped to req.customer.id)
// ---------------------------------------------------------------------------
router.get('/orders', asyncH(async (req, res) => {
  const filter = ['active', 'past', 'all'].includes(req.query.filter) ? req.query.filter : 'all';
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
  const orders = await listUserOrders(req.customer.id, { filter, limit });
  res.json({ orders });
}));

router.get('/orders/:code', asyncH(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^BKZ-\d{6}$/.test(code)) throw notFound('Order not found');
  const order = await getUserOrder(req.customer.id, code);
  res.json({ order });
}));

router.post('/orders/:code/reorder', asyncH(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^BKZ-\d{6}$/.test(code)) throw notFound('Order not found');
  const { order, items } = await getOrderForReorder(req.customer.id, code);
  const settings = await getSettings();

  const rest = (await db.query('SELECT id, name, is_active FROM restaurants WHERE id = $1', [order.restaurant_id])).rows[0];
  if (!rest || !rest.is_active) {
    throw conflict(`${order.restaurant_name} is no longer available on ${settings.business.name}.`, 'RESTAURANT_UNAVAILABLE');
  }

  const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
  const prows = productIds.length ? (await db.query(
    `SELECT p.*, COALESCE(a.in_stock, TRUE) AS in_stock, a.available_from, a.available_to, a.unavailable_until,
            c.is_active AS cat_active
       FROM products p
       JOIN restaurant_categories c ON c.id = p.category_id
       LEFT JOIN product_availability a ON a.product_id = p.id
      WHERE p.id = ANY($1)`,
    [productIds],
  )).rows : [];
  const pMap = new Map(prows.map((p) => [p.id, p]));
  const vRows = productIds.length ? (await db.query('SELECT * FROM product_variants WHERE product_id = ANY($1) AND is_active', [productIds])).rows : [];
  const vById = new Map(vRows.map((v) => [v.id, v]));
  const aRows = productIds.length ? (await db.query('SELECT * FROM product_addons WHERE product_id = ANY($1) AND is_active', [productIds])).rows : [];
  const aById = new Map(aRows.map((a) => [a.id, a]));

  const ready = [];
  const unavailable = [];
  for (const it of items) {
    const p = it.product_id ? pMap.get(it.product_id) : null;
    if (!p || !p.is_active || !p.cat_active || !isAvailableNow(p)) {
      unavailable.push({ name: it.product_name, reason: !p ? 'Discontinued' : 'Currently unavailable' });
      continue;
    }
    let v = it.variant_id ? vById.get(it.variant_id) : null;
    if (!v || v.product_id !== p.id) {
      const pVars = vRows.filter((x) => x.product_id === p.id);
      v = pVars.find((x) => x.label === it.variant_label) || pVars.find((x) => x.is_default) || pVars[0] || null;
    }
    if (!v) {
      unavailable.push({ name: it.product_name, reason: 'Portion no longer available' });
      continue;
    }
    const spice = p.spice_options.length
      ? (p.spice_options.includes(it.spice) ? it.spice : (p.spice_options.includes('Medium') ? 'Medium' : p.spice_options[0]))
      : '';
    const addonIds = (it.addons || [])
      .map((a) => a && a.id)
      .filter((aid) => {
        const cur = aById.get(aid);
        return cur && cur.product_id === p.id;
      });
    ready.push({
      product_id: p.id,
      variant_id: v.id,
      qty: Math.min(25, Math.max(1, it.qty)),
      spice,
      addon_ids: addonIds,
      name: p.name,
    });
  }

  if (!ready.length) {
    throw conflict('None of the dishes from this order are currently available.', 'REORDER_UNAVAILABLE', { unavailable_items: unavailable });
  }

  res.json({
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    zone_id: order.zone_id,
    items: ready,
    unavailable_items: unavailable,
  });
}));

router.post('/orders/:code/cancel', asyncH(async (req, res) => {
  const s = await require('../lib/settings').getSettings();
  if (s.site_controls && s.site_controls.allow_customer_cancel === false) {
    throw conflict('Online order cancellation is currently disabled. Please contact support.', 'CANCEL_DISABLED');
  }
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^BKZ-\d{6}$/.test(code)) throw notFound('Order not found');
  const b = parse(z.object({ reason: text(3, 300) }), req.body);
  const out = await cancelByCustomer({ orderCode: code, userId: req.customer.id, reason: b.reason });
  res.json(out);
}));

router.post('/orders/:code/review', asyncH(async (req, res) => {
  const b = parse(z.object({
    rating: z.coerce.number().int().min(1).max(5),
    comment: optText(500, true).transform((s) => s || ''),
    feedback_text: optText(600, true).transform((s) => s || ''),
  }), req.body);
  const out = await submitDeliveredOrderReview({
    orderCode: req.params.code,
    userId: req.customer.id,
    rating: b.rating,
    comment: b.comment,
    feedbackText: b.feedback_text,
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json(out);
}));

router.get('/notifications', asyncH(async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, hot_deal_id, order_id, type, title, message, payload, created_at
       FROM flash_feast_notifications
      WHERE audience = 'customer'
        AND (user_id IS NULL OR user_id = $1 OR ($2::text IS NOT NULL AND customer_phone = $2))
      ORDER BY created_at DESC
      LIMIT 25`,
    [req.customer.id, req.customer.phone || null],
  );
  res.json({ notifications: rows });
}));

module.exports = router;
