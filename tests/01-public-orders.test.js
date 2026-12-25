'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let S; let c;
before(async () => { await H.resetDb(); S = await H.startServer(); c = await H.customerClient(S.base); });
after(async () => { await S.close(); await H.db.close(); });

test('public menu: seeded kitchens & dishes load with no private cost data', async () => {
  const r = await c.get('/api/menu');
  assert.equal(r.status, 200);
  assert.ok(r.data.restaurants.length >= 4);
  assert.ok(r.data.products.length >= 280);
  const raw = JSON.stringify(r.data);
  assert.ok(!/"cost/i.test(raw), 'cost must never be exposed');
  assert.ok(!/upi_id/.test(raw), 'UPI id must not be public');
  const cdh = r.data.restaurants.find((x) => x.slug === 'chaap-di-hatti');
  assert.equal(cdh.item_count, 168);
  assert.equal(r.data.settings.whatsapp.order_number, '919110062453');
});

test('menu supports ETag revalidation', async () => {
  const a = await c.get('/api/menu');
  const b = await c.get('/api/menu', { 'if-none-match': a.headers.get('etag') });
  assert.equal(b.status, 304);
});

test('quote: coupon + delivery fee are computed on the server', async () => {
  const { body } = await H.orderPayload(c, { name: 'Crispy Veg Classic Burger', qty: 1, coupon: 'ranchi20' });
  let r = await c.post('/api/quote', body);
  assert.equal(r.data.quote.subtotal, 69);
  assert.equal(r.data.quote.delivery_fee, 20);          // below ₹149
  assert.equal(r.data.quote.coupon_discount, 0);        // RANCHI20 needs ₹149
  assert.match(r.data.quote.coupon_error, /minimum/i);
  assert.equal(r.data.quote.total, 89);

  const big = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20' });
  r = await c.post('/api/quote', big.body);
  assert.equal(r.data.quote.subtotal, 229);
  assert.equal(r.data.quote.delivery_fee, 0);
  assert.equal(r.data.quote.coupon_discount, 20);
  assert.equal(r.data.quote.total, 209);

  const pct = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', qty: 2, coupon: 'BHOOKZY15' });
  r = await c.post('/api/quote', pct.body);
  assert.equal(r.data.quote.coupon_discount, 60);       // 15% of 458 = 68.7, capped at ₹60
});

test('order: saved with server totals, WhatsApp link to 919110062453, awaiting confirmation', async () => {
  const { body } = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', qty: 2, coupon: 'RANCHI20', addons: 1 });
  const r = await c.post('/api/orders', { ...body, expected_total: 478 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = r.data.order;
  assert.match(o.order_id, /^BKZ-\d{6}$/);
  assert.equal(o.status, 'new');
  assert.equal(o.status_label, 'Awaiting Owner Confirmation');
  assert.equal(o.awaiting_confirmation, true);
  assert.equal(o.bill.total, 478);   // 2 x (229 + ₹20 cheese add-on) - ₹20 coupon, free delivery
  assert.equal(o.payment.status, 'pending');
  assert.ok(r.data.tracking_token);
  const url = new URL(r.data.whatsapp_url);
  assert.equal(url.origin + url.pathname, 'https://wa.me/919110062453');
  const msg = url.searchParams.get('text');
  for (const must of [o.order_id, 'Chaap Di Hatti', 'Rahul Kumar', '9876543210', 'House 12, Morabadi', 'Near Gate 2', 'Call on arrival', 'Subtotal: ₹498', 'RANCHI20', 'Delivery: FREE', 'Total: ₹478', 'Cash on Delivery', 'Spice: Medium', 'Add-ons:']) {
    assert.ok(msg.includes(must), `WhatsApp message should contain "${must}"\n${msg}`);
  }
  const row = (await H.db.query('SELECT * FROM orders WHERE order_code = $1', [o.order_id])).rows[0];
  assert.equal(row.total, 478);
  assert.ok(row.est_ingredient_cost > 0);
  const pay = (await H.db.query('SELECT * FROM payments WHERE order_id = $1', [row.id])).rows[0];
  assert.equal(pay.status, 'pending');                    // never auto-marked paid
  assert.equal(pay.amount_received, 0);
});

test('UPI order is NOT marked paid and message asks for payment details', async () => {
  const { body } = await H.orderPayload(c, { name: 'Veg Steam Momos', qty: 1, payment: 'upi_whatsapp', phone: '9123456780' });
  const r = await c.post('/api/orders', body);
  assert.equal(r.status, 201);
  assert.equal(r.data.order.payment.status, 'pending');
  assert.match(new URL(r.data.whatsapp_url).searchParams.get('text'), /UPI ID \/ QR/);
});

test('idempotency: same key returns the same order, never a second one', async () => {
  const { body } = await H.orderPayload(c, { name: 'Paneer Tikka', phone: '9000000001' });
  const a = await c.post('/api/orders', body);
  const b = await c.post('/api/orders', body);
  assert.equal(a.status, 201); assert.equal(b.status, 200);
  assert.equal(b.data.replay, true);
  assert.equal(a.data.order.order_id, b.data.order.order_id);
  const n = (await H.db.query('SELECT count(*)::int AS n FROM orders WHERE customer_phone = $1', ['9000000001'])).rows[0].n;
  assert.equal(n, 1);
});

test('idempotency: concurrent identical submissions create one order', async () => {
  const { body } = await H.orderPayload(c, { name: 'Masala Dosa', phone: '9000000002' });
  const rs = await Promise.all(Array.from({ length: 5 }, () => c.post('/api/orders', body)));
  assert.ok(rs.every((r) => r.status === 200 || r.status === 201));
  assert.equal(new Set(rs.map((r) => r.data.order.order_id)).size, 1);
  const n = (await H.db.query('SELECT count(*)::int AS n FROM orders WHERE customer_phone = $1', ['9000000002'])).rows[0].n;
  assert.equal(n, 1);
});

test('accidental duplicate (new key, same basket, same phone within minutes) is flagged, not duplicated', async () => {
  const { body } = await H.orderPayload(c, { name: 'Veg Burger', phone: '9000000003' }).catch(() => H.orderPayload(c, { name: 'Crispy Veg Classic Burger', phone: '9000000003' }));
  const a = await c.post('/api/orders', body);
  const b = await c.post('/api/orders', { ...body, idempotency_key: H.key() });
  assert.equal(a.status, 201);
  assert.equal(b.data.duplicate, true);
  assert.equal(a.data.order.order_id, b.data.order.order_id);
});

test('tampering: wrong expected total is rejected with the fresh quote', async () => {
  const { body } = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', phone: '9000000004' });
  const r = await c.post('/api/orders', { ...body, expected_total: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'PRICE_CHANGED');
  assert.ok(r.data.error.details.quote.total > 1);
});

test('tampering: client-supplied prices / cost fields are ignored', async () => {
  const { body, product } = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', phone: '9000000005' });
  body.items[0].unit_price = 1; body.items[0].price = 1; body.total = 1; body.subtotal = 1; body.delivery_fee = 0;
  const r = await c.post('/api/orders', body);
  assert.equal(r.status, 201);
  assert.equal(r.data.order.bill.subtotal, product.variants[product.variants.length - 1].price);
});

test('tampering: product from another restaurant / unknown variant / add-on of another dish', async () => {
  const a = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap' });
  const other = a.menu.restaurants.find((r) => r.id !== a.product.restaurant_id);
  let r = await c.post('/api/orders', { ...a.body, restaurant_id: other.id });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'ITEM_INVALID');
  r = await c.post('/api/orders', { ...a.body, items: [{ ...a.body.items[0], variant_id: 999999 }] });
  assert.equal(r.status, 400);
  const burger = a.menu.products.find((p) => p.name.includes('Crispy Veg Classic Burger'));
  r = await c.post('/api/orders', { ...a.body, items: [{ ...a.body.items[0], addon_ids: [burger.addons[0].id] }] });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'ADDON_INVALID');
});

test('validation: empty cart, bad phone, missing address, bad qty, bad payment', async () => {
  const { body } = await H.orderPayload(c);
  let r = await c.post('/api/orders', { ...body, items: [] });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), customer: { name: 'Rahul', phone: '12345' } });
  assert.equal(r.status, 400); assert.match(r.data.error.message, /phone|mobile/i);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), customer: { name: 'Rahul', phone: '5876543210' } });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), address: { ...body.address, house: '' } });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), items: [{ ...body.items[0], qty: 0 }] });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), items: [{ ...body.items[0], qty: 999 }] });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: H.key(), payment_method: 'bitcoin' });
  assert.equal(r.status, 400);
  r = await c.post('/api/orders', { ...body, idempotency_key: 'short' });
  assert.equal(r.status, 400);
});

