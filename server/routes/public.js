'use strict';
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, HttpError, badRequest, notFound, conflict } = require('../lib/util');
const { text, optText, id, phone, imageUrl } = require('../lib/schemas');
const { getSettings, publicSettings } = require('../lib/settings');
const { loadPublicMenu } = require('../lib/catalog');
const { quote, publicQuote } = require('../lib/pricing');
const { createOrder, trackOrder, lookupDeviceOrders, cancelByCustomer } = require('../lib/orders');
const { submitDeliveredOrderReview } = require('../lib/reviews');
const { listPublicHotDeals, quoteHotDeal, placeHotDealOrder } = require('../lib/flashFeast');
const { buildUpiPayload } = require('../lib/upi');
const { saveImage } = require('../lib/media');
const { originCheck } = require('../middleware/auth');
const { attachCustomer } = require('../middleware/customerAuth');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();

const optEmptyText = (max, multiline = false) => optText(max, multiline).transform((s) => s || '');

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
const quoteSchema = z.object({ ...basketSchema, phone: phone.optional(), payment_method: z.enum(['cod', 'upi_whatsapp', 'razorpay']).optional() });
const orderSchema = z.object({
  ...basketSchema,
  payment_method: z.enum(['cod', 'upi_whatsapp', 'razorpay']),
  customer: z.object({ name: text(2, 80), phone }),
  address: z.object({
    tag: z.enum(['Home', 'Hostel / PG', 'Office', 'Other']).default('Home'),
    house: text(2, 200), area: optEmptyText(200), landmark: optEmptyText(120), instructions: optEmptyText(300, true),
  }),
  save_address: z.boolean().optional().default(false),
  customer_lat: z.coerce.number().min(-90).max(90).optional().nullable(),
  customer_lng: z.coerce.number().min(-180).max(180).optional().nullable(),
  idempotency_key: z.string().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
  expected_total: z.coerce.number().int().min(0).optional().nullable(),
});

// ---- limits ------------------------------------------------------------------------------------------------
const quoteLimit = rateLimit({ windowMs: 60_000, max: 90, name: 'quote' });
const orderLimit = rateLimit({ windowMs: 10 * 60_000, max: 15, name: 'order', message: 'Too many order attempts. Please wait a few minutes.' });
const trackLimit = rateLimit({ windowMs: 10 * 60_000, max: 40, name: 'track' });
const reviewLimit = rateLimit({ windowMs: 60 * 60_000, max: 8, name: 'review' });
const proofLimit = rateLimit({ windowMs: 60 * 60_000, max: 25, name: 'payment_proof' });
const proofUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

const safeEq = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---- health ------------------------------------------------------------------------------------------------
router.get('/health', asyncH(async (req, res) => {
  await db.query('SELECT 1');
  res.json({ ok: true });
}));

// Customer session is optional on storefront routes: visitors can browse, quote, and order without a startup login gate,
// while signed-in customers automatically get user-linked orders, saved addresses, and per-account coupon tracking.
router.use(originCheck);
router.use(attachCustomer);

// ---- menu (cached briefly; admin edits clear the cache so changes are instant) --------------------------------
let menuCache = { at: 0, body: null, etag: null };
function invalidateMenuCache() { menuCache = { at: 0, body: null, etag: null }; }
router.invalidateMenuCache = invalidateMenuCache;

router.get('/menu', asyncH(async (req, res) => {
  const now = Date.now();
  if (!menuCache.body || now - menuCache.at > 60_000) {
    const [menu, settings] = await Promise.all([loadPublicMenu(), getSettings({ fresh: true })]);
    const body = JSON.stringify({ ...menu, settings: publicSettings(settings), server_time: new Date().toISOString() });
    menuCache = { at: now, body, etag: `W/"m${menu.version}-${body.length}-${require('crypto').createHash('sha1').update(body.replace(/"server_time":"[^"]+"/, '')).digest('hex').slice(0, 12)}"` };
  }
  res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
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
  const q = await quote(db, { ...body, userId: req.customer ? req.customer.id : null });
  res.json({ quote: publicQuote(q) });
}));

