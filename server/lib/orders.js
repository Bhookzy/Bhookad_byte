'use strict';
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { HttpError, badRequest, notFound, conflict, forbidden, generateOrderCode, randomToken } = require('./util');
const { quote, publicQuote } = require('./pricing');
const { getSettings } = require('./settings');
const { buildOrderWhatsApp, customerChatLink, PAYMENT_LABEL } = require('./whatsapp');
const { buildUpiPayload } = require('./upi');

const STATUSES = ['new', 'pending_confirmation', 'confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery', 'delivered', 'cancelled'];
const FLOW = STATUSES.slice(0, 7);
const STATUS_LABEL = {
  new: 'New Order', pending_confirmation: 'Pending Confirmation', confirmed: 'Confirmed', preparing: 'Preparing',
  ready_for_pickup: 'Ready for Pickup', out_for_delivery: 'Out for Delivery', delivered: 'Delivered', cancelled: 'Cancelled',
};
// What the customer sees (new / pending collapse into one message — nothing is "confirmed" until the owner says so)
const CUSTOMER_LABEL = {
  new: 'Awaiting Owner Confirmation', pending_confirmation: 'Awaiting Owner Confirmation', confirmed: 'Confirmed',
  preparing: 'Preparing', ready_for_pickup: 'Ready', out_for_delivery: 'Out for Delivery', delivered: 'Delivered', cancelled: 'Cancelled',
};
const DUPLICATE_WINDOW_MIN = 3;
const MAX_ORDERS_PER_PHONE_PER_HOUR = 6;

function canTransition(from, to, role) {
  if (from === to) return false;
  if (to === 'cancelled') return from !== 'delivered' && from !== 'cancelled';
  if (from === 'cancelled') return role === 'owner' && to === 'pending_confirmation';
  if (from === 'delivered') return false;
  return FLOW.indexOf(to) > FLOW.indexOf(from);
}

// ---------------------------------------------------------------------------------------------------------
// Customer: create
// ---------------------------------------------------------------------------------------------------------
async function loadOrderParts(client, orderId) {
  const order = (await client.query(
    `SELECT o.*, p.status AS payment_status, p.amount_received, p.paid_at, p.reference AS payment_reference,
            p.screenshot_url AS payment_screenshot_url, p.rejection_reason AS payment_rejection_reason, p.verified_at AS payment_verified_at,
            dp.full_name AS partner_name, dp.partner_code AS partner_code, dp.phone AS partner_phone,
            dp.vehicle_type AS partner_vehicle_type, dp.current_lat AS partner_current_lat, dp.current_lng AS partner_current_lng, dp.location_updated_at AS partner_location_at,
            r.phone AS restaurant_phone, r.address AS restaurant_address, r.area AS restaurant_area,
            r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.maps_url AS restaurant_maps_url,
            rv.rating AS review_rating, rv.comment AS review_comment, rv.feedback_text AS review_feedback_text,
            rv.partner_reply AS review_partner_reply, rv.created_at AS review_created_at
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN reviews rv ON rv.order_id = o.id
      WHERE o.id = $1`, [orderId])).rows[0];
  const items = (await client.query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [orderId])).rows;
  const history = (await client.query('SELECT * FROM order_status_history WHERE order_id = $1 ORDER BY created_at, id', [orderId])).rows;
  return { order, items, history };
}