test('invalid coupon blocks the order with a clear message', async () => {
  const { body } = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', coupon: 'NOPE123', phone: '9000000006' });
  const r = await c.post('/api/orders', body);
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'COUPON_INVALID');
});

test('out-of-stock / disabled dishes cannot be ordered', async () => {
  const { body, product } = await H.orderPayload(c, { name: 'Pasta', phone: '9000000007' }).catch(() => ({}));
  const a = await H.orderPayload(c, { name: 'Crispy Veg Classic Burger', phone: '9000000007' });
  await H.db.query('UPDATE product_availability SET in_stock = FALSE WHERE product_id = $1', [a.product.id]);
  let r = await c.post('/api/orders', a.body);
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'ITEM_UNAVAILABLE');
  await H.db.query('UPDATE product_availability SET in_stock = TRUE WHERE product_id = $1', [a.product.id]);
  await H.db.query('UPDATE products SET is_active = FALSE WHERE id = $1', [a.product.id]);
  r = await c.post('/api/orders', { ...a.body, idempotency_key: H.key() });
  assert.equal(r.status, 409);
  await H.db.query('UPDATE products SET is_active = TRUE WHERE id = $1', [a.product.id]);
});

test('closed restaurant / temporary closure / ordering disabled block orders', async () => {
  const a = await H.orderPayload(c, { name: 'Crispy Veg Classic Burger', phone: '9000000008' });
  await H.db.query('UPDATE restaurants SET online_ordering_enabled = FALSE WHERE id = $1', [a.product.restaurant_id]);
  let r = await c.post('/api/orders', a.body);
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'ORDERING_DISABLED');
  await H.db.query('UPDATE restaurants SET online_ordering_enabled = TRUE WHERE id = $1', [a.product.restaurant_id]);

  await H.db.query(`UPDATE restaurant_hours SET is_closed = TRUE WHERE restaurant_id = $1`, [a.product.restaurant_id]);
  await H.db.query(`INSERT INTO store_settings(key, value) VALUES ('service', '{"enforce_hours": true}'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  require('../server/lib/settings').invalidate();
  r = await c.post('/api/orders', { ...a.body, idempotency_key: H.key() });
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'OUTSIDE_HOURS');
  await H.db.query(`DELETE FROM store_settings WHERE key = 'service'`);
  await H.db.query(`UPDATE restaurant_hours SET is_closed = FALSE WHERE restaurant_id = $1`, [a.product.restaurant_id]);
  require('../server/lib/settings').invalidate();

  await H.db.query(`INSERT INTO store_settings(key, value) VALUES ('service', '{"temporarily_closed": true, "closed_message": "Closed for Diwali"}'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  require('../server/lib/settings').invalidate();
  r = await c.post('/api/orders', { ...a.body, idempotency_key: H.key() });
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'STORE_CLOSED'); assert.match(r.data.error.message, /Diwali/);
  await H.db.query(`DELETE FROM store_settings WHERE key = 'service'`);
  require('../server/lib/settings').invalidate();
});