router.post('/orders', orderLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  const requireLogin = !s.site_controls || s.site_controls.require_login_to_order !== false;
  if (requireLogin && !req.customer) {
    throw new HttpError(401, 'Please sign in or create an account to place your food order.', 'AUTH_REQUIRED');
  }
  const body = parse(orderSchema, req.body);
  const result = await createOrder(body, { userId: req.customer ? req.customer.id : null });
  res.status(result.replay || result.duplicate ? 200 : 201).json({
    order: result.order, tracking_token: result.tracking_token, whatsapp_url: result.whatsapp_url,
    upi: result.upi || null,
    replay: !!result.replay, duplicate: !!result.duplicate,
  });
}));

router.get('/payment/upi', quoteLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  if (!s.payment.upi_whatsapp_enabled) throw conflict('UPI payments are currently disabled.', 'PAYMENT_DISABLED');
  const amount = Math.max(0, Math.min(1_000_000, Number(req.query.amount) || 0));
  const orderCode = String(req.query.order_id || '').trim().slice(0, 20);
  res.set('Cache-Control', 'no-store');
  res.json({ upi: await buildUpiPayload(s.payment, { amount, orderCode }) });
}));

router.post('/payments/razorpay/order', orderLimit, asyncH(async (req, res) => {
  const s = await getSettings({ fresh: true });
  const keyId = s.payment?.razorpay_key_id;
  const keySecret = s.payment?.razorpay_key_secret;
  if (!s.payment?.razorpay_enabled || !keyId || !keySecret) {
    throw conflict('Razorpay is not enabled yet. Please use UPI or Cash on Delivery.', 'PAYMENT_DISABLED');
  }
  const body = parse(z.object({
    order_code: z.string().min(6).max(20),
    phone: phone.optional(),
    token: z.string().max(100).optional(),
  }), req.body);
  const row = (await db.query(
    `SELECT o.id, o.order_code, o.user_id, o.customer_name, o.customer_phone, o.tracking_token, o.total, o.status, o.payment_method, p.status AS payment_status
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.order_code = $1`,
    [body.order_code.trim().toUpperCase()],
  )).rows[0];
  if (!row) throw notFound('Order not found.');
  const userOwns = req.customer && row.user_id === req.customer.id;
  const tokenOk = body.token && safeEq(body.token, row.tracking_token);
  const phoneOk = body.phone && safeEq(body.phone, row.customer_phone);
  if (!userOwns && !tokenOk && !phoneOk) throw notFound('Order not found.');
  if (row.status === 'cancelled') throw conflict('This order is cancelled.');
  if (['verified', 'paid'].includes(row.payment_status)) throw conflict('Order is already paid.');

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: Math.max(100, Number(row.total) * 100),
      currency: 'INR',
      receipt: row.order_code,
      notes: { order_code: row.order_code, customer: row.customer_name },
    }),
  });
  const rzpData = await rzpRes.json().catch(() => ({}));
  if (!rzpRes.ok || !rzpData.id) {
    throw new HttpError(502, (rzpData.error && rzpData.error.description) || 'Could not initiate Razorpay checkout.', 'RAZORPAY_ERROR');
  }
  await db.query(`UPDATE payments SET provider = 'razorpay', provider_ref = $2 WHERE order_id = $1`, [row.id, rzpData.id]);
  res.json({
    key_id: keyId,
    razorpay_order_id: rzpData.id,
    amount: rzpData.amount,
    currency: rzpData.currency || 'INR',
    order_code: row.order_code,
    business_name: s.business.name,
  });
}));