async function createOrder(input, { userId = null } = {}) {
  const settings = await getSettings();
  try {
    return await db.tx(async (client) => {
      // 1. Same idempotency key => same order (network retry / double tap)
      const replay = await client.query('SELECT id, user_id FROM orders WHERE idempotency_key = $1', [input.idempotency_key]);
      if (replay.rows[0]) {
        if (replay.rows[0].user_id && userId && replay.rows[0].user_id !== userId) {
          throw conflict('Order reference conflict. Please try again.', 'IDEMPOTENCY_CONFLICT');
        }
        return { ...(await presentCreated(client, replay.rows[0].id, settings)), replay: true };
      }

      // 2. Authoritative pricing (serialize concurrent coupon redemptions per coupon code inside tx)
      if (input.coupon_code && String(input.coupon_code).trim()) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('cpn:' || upper($1)))`, [String(input.coupon_code).trim()]);
      }
      const q = await quote(client, {
        restaurant_id: input.restaurant_id, items: input.items, coupon_code: input.coupon_code,
        zone_id: input.zone_id, phone: input.customer.phone, userId, payment_method: input.payment_method,
      });
      if (q.coupon_error) throw badRequest(q.coupon_error, 'COUPON_INVALID', { quote: publicQuote(q) });
      if (!q.can_order) throw conflict(q.blockers[0].message, q.blockers[0].code, { quote: publicQuote(q) });
      if (input.expected_total !== undefined && input.expected_total !== null && input.expected_total !== q.total) {
        throw conflict('Some prices or charges changed. Please review your updated bill.', 'PRICE_CHANGED', { quote: publicQuote(q) });
      }

      const area = q.zone && !q.zone.is_custom_area ? q.zone.name : (input.address.area || '');
      if (area.length < 2) throw badRequest('Please enter your area / locality.', 'VALIDATION', { 'address.area': 'Required' });

      // 3. Abuse / accidental double-submit guards
      const dupe = await client.query(
        `SELECT id FROM orders WHERE customer_phone = $1 AND items_hash = $2 AND restaurant_id = $3 AND status <> 'cancelled'
            AND created_at > now() - ($4 || ' minutes')::interval ORDER BY created_at DESC LIMIT 1`,
        [input.customer.phone, q.items_hash, q.restaurant.id, String(DUPLICATE_WINDOW_MIN)]);
      if (dupe.rows[0]) return { ...(await presentCreated(client, dupe.rows[0].id, settings)), duplicate: true };
      const recent = (await client.query(
        `SELECT count(*)::int AS n FROM orders WHERE customer_phone = $1 AND created_at > now() - interval '1 hour'`, [input.customer.phone])).rows[0].n;
      if (recent >= MAX_ORDERS_PER_PHONE_PER_HOUR) throw new HttpError(429, 'Too many orders from this number. Please wait a while or call us.', 'TOO_MANY_ORDERS');

      // 4. Customer + order + lines + payment + history
      const cust = (await client.query(
        `INSERT INTO customers(user_id, phone, name, last_order_at) VALUES ($1,$2,$3,now())
         ON CONFLICT (phone) DO UPDATE
           SET user_id = COALESCE(customers.user_id, EXCLUDED.user_id),
               name = EXCLUDED.name,
               last_order_at = now()
         RETURNING id`,
        [userId, input.customer.phone, input.customer.name])).rows[0];

      const token = randomToken(24);
      let orderId = null; let code = null;
      for (let attempt = 0; attempt < 10 && !orderId; attempt++) {
        code = generateOrderCode();
        const ins = await client.query(
          `INSERT INTO orders (order_code, restaurant_id, restaurant_name, customer_id, user_id, customer_name, customer_phone, address_tag,
              address_house, address_area, address_landmark, delivery_instructions, zone_id, status,
              mrp_total, subtotal, item_discount, coupon_code, coupon_discount, delivery_fee, total, est_ingredient_cost,
              payment_method, idempotency_key, items_hash, tracking_token, customer_lat, customer_lng)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'new',$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
           ON CONFLICT (order_code) DO NOTHING RETURNING id`,
          [code, q.restaurant.id, q.restaurant.name, cust.id, userId, input.customer.name, input.customer.phone, input.address.tag,
            input.address.house, area, input.address.landmark || null, input.address.instructions || null, q.zone?.id || null,
            q.mrp_total, q.subtotal, q.item_discount, q.coupon?.code || null, q.coupon_discount, q.delivery_fee, q.total, q.est_ingredient_cost,
            input.payment_method, input.idempotency_key, q.items_hash, token, input.customer_lat ?? null, input.customer_lng ?? null]);
        if (ins.rows[0]) orderId = ins.rows[0].id;
      }
      if (!orderId) throw new HttpError(503, 'Could not allocate an order number. Please try again.', 'ORDER_CODE_BUSY');

      for (const l of q.lines) {
        await client.query(
          `INSERT INTO order_items (order_id, restaurant_id, product_id, variant_id, product_name, variant_label, spice, addons,
              qty, unit_price, unit_mrp, unit_cost, line_total)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)`,
          [orderId, q.restaurant.id, l.product_id, l.variant_id, l.product_name, l.variant_label, l.spice, JSON.stringify(l.addons),
            l.qty, l.unit_price, l.unit_mrp, l.unit_cost, l.line_total]);
      }
      await client.query(
        `INSERT INTO payments (order_id, method, provider, status, amount_due) VALUES ($1,$2,'manual','pending',$3)`,
        [orderId, input.payment_method, q.total]);
      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, note) VALUES ($1, NULL, 'new', 'Order placed on website')`, [orderId]);

      if (userId && input.save_address) {
        await saveOrderAddressIfNew(client, userId, input, q);
      }

      return { ...(await presentCreated(client, orderId, settings)), replay: false, duplicate: false };
    });
  } catch (err) {
    // two identical requests racing each other: the loser hits the unique index — return the winner's order
    if (err.code === '23505' && /idempotency_key/.test(err.constraint || err.message || '')) {
      const r = await db.query('SELECT id, user_id FROM orders WHERE idempotency_key = $1', [input.idempotency_key]);
      if (r.rows[0]) {
        if (r.rows[0].user_id && userId && r.rows[0].user_id !== userId) {
          throw conflict('Order reference conflict. Please try again.', 'IDEMPOTENCY_CONFLICT');
        }
        return { ...(await presentCreated(db, r.rows[0].id, settings)), replay: true };
      }
    }
    throw err;
  }
}