test('tracking: needs the device token or the phone used; mismatch looks like "not found"', async () => {
  const { body } = await H.orderPayload(c, { name: 'Creamy Malai Soya Chaap', phone: '9000000009' });
  const o = (await c.post('/api/orders', body)).data;
  let r = await c.post('/api/orders/track', { order_id: o.order.order_id, phone: '9000000009' });
  assert.equal(r.status, 200); assert.equal(r.data.order.status_label, 'Awaiting Owner Confirmation');
  assert.ok(!('internal_notes' in r.data.order) && !JSON.stringify(r.data).includes('cost'));
  r = await c.post('/api/orders/track', { order_id: o.order.order_id, token: o.tracking_token });
  assert.equal(r.status, 200);
  r = await c.post('/api/orders/track', { order_id: o.order.order_id, phone: '9000000010' });
  assert.equal(r.status, 404);
  r = await c.post('/api/orders/track', { order_id: 'BKZ-000000', phone: '9000000009' });
  assert.equal(r.status, 404);
  r = await c.post('/api/orders/lookup', { orders: [{ order_id: o.order.order_id, token: o.tracking_token }, { order_id: o.order.order_id, token: 'wrong' }] });
  assert.equal(r.data.orders.length, 1);
});

test('security headers and no stack traces', async () => {
  const r = await c.get('/api/nope');
  assert.equal(r.status, 404);
  assert.ok(!JSON.stringify(r.data).includes('at '));
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.ok(r.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const bad = await fetch(S.base + '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
  assert.equal(bad.status, 400);
});

test('reviews are stored as pending and not shown until approved', async () => {
  let r = await c.post('/api/reviews', { customer_name: 'Aman • Kanke Rd', rating: 5, comment: 'Great momos <script>alert(1)</script>' });
  assert.equal(r.status, 201);
  const menu = (await c.get('/api/menu')).data;
  assert.ok(!menu.reviews.some((x) => x.customer_name.includes('Aman')));
  r = await c.post('/api/reviews', { customer_name: 'X', rating: 9, comment: 'bad' });
  assert.equal(r.status, 400);
});