router.post('/payments/razorpay/verify', proofLimit, asyncH(async (req, res) => {
  const s = await getSettings({ fresh: true });
  const keySecret = s.payment?.razorpay_key_secret;
  if (!s.payment?.razorpay_enabled || !keySecret) throw conflict('Razorpay is not enabled.');
  const body = parse(z.object({
    order_code: z.string().min(6).max(20),
    razorpay_order_id: z.string().min(6).max(80),
    razorpay_payment_id: z.string().min(6).max(80),
    razorpay_signature: z.string().min(16).max(200),
    phone: phone.optional(),
    token: z.string().max(100).optional(),
  }), req.body);

  const row = (await db.query(
    `SELECT o.id, o.order_code, o.user_id, o.customer_phone, o.tracking_token, o.status, o.total, p.status AS payment_status, p.provider_ref
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.order_code = $1`,
    [body.order_code.trim().toUpperCase()],
  )).rows[0];
  if (!row) throw notFound('Order not found.');
  const userOwns = req.customer && row.user_id === req.customer.id;
  const tokenOk = body.token && safeEq(body.token, row.tracking_token);
  const phoneOk = body.phone && safeEq(body.phone, row.customer_phone);
  if (!userOwns && !tokenOk && !phoneOk) throw notFound('Order not found.');

  const expectedSig = crypto
    .createHmac('sha256', keySecret)
    .update(`${body.razorpay_order_id}|${body.razorpay_payment_id}`)
    .digest('hex');
  if (!safeEq(expectedSig, body.razorpay_signature)) {
    throw badRequest('Invalid Razorpay payment signature.', 'SIGNATURE_MISMATCH');
  }

  await db.tx(async (c) => {
    await c.query(
      `UPDATE payments
          SET status = 'paid', provider = 'razorpay', amount_received = amount_due, paid_at = now(),
              reference = $2, provider_ref = $3, rejection_reason = NULL
        WHERE order_id = $1`,
      [row.id, body.razorpay_payment_id, body.razorpay_order_id],
    );
    await c.query(
      `UPDATE orders SET status = CASE WHEN status IN ('new', 'pending_confirmation') THEN 'confirmed' ELSE status END, confirmed_at = COALESCE(confirmed_at, now()) WHERE id = $1`,
      [row.id],
    );
    await c.query(
      `INSERT INTO order_status_history(order_id, from_status, to_status, note) VALUES ($1,$2,'confirmed',$3)`,
      [row.id, row.status, `Paid online via Razorpay (${body.razorpay_payment_id})`],
    );
  });
  res.json({ ok: true, status: 'paid', payment_id: body.razorpay_payment_id });
}));

router.post('/payments/proof-upload', proofLimit, proofUpload.single('image'), asyncH(async (req, res) => {
  if (!req.file) throw badRequest('Choose a payment screenshot to upload.', 'NO_FILE');
  const img = await saveImage(req.file.buffer, req.customer ? req.customer.id : null);
  res.status(201).json({ url: img.url, thumb_url: img.thumb_url || `${img.url}/thumb` });
}));

router.post('/orders/:orderCode/payment-proof', proofLimit, asyncH(async (req, res) => {
  const code = String(req.params.orderCode || '').trim().toUpperCase();
  const body = parse(z.object({
    transaction_ref: optText(120),
    screenshot_url: imageUrl,
    phone: phone.optional(),
    token: z.string().max(100).optional(),
  }), req.body);
  if (!body.transaction_ref && !body.screenshot_url) {
    throw badRequest('Enter your UPI transaction / UTR reference or upload a payment screenshot.', 'VALIDATION');
  }
  const row = (await db.query(
    `SELECT o.id, o.user_id, o.customer_phone, o.tracking_token, o.status, o.payment_method, p.status AS payment_status
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.order_code = $1`,
    [code],
  )).rows[0];
  if (!row) throw notFound('Order not found.');
  const userOwns = req.customer && row.user_id === req.customer.id;
  const tokenOk = body.token && safeEq(body.token, row.tracking_token);
  const phoneOk = body.phone && safeEq(body.phone, row.customer_phone);
  if (!userOwns && !tokenOk && !phoneOk) throw notFound('Order not found.');
  if (row.status === 'cancelled') throw conflict('This order is cancelled.', 'ORDER_CANCELLED');
  if (['verified', 'paid'].includes(row.payment_status)) {
    throw conflict('Payment for this order is already verified.', 'ALREADY_VERIFIED');
  }
  await db.tx(async (c) => {
    await c.query(
      `UPDATE payments
          SET status = 'verification_pending',
              reference = COALESCE($2, reference),
              screenshot_url = COALESCE($3, screenshot_url),
              rejection_reason = NULL
        WHERE order_id = $1`,
      [row.id, body.transaction_ref || null, body.screenshot_url || null],
    );
    await c.query(
      `INSERT INTO order_status_history(order_id, from_status, to_status, note) VALUES ($1,$2,$2,$3)`,
      [row.id, row.status, `Customer submitted UPI payment proof${body.transaction_ref ? ` (Ref: ${body.transaction_ref})` : ''}`],
    );
  });
  res.json({
    ok: true,
    payment: { status: 'verification_pending', reference: body.transaction_ref || null, screenshot_url: body.screenshot_url || null },
  });
}));