async function saveOrderAddressIfNew(client, userId, input, q) {
  const count = (await client.query('SELECT count(*)::int AS n FROM customer_addresses WHERE user_id = $1', [userId])).rows[0].n;
  if (count >= 15) return;
  const label = ['Home', 'Hostel / PG', 'Office', 'Other'].includes(input.address.tag) ? input.address.tag : 'Home';
  const zoneId = q.zone ? q.zone.id : null;
  const customArea = q.zone && q.zone.is_custom_area ? (input.address.area || '').trim() : null;
  const exists = (await client.query(
    `SELECT id FROM customer_addresses
      WHERE user_id = $1 AND lower(house) = lower($2) AND phone = $3
        AND COALESCE(zone_id, 0) = COALESCE($4::bigint, 0)
        AND lower(COALESCE(custom_area, '')) = lower(COALESCE($5, ''))
      LIMIT 1`,
    [userId, input.address.house, input.customer.phone, zoneId, customArea],
  )).rows[0];
  if (exists) return;
  const makeDefault = count === 0;
  await client.query(
    `INSERT INTO customer_addresses (user_id, label, recipient_name, phone, house, zone_id, custom_area, landmark, instructions, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [userId, label, input.customer.name, input.customer.phone, input.address.house, zoneId, customArea, input.address.landmark || null, input.address.instructions || null, makeDefault],
  );
}

async function presentCreated(client, orderId, settings) {
  const { order, items, history } = await loadOrderParts(client, orderId);
  const wa = buildOrderWhatsApp(settings.whatsapp.order_number, order, items);
  const upi = order.payment_method === 'upi_whatsapp'
    ? await buildUpiPayload(settings.payment, { amount: order.total, orderCode: order.order_code })
    : null;
  return { order: customerView(order, items, history, wa.url), tracking_token: order.tracking_token, whatsapp_url: wa.url, whatsapp_text: wa.text, upi };
}

// ---------------------------------------------------------------------------------------------------------
// Customer: view / track (no cost, no internal notes, no tokens)
// ---------------------------------------------------------------------------------------------------------
function customerView(order, items, history, whatsappUrl) {
  const awaiting = order.status === 'new' || order.status === 'pending_confirmation';
  const timeline = [];
  const seen = new Set();
  for (const h of history) {
    const label = CUSTOMER_LABEL[h.to_status];
    const key = label;
    if (seen.has(key) && h.to_status !== 'cancelled') continue;
    seen.add(key);
    timeline.push({ status: h.to_status, label: h.to_status === 'new' ? 'Order placed' : label, at: h.created_at });
  }
  return {
    order_id: order.order_code,
    restaurant_id: order.restaurant_id,
    restaurant: order.restaurant_name,
    zone_id: order.zone_id,
    status: order.status,
    delivery_stage: order.delivery_stage || order.status,
    status_label: CUSTOMER_LABEL[order.status],
    awaiting_confirmation: awaiting,
    is_active: !['delivered', 'cancelled'].includes(order.status),
    is_hot_deal: !!order.is_hot_deal_order,
    created_at: order.created_at,
    items: items.map((i) => ({
      product_id: i.product_id, variant_id: i.variant_id,
      name: i.product_name, variant: i.variant_label, spice: i.spice,
      addons: (i.addons || []).map((a) => a.name), qty: i.qty, unit_price: i.unit_price, line_total: i.line_total,
    })),
    bill: {
      subtotal: order.subtotal, item_discount: order.item_discount, coupon_code: order.coupon_code, coupon_discount: order.coupon_discount,
      delivery_fee: order.delivery_fee, total: order.total,
    },
    payment: {
      method: order.payment_method,
      method_label: PAYMENT_LABEL[order.payment_method],
      status: order.payment_status,
      reference: order.payment_reference || null,
      screenshot_url: order.payment_screenshot_url || null,
      rejection_reason: order.payment_rejection_reason || null,
    },
    customer: { name: order.customer_name, phone: order.customer_phone },
    address: { tag: order.address_tag, house: order.address_house, area: order.address_area, landmark: order.address_landmark, instructions: order.delivery_instructions },
    cancel_reason: order.status === 'cancelled' ? order.cancel_reason : null,
    timeline,
    tracking_map: {
      restaurant: {
        name: order.restaurant_name,
        address: order.restaurant_address || null,
        area: order.restaurant_area || null,
        lat: order.restaurant_lat ?? null,
        lng: order.restaurant_lng ?? null,
        maps_url: order.restaurant_maps_url || null,
      },
      customer: {
        house: order.address_house || null,
        area: order.address_area || null,
        lat: order.customer_lat ?? null,
        lng: order.customer_lng ?? null,
      },
      rider: order.delivery_partner_id ? {
        first_name: String(order.partner_name || 'Delivery Partner').trim().split(/\s+/)[0],
        vehicle_type: order.partner_vehicle_type || null,
        stage: order.delivery_stage || order.status,
        accepted_at: order.partner_accepted_at || null,
        reached_pickup_at: order.partner_reached_pickup_at || null,
        picked_up_at: order.partner_picked_up_at || null,
        out_for_delivery_at: order.out_for_delivery_at || null,
        lat: order.rider_lat ?? order.partner_current_lat ?? null,
        lng: order.rider_lng ?? order.partner_current_lng ?? null,
        updated_at: order.rider_location_at ?? order.partner_location_at ?? null,
      } : null,
    },
    whatsapp_url: whatsappUrl,
    review: order.review_rating ? {
      rating: order.review_rating,
      comment: order.review_comment || '',
      feedback_text: order.review_feedback_text || null,
      partner_reply: order.review_partner_reply || null,
      created_at: order.review_created_at,
    } : null,
  };
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Track by order code + ownership (or token/phone). Always the same 404 on mismatch or unauthorized user. */
async function trackOrder({ order_id, phone, token, userId = null }) {
  const settings = await getSettings();
  const row = (await db.query('SELECT id, user_id, customer_phone, tracking_token FROM orders WHERE order_code = $1', [String(order_id).toUpperCase()])).rows[0];
  let ok = false;
  if (row) {
    if (userId) {
      const owns = row.user_id === userId;
      const phoneMatches = !phone || safeEq(phone, row.customer_phone);
      const tokenMatches = !token || safeEq(token, row.tracking_token);
      ok = owns && phoneMatches && tokenMatches;
    } else {
      ok = (token && safeEq(token, row.tracking_token)) || (phone && safeEq(phone, row.customer_phone));
    }
  }
  if (!ok) throw notFound('We could not find an order with those details.');
  const { order, items, history } = await loadOrderParts(db, row.id);
  const wa = buildOrderWhatsApp(settings.whatsapp.order_number, order, items);
  return customerView(order, items, history, wa.url);
}

async function lookupDeviceOrders(list, { userId = null } = {}) {
  const out = [];
  for (const { order_id, token } of list.slice(0, 20)) {
    try { out.push(await trackOrder({ order_id, token, userId })); } catch (_) { /* order removed or not owned: skip */ }
  }
  return out;
}

async function listUserOrders(userId, { filter = 'all', limit = 40 } = {}) {
  const settings = await getSettings();
  let extra = '';
  if (filter === 'active') extra = ` AND o.status NOT IN ('delivered', 'cancelled')`;
  else if (filter === 'past') extra = ` AND o.status IN ('delivered', 'cancelled')`;
  const orders = (await db.query(
    `SELECT o.*, p.status AS payment_status, p.amount_received, p.paid_at, p.reference AS payment_reference,
            p.screenshot_url AS payment_screenshot_url, p.rejection_reason AS payment_rejection_reason, p.verified_at AS payment_verified_at,
            dp.full_name AS partner_name, dp.vehicle_type AS partner_vehicle_type, dp.current_lat AS partner_current_lat, dp.current_lng AS partner_current_lng, dp.location_updated_at AS partner_location_at,
            r.address AS restaurant_address, r.area AS restaurant_area, r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.maps_url AS restaurant_maps_url,
            rv.rating AS review_rating, rv.comment AS review_comment, rv.feedback_text AS review_feedback_text,
            rv.partner_reply AS review_partner_reply, rv.created_at AS review_created_at
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN reviews rv ON rv.order_id = o.id
      WHERE o.user_id = $1${extra}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $2`,
    [userId, limit],
  )).rows;
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const itemsByOrder = new Map();
  const histByOrder = new Map();
  for (const it of (await db.query('SELECT * FROM order_items WHERE order_id = ANY($1) ORDER BY id', [ids])).rows) {
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
    itemsByOrder.get(it.order_id).push(it);
  }
  for (const h of (await db.query('SELECT * FROM order_status_history WHERE order_id = ANY($1) ORDER BY created_at, id', [ids])).rows) {
    if (!histByOrder.has(h.order_id)) histByOrder.set(h.order_id, []);
    histByOrder.get(h.order_id).push(h);
  }
  return orders.map((o) => {
    const items = itemsByOrder.get(o.id) || [];
    const history = histByOrder.get(o.id) || [];
    const wa = buildOrderWhatsApp(settings.whatsapp.order_number, o, items);
    return customerView(o, items, history, wa.url);
  });
}

async function getUserOrder(userId, orderCode) {
  const settings = await getSettings();
  const row = (await db.query('SELECT id FROM orders WHERE order_code = $1 AND user_id = $2', [String(orderCode).toUpperCase(), userId])).rows[0];
  if (!row) throw notFound('Order not found.');
  const { order, items, history } = await loadOrderParts(db, row.id);
  const wa = buildOrderWhatsApp(settings.whatsapp.order_number, order, items);
  return customerView(order, items, history, wa.url);
}

async function getOrderForReorder(userId, orderCode) {
  const row = (await db.query('SELECT * FROM orders WHERE order_code = $1 AND user_id = $2', [String(orderCode).toUpperCase(), userId])).rows[0];
  if (!row) throw notFound('Order not found.');
  const items = (await db.query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [row.id])).rows;
  return { order: row, items };
}

// ---------------------------------------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------------------------------------
/** Appends a restaurant scope condition for managers. `scope` = { all: true } | { all: false, restaurantIds: [...] } */
function scopeSql(scope, col, params) {
  if (scope.all) return '';
  params.push(scope.restaurantIds.length ? scope.restaurantIds : [0]);
  return ` AND ${col} = ANY($${params.length})`;
}

function dateRangeSql(from, to, col, params) {
  let sql = '';
  if (from) { params.push(from); sql += ` AND ${col} >= ($${params.length}::date)::timestamp AT TIME ZONE '${config.timezone}'`; }
  if (to) { params.push(to); sql += ` AND ${col} < (($${params.length}::date) + 1)::timestamp AT TIME ZONE '${config.timezone}'`; }
  return sql;
}

function orderFilter(f, scope) {
  const params = [];
  let where = 'TRUE';
  where += scopeSql(scope, 'o.restaurant_id', params);
  if (f.restaurant_id) { params.push(f.restaurant_id); where += ` AND o.restaurant_id = $${params.length}`; }
  if (f.status) {
    if (f.status === 'active') where += ` AND o.status NOT IN ('delivered','cancelled')`;
    else { params.push(f.status); where += ` AND o.status = $${params.length}`; }
  }
  if (f.payment_status) { params.push(f.payment_status); where += ` AND p.status = $${params.length}`; }
  if (f.payment_method) { params.push(f.payment_method); where += ` AND p.method = $${params.length}`; }
  where += dateRangeSql(f.from, f.to, 'o.created_at', params);
  if (f.q) {
    const term = String(f.q).trim();
    params.push(`%${term.replace(/[%_\\]/g, '\\$&')}%`);
    const n = params.length;
    where += ` AND (o.order_code ILIKE $${n} OR o.customer_phone LIKE $${n} OR o.customer_name ILIKE $${n})`;
  }
  return { where, params };
}

async function listOrders(f, scope) {
  const { where, params } = orderFilter(f, scope);
  const total = (await db.query(`SELECT count(*)::int AS n FROM orders o JOIN payments p ON p.order_id = o.id WHERE ${where}`, params)).rows[0].n;
  const pageSize = Math.min(100, Math.max(1, f.page_size || 25));
  const page = Math.max(1, f.page || 1);
  params.push(pageSize, (page - 1) * pageSize);
  const rows = (await db.query(
    `SELECT o.id, o.order_code, o.created_at, o.customer_name, o.customer_phone, o.address_house, o.address_area, o.status, o.total,
            o.subtotal, o.coupon_discount, o.delivery_fee, o.restaurant_id, o.restaurant_name, o.payment_method,
            p.status AS payment_status, p.amount_received,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id) FROM order_items oi WHERE oi.order_id = o.id) AS items_summary,
            (SELECT COALESCE(sum(oi.qty),0)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o JOIN payments p ON p.order_id = o.id
      WHERE ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
  return { rows, total, page, page_size: pageSize };
}