router.post('/orders/track', trackLimit, asyncH(async (req, res) => {
  const body = parse(z.object({ order_id: z.string().min(6).max(20), phone: phone.optional(), token: z.string().max(100).optional() }), req.body);
  res.set('Cache-Control', 'no-store');
  res.json({ order: await trackOrder({ ...body, userId: req.customer ? req.customer.id : null }) });
}));

router.post('/orders/lookup', trackLimit, asyncH(async (req, res) => {
  const body = parse(z.object({ orders: z.array(z.object({ order_id: z.string().max(20), token: z.string().max(100) })).max(20) }), req.body);
  res.set('Cache-Control', 'no-store');
  res.json({ orders: await lookupDeviceOrders(body.orders, { userId: req.customer ? req.customer.id : null }) });
}));

router.post('/orders/track/cancel', orderLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  if (s.site_controls && s.site_controls.allow_customer_cancel === false) {
    throw conflict('Online order cancellation is currently disabled. Please contact support.', 'CANCEL_DISABLED');
  }
  const body = parse(z.object({
    order_id: z.string().min(6).max(20),
    phone: phone.optional(),
    token: z.string().max(100).optional(),
    reason: text(3, 300),
  }), req.body);
  res.set('Cache-Control', 'no-store');
  const out = await cancelByCustomer({
    orderCode: body.order_id,
    userId: req.customer ? req.customer.id : null,
    phone: body.phone || null,
    trackingToken: body.token || null,
    reason: body.reason,
  });
  res.json(out);
}));

// ---- Flash Feast Hot Deals ----------------------------------------------------------------------------------
router.get('/hot-deals', quoteLimit, asyncH(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const s = await getSettings();
  const hot_deals = await listPublicHotDeals();
  const notifParams = [];
  let notifWhere = `audience = 'customer' AND created_at > now() - interval '6 hours'`;
  if (req.customer) {
    notifParams.push(req.customer.id, req.customer.phone || null);
    notifWhere += ` AND (user_id IS NULL OR user_id = $1 OR ($2::text IS NOT NULL AND customer_phone = $2))`;
  } else {
    notifWhere += ` AND user_id IS NULL`;
  }
  const notifications = (await db.query(
    `SELECT id, hot_deal_id, type, title, message, payload, created_at
       FROM flash_feast_notifications WHERE ${notifWhere}
      ORDER BY created_at DESC LIMIT 15`,
    notifParams,
  )).rows;
  res.json({ enabled: Boolean(s.flash_feast?.enabled), hot_deals, notifications });
}));

router.post('/hot-deals/:id/quote', quoteLimit, asyncH(async (req, res) => {
  const dealId = parse(id, req.params.id);
  const body = parse(z.object({
    qty: z.coerce.number().int().min(1).max(25).default(1),
    zone_id: id.optional().nullable(),
    phone: phone.optional(),
  }), req.body);
  const q = await quoteHotDeal(db, {
    dealId,
    qty: body.qty,
    zoneId: body.zone_id || null,
    phone: body.phone || null,
    userId: req.customer ? req.customer.id : null,
  });
  res.json({ quote: q });
}));

const hotDealOrderSchema = z.object({
  qty: z.coerce.number().int().min(1).max(25).default(1),
  zone_id: id.optional().nullable(),
  payment_method: z.enum(['cod', 'upi_whatsapp', 'razorpay']),
  customer: z.object({ name: text(2, 80), phone }),
  address: z.object({
    tag: z.enum(['Home', 'Hostel / PG', 'Office', 'Other']).default('Home'),
    house: text(2, 200),
    area: optEmptyText(200),
    landmark: optEmptyText(120),
    instructions: optEmptyText(300, true),
  }),
  customer_lat: z.coerce.number().min(-90).max(90).optional().nullable(),
  customer_lng: z.coerce.number().min(-180).max(180).optional().nullable(),
  idempotency_key: z.string().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
  expected_total: z.coerce.number().int().min(0).optional().nullable(),
});

router.post('/hot-deals/:id/order', orderLimit, asyncH(async (req, res) => {
  if (!req.customer) {
    throw new HttpError(401, 'Please sign in or create an account to grab this Hot Deal.', 'AUTH_REQUIRED');
  }
  const dealId = parse(id, req.params.id);
  const body = parse(hotDealOrderSchema, req.body);
  const result = await placeHotDealOrder({ ...body, deal_id: dealId }, { userId: req.customer.id });
  invalidateMenuCache();
  res.status(result.replay || result.duplicate ? 200 : 201).json({
    order: result.order,
    tracking_token: result.tracking_token,
    whatsapp_url: result.whatsapp_url,
    upi: result.upi || null,
    hot_deal: result.hot_deal ? {
      id: result.hot_deal.id,
      available_qty: result.hot_deal.available_qty,
      status: result.hot_deal.status,
    } : null,
    replay: !!result.replay,
    duplicate: !!result.duplicate,
  });
}));

// ---- reviews & verified priority support ---------------------------------------------------------------------
router.get('/restaurants/:id/reviews', quoteLimit, asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  const rows = (await db.query(
    `SELECT id, restaurant_id, product_id, product_name, customer_name, rating, comment, is_verified_order,
            partner_reply, partner_replied_at, created_at
       FROM reviews
      WHERE restaurant_id = $1 AND status = 'approved'
      ORDER BY created_at DESC LIMIT 80`,
    [rid],
  )).rows;
  res.json({ reviews: rows });
}));

router.get('/products/:id/reviews', quoteLimit, asyncH(async (req, res) => {
  const pid = parse(id, req.params.id);
  const prod = (await db.query(
    `SELECT p.id, p.name, p.restaurant_id, r.name AS restaurant_name, r.rating AS configured_rating
       FROM products p
       JOIN restaurants r ON r.id = p.restaurant_id
      WHERE p.id = $1`,
    [pid],
  )).rows[0];
  if (!prod) throw notFound('Dish not found.');
  const [dishRows, restRows, aggRows] = await Promise.all([
    db.query(
      `SELECT id, restaurant_id, product_id, product_name, customer_name, rating, comment, is_verified_order, partner_reply, created_at
         FROM reviews WHERE product_id = $1 AND status = 'approved' ORDER BY created_at DESC LIMIT 40`,
      [pid],
    ),
    db.query(
      `SELECT id, restaurant_id, product_id, product_name, customer_name, rating, comment, is_verified_order, partner_reply, created_at
         FROM reviews WHERE restaurant_id = $1 AND status = 'approved' ORDER BY created_at DESC LIMIT 40`,
      [prod.restaurant_id],
    ),
    db.query(
      `SELECT ROUND(AVG(rating)::numeric, 1)::float AS rating_avg, count(*)::int AS review_count
         FROM reviews WHERE restaurant_id = $1 AND status = 'approved'`,
      [prod.restaurant_id],
    ),
  ]);
  const dRevs = dishRows.rows;
  const dAvg = dRevs.length ? Number((dRevs.reduce((s, r) => s + Number(r.rating || 0), 0) / dRevs.length).toFixed(1)) : null;
  const rAgg = aggRows.rows[0] || { rating_avg: null, review_count: 0 };
  res.json({
    product: { id: prod.id, name: prod.name, rating_avg: dAvg, review_count: dRevs.length },
    restaurant: {
      id: prod.restaurant_id,
      name: prod.restaurant_name,
      rating: prod.configured_rating || rAgg.rating_avg || 4.5,
      review_count: Number(rAgg.review_count || 0),
    },
    dish_reviews: dRevs,
    restaurant_reviews: restRows.rows,
  });
}));