async function getOrderAdmin(id, scope, { settings } = {}) {
  const st = settings || await getSettings();
  const { order, items, history } = await loadOrderParts(db, id);
  if (!order) throw notFound('Order not found');
  if (!scope.all && !scope.restaurantIds.includes(order.restaurant_id)) throw notFound('Order not found');
  const names = (await db.query(
    `SELECT h.id, u.full_name FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by WHERE h.order_id = $1`, [id])).rows;
  const nm = new Map(names.map((n) => [n.id, n.full_name]));
  const profit = order.subtotal - order.coupon_discount - order.est_ingredient_cost;
  return {
    ...order,
    tracking_token: undefined, idempotency_key: undefined, items_hash: undefined,
    items,
    history: history.map((h) => ({ ...h, by: nm.get(h.id) || null })),
    status_label: STATUS_LABEL[order.status],
    allowed_next: STATUSES.filter((s) => canTransitionForView(order.status, s)),
    estimated_margin: profit,   // food revenue after coupons minus ingredient cost — NOT net profit
    links: {
      customer_whatsapp: customerChatLink(order, order.status),
      payment_request: customerChatLink(order, 'payment', { upi_id: st.payment.upi_id }),
    },
  };
}
const canTransitionForView = (from, to) => canTransition(from, to, 'owner');