router.post('/support/verify-complaint', orderLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  const requireVerified = !s.site_controls || s.site_controls.support_require_order_phone !== false;
  if (requireVerified && !req.customer) {
    throw new HttpError(401, 'Please sign in with the account ID you ordered from to send a priority complaint.', 'AUTH_REQUIRED');
  }
  const body = parse(z.object({
    name: text(2, 80),
    phone,
    order_id: optEmptyText(40),
    message: text(3, 600, true),
  }), req.body);

  const ref = String(body.order_id || '').trim().toUpperCase();
  const explicitOrder = /^BKZ-\d{6}$/.test(ref) ? ref : null;

  let match = null;
  if (req.customer) {
    const params = [req.customer.id, body.phone];
    let sql = `SELECT id, order_code, restaurant_name FROM orders WHERE user_id = $1 AND customer_phone = $2`;
    if (explicitOrder) {
      params.push(explicitOrder);
      sql += ` AND order_code = $3`;
    }
    sql += ` ORDER BY created_at DESC LIMIT 1`;
    match = (await db.query(sql, params)).rows[0] || null;
  } else if (!requireVerified) {
    match = (await db.query(`SELECT id, order_code, restaurant_name FROM orders WHERE customer_phone = $1 ORDER BY created_at DESC LIMIT 1`, [body.phone])).rows[0] || null;
  }
  if (requireVerified && !match) {
    throw new HttpError(
      403,
      explicitOrder
        ? `Order ${explicitOrder} was not placed with mobile ${body.phone} from your signed-in account ID.`
        : `Mobile number ${body.phone} is only accepted if an order was placed with it from your signed-in account ID.`,
      'NO_ORDER_FOR_PHONE_ID',
    );
  }

  const orderCodeRef = match ? match.order_code : (explicitOrder || body.order_id || null);
  const restNameRef = match ? match.restaurant_name : null;
  await db.query(
    `INSERT INTO support_tickets (user_id, customer_name, customer_phone, order_code, restaurant_name, message, status)
     VALUES ($1,$2,$3,$4,$5,$6,'open')`,
    [req.customer ? req.customer.id : null, body.name, body.phone, orderCodeRef, restNameRef, body.message],
  );

  const msgText = `*Bhookzy Priority Support*\nName: ${body.name}\n${match ? 'Verified Mobile' : 'Mobile'}: ${body.phone}${req.customer ? `\nAccount ID: #${req.customer.id}` : ''}\nOrder Ref: ${orderCodeRef || 'General'}${restNameRef ? ` (${restNameRef})` : ''}\n\n${body.message}`;
  const whatsapp_url = `https://wa.me/${s.whatsapp.support_number}?text=${encodeURIComponent(msgText)}`;
  res.json({ ok: true, verified_order_code: orderCodeRef || 'PRIORITY', whatsapp_url });
}));

router.post('/orders/track/review', reviewLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  if (s.site_controls && s.site_controls.allow_reviews_submission === false) {
    throw conflict('Customer reviews are temporarily disabled by the store owner.', 'REVIEWS_DISABLED');
  }
  const body = parse(z.object({
    order_id: z.string().min(6).max(20),
    phone: phone.optional(),
    token: z.string().max(100).optional(),
    rating: z.coerce.number().int().min(1).max(5),
    comment: optText(500, true).transform((s) => s || ''),
    feedback_text: optText(600, true).transform((s) => s || ''),
  }), req.body);
  const out = await submitDeliveredOrderReview({
    orderCode: body.order_id,
    userId: req.customer ? req.customer.id : null,
    phone: body.phone || null,
    trackingToken: body.token || null,
    rating: body.rating,
    comment: body.comment,
    feedbackText: body.feedback_text,
  });
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json(out);
}));

router.post('/reviews', reviewLimit, asyncH(async (req, res) => {
  const s = await getSettings();
  if (s.site_controls && s.site_controls.allow_reviews_submission === false) {
    throw conflict('Customer reviews are temporarily disabled by the store owner.', 'REVIEWS_DISABLED');
  }
  const body = parse(z.object({
    customer_name: text(2, 80),
    rating: z.coerce.number().int().min(1).max(5),
    comment: text(3, 500),
    restaurant_id: id.optional().nullable(),
    product_id: id.optional().nullable(),
  }), req.body);
  let restId = body.restaurant_id || null;
  let prodId = null;
  let prodName = null;
  if (body.product_id) {
    const p = (await db.query('SELECT id, restaurant_id, name FROM products WHERE id = $1', [body.product_id])).rows[0];
    if (!p) throw notFound('Dish not found.');
    prodId = p.id;
    prodName = p.name;
    restId = p.restaurant_id;
  }
  const status = (s.site_controls && s.site_controls.auto_approve_reviews) ? 'approved' : 'pending';
  await db.query(
    `INSERT INTO reviews(customer_name, rating, comment, restaurant_id, product_id, product_name, user_id, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [body.customer_name, body.rating, body.comment, restId, prodId, prodName, req.customer ? req.customer.id : null, status],
  );
  if (status === 'approved' && req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  res.status(201).json({
    ok: true,
    status,
    message: status === 'approved' ? 'Thank you! Your review is now live.' : 'Thank you! Your review will appear once approved.',
  });
}));

module.exports = router;