async function changeStatus(id, { to, note, cancel_reason, collect_cod }, user, scope) {
  return db.tx(async (client) => {
    const cur = (await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur || (!scope.all && !scope.restaurantIds.includes(cur.restaurant_id))) throw notFound('Order not found');
    if (!canTransition(cur.status, to, user.role)) {
      throw conflict(`Cannot move an order from "${STATUS_LABEL[cur.status]}" to "${STATUS_LABEL[to]}".`, 'BAD_TRANSITION');
    }
    if (['upi_whatsapp', 'razorpay'].includes(cur.payment_method) && !['cancelled', 'pending_confirmation'].includes(to)) {
      const pay = (await client.query('SELECT status FROM payments WHERE order_id = $1', [id])).rows[0];
      if (!pay || !['verified', 'paid'].includes(pay.status)) {
        throw conflict('Verify the customer\'s online payment before confirming or advancing this order.', 'PAYMENT_UNVERIFIED');
      }
    }
    if (to === 'cancelled' && !(cancel_reason && cancel_reason.trim())) throw badRequest('Please give a reason for cancelling (the customer will see it).', 'REASON_REQUIRED');
    const sets = ['status = $2'];
    const params = [id, to];
    if (to === 'confirmed') sets.push('confirmed_at = COALESCE(confirmed_at, now())');
    if (to === 'out_for_delivery') {
      sets.push("delivery_stage = 'out_for_delivery'", 'out_for_delivery_at = COALESCE(out_for_delivery_at, now())');
    }
    if (to === 'delivered') {
      sets.push('delivered_at = now()', "delivery_stage = 'delivered'");
      const st = await getSettings();
      const { calculateDeliverySplit, creditOrderDelivery } = require('./partnerLedger');
      if (cur.delivery_partner_id) {
        const rate = cur.partner_commission_rate != null ? Number(cur.partner_commission_rate) : Number(st.partner_program?.commission_pct ?? 75);
        const incentive = Number(st.partner_program?.free_delivery_incentive ?? 0);
        const split = calculateDeliverySplit(cur.delivery_fee || 0, rate, incentive);
        params.push(split.partner_share_pct, split.partner_earning);
        sets.push(`partner_commission_rate = $${params.length - 1}`, `partner_earning = $${params.length}`);
        await creditOrderDelivery(client, { ...cur, partner_commission_rate: split.partner_share_pct }, st, user && user.id ? user.id : null);
      }
      const restSharePct = cur.restaurant_commission_rate != null ? Number(cur.restaurant_commission_rate) : Number(st.restaurant_program?.partner_share_pct ?? 85);
      const netFood = Math.max(0, (cur.subtotal || 0) - (cur.coupon_discount || 0));
      const restEarning = Math.round((netFood * restSharePct) / 100);
      params.push(restSharePct, restEarning);
      sets.push(`restaurant_commission_rate = $${params.length - 1}`, `restaurant_net_earning = $${params.length}`);
    }
    if (to === 'cancelled') {
      params.push(cancel_reason.trim());
      sets.push('cancelled_at = now()', `cancel_reason = $${params.length}`, "delivery_stage = 'cancelled'", 'partner_earning = 0', 'restaurant_net_earning = 0');
      const { reverseOrderDelivery } = require('./partnerLedger');
      await reverseOrderDelivery(client, cur.id, `Cancelled: ${cancel_reason.trim()}`, user && user.id ? user.id : null);
    }
    if (cur.status === 'cancelled') sets.push('cancelled_at = NULL', 'cancel_reason = NULL');
    await client.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = $1`, params);
    await client.query(
      'INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$3,$4,$5)',
      [id, cur.status, to, user && user.id ? user.id : null, (to === 'cancelled' ? cancel_reason : note) || null]);
    if (to === 'cancelled') {
      const { recordCancelledOrder } = require('./flashFeast');
      await recordCancelledOrder(client, cur, {
        fromStatus: cur.status,
        cancelledBy: user && user.isPartner ? 'restaurant' : 'admin',
        reason: cancel_reason.trim(),
      });
    }
    // Cash is only recorded when the owner explicitly says it was collected — never automatically.
    if (to === 'delivered' && collect_cod) {
      const pay = (await client.query('SELECT * FROM payments WHERE order_id = $1 FOR UPDATE', [id])).rows[0];
      if (pay.method === 'cod' && pay.status !== 'paid') {
        await client.query(
          `UPDATE payments SET status='paid', amount_received = amount_due, paid_at = now(), recorded_by = $2, reference = COALESCE(reference,'Cash collected on delivery') WHERE order_id = $1`,
          [id, user && user.id ? user.id : null]);
      }
    }
    return { id, from: cur.status, to };
  });
}

async function updatePayment(id, { status, reference, notes }, user, scope) {
  return db.tx(async (client) => {
    const o = (await client.query('SELECT id, restaurant_id, total, status FROM orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!o || (!scope.all && !scope.restaurantIds.includes(o.restaurant_id))) throw notFound('Order not found');
    if (['paid', 'verified'].includes(status) && o.status === 'cancelled') throw conflict('This order is cancelled. Mark the payment as refunded or leave it pending.', 'ORDER_CANCELLED');
    const isPaid = ['paid', 'verified'].includes(status);
    const received = isPaid ? o.total : ['pending', 'verification_pending', 'failed', 'rejected'].includes(status) ? 0 : undefined;
    await client.query(
      `UPDATE payments SET status = $2, amount_received = COALESCE($3, amount_received),
              paid_at = CASE WHEN $2 IN ('paid','verified') THEN COALESCE(paid_at, now()) WHEN $2 IN ('pending','verification_pending','failed','rejected') THEN NULL ELSE paid_at END,
              verified_by = CASE WHEN $2 IN ('paid','verified','rejected') THEN $6 ELSE verified_by END,
              verified_at = CASE WHEN $2 IN ('paid','verified','rejected') THEN now() ELSE verified_at END,
              reference = COALESCE($4, reference), notes = COALESCE($5, notes), recorded_by = $6
        WHERE order_id = $1`, [id, status, received ?? null, reference || null, notes || null, user.id]);
    return { id, status };
  });
}

async function addNote(id, note, user, scope) {
  const o = (await db.query('SELECT id, restaurant_id, internal_notes FROM orders WHERE id = $1', [id])).rows[0];
  if (!o || (!scope.all && !scope.restaurantIds.includes(o.restaurant_id))) throw notFound('Order not found');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const line = `[${stamp} UTC • ${user.full_name}] ${note}`;
  await db.query(`UPDATE orders SET internal_notes = CASE WHEN internal_notes IS NULL OR internal_notes = '' THEN $2 ELSE internal_notes || E'\\n' || $2 END WHERE id = $1`, [id, line]);
  return { id };
}

async function cancelByCustomer({ orderCode, userId = null, phone = null, trackingToken = null, reason }) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) throw badRequest('Please tell us why you want to cancel (at least 3 characters).', 'REASON_REQUIRED');
  return db.tx(async (client) => {
    const cur = (await client.query('SELECT * FROM orders WHERE order_code = $1 FOR UPDATE', [String(orderCode || '').trim().toUpperCase()])).rows[0];
    if (!cur) throw notFound('Order not found');

    const tokenMatch = trackingToken && cur.tracking_token && String(trackingToken) === String(cur.tracking_token);
    const phoneMatch = phone && cur.customer_phone === String(phone);
    const userMatch = userId && cur.user_id && Number(cur.user_id) === Number(userId);
    if (!userMatch && !tokenMatch && !phoneMatch) {
      throw notFound('Order not found');
    }
    if (cur.status === 'delivered') throw conflict('Delivered orders cannot be cancelled.', 'ALREADY_DELIVERED');
    if (cur.status === 'cancelled') throw conflict('This order is already cancelled.', 'ALREADY_CANCELLED');

    await client.query(
      `UPDATE orders
          SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2,
              delivery_stage = 'cancelled', partner_earning = 0, restaurant_net_earning = 0
        WHERE id = $1`,
      [cur.id, cleanReason.slice(0, 300)],
    );
    await client.query(
      `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,'cancelled',$3,$4)`,
      [cur.id, cur.status, userId || null, `Customer cancelled: ${cleanReason.slice(0, 260)}`],
    );
    const { recordCancelledOrder } = require('./flashFeast');
    const cancelledRecord = await recordCancelledOrder(client, cur, {
      fromStatus: cur.status,
      cancelledBy: 'customer',
      reason: cleanReason.slice(0, 300),
    });

    const settings = await getSettings();
    const { order, items, history } = await loadOrderParts(client, cur.id);
    const { buildOrderWhatsApp } = require('./whatsapp');
    const wa = buildOrderWhatsApp(settings.whatsapp.order_number, order, items);
    return {
      order: customerView(order, items, history, wa.url),
      is_eligible_hot_deal: !!cancelledRecord.is_eligible_hot_deal,
    };
  });
}

module.exports = {
  STATUSES, STATUS_LABEL, CUSTOMER_LABEL, canTransition, createOrder, presentCreated, trackOrder, lookupDeviceOrders,
  listUserOrders, getUserOrder, getOrderForReorder, cancelByCustomer,
  listOrders, orderFilter, getOrderAdmin, changeStatus, updatePayment, addNote, scopeSql, dateRangeSql,
};
