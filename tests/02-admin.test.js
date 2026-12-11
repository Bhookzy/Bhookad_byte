'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let S; let pub; let owner; let phoneSeq = 9100000000;
const nextPhone = () => String(++phoneSeq);

before(async () => {
  await H.resetDb();
  await H.createAdmin({ email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026', name: 'Test Owner', role: 'owner' });
  S = await H.startServer(); pub = await H.customerClient(S.base); owner = await H.adminClient(S.base);
});
after(async () => { await S.close(); await H.db.close(); });

async function place(opts = {}) {
  const { body, product } = await H.orderPayload(pub, { phone: nextPhone(), ...opts });
  const r = await pub.post('/api/orders', body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const row = (await H.db.query('SELECT id, total FROM orders WHERE order_code = $1', [r.data.order.order_id])).rows[0];
  return { id: row.id, code: r.data.order.order_id, total: row.total, product, token: r.data.tracking_token };
}

// ------------------------------------------------------------------ authentication & access control
test('every admin endpoint rejects anonymous requests (401)', async () => {
  const anon = H.client(S.base);
  for (const path of ['/api/admin/dashboard', '/api/admin/orders', '/api/admin/orders/1', '/api/admin/reports/sales', '/api/admin/restaurants', '/api/admin/menu/products',
    '/api/admin/menu/categories', '/api/admin/coupons', '/api/admin/zones', '/api/admin/settings', '/api/admin/customers', '/api/admin/reviews', '/api/admin/team', '/api/admin/activity']) {
    const r = await anon.get(path);
    assert.equal(r.status, 401, `${path} should be 401`);
  }
  for (const [m, path] of [['patch', '/api/admin/orders/1/status'], ['post', '/api/admin/menu/products'], ['put', '/api/admin/restaurants/1'], ['post', '/api/admin/coupons']]) {
    const r = await anon[m](path, { to: 'confirmed' });
    assert.equal(r.status, 401, `${m} ${path} should be 401`);
  }
});

test('a fake cookie / localStorage-style flag / URL parameter grants nothing', async () => {
  const anon = H.client(S.base);
  let r = await anon.get('/api/admin/orders?owner=PAWAN123&admin=true');
  assert.equal(r.status, 401);
  r = await anon.get('/api/admin/orders', { cookie: 'bkz_admin=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; bhookzy_owner_device_verified=true' });
  assert.equal(r.status, 401);
});

test('login: wrong password gives a generic error; success sets an HttpOnly SameSite=Strict cookie', async () => {
  const c = H.client(S.base);
  let r = await c.post('/api/admin/auth/login', { email: 'owner@bhookzy.test', password: 'wrong-password-1' });
  assert.equal(r.status, 401); assert.equal(r.data.error.message, 'Incorrect email or password.');
  r = await c.post('/api/admin/auth/login', { email: 'nobody@bhookzy.test', password: 'wrong-password-1' });
  assert.equal(r.status, 401); assert.equal(r.data.error.message, 'Incorrect email or password.');   // same message: no user enumeration
  r = await c.post('/api/admin/auth/login', { email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026' });
  assert.equal(r.status, 200); assert.equal(r.data.user.role, 'owner');
  assert.ok(!JSON.stringify(r.data).includes('password'));
  const cookie = r.setCookie.join(';');
  assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Strict/i);
  assert.equal((await c.get('/api/admin/auth/me')).status, 200);
  await c.post('/api/admin/auth/logout');
  assert.equal((await c.get('/api/admin/auth/me')).status, 401);
});

test('brute force: account is locked after repeated failures (even with the right password)', async () => {
  await H.createAdmin({ email: 'victim@bhookzy.test', password: 'Victim-Pass-12345', name: 'V', role: 'owner' });
  const c = H.client(S.base);
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/admin/auth/login', { email: 'victim@bhookzy.test', password: `bad-guess-${i}-xx` })).status, 401);
  const r = await c.post('/api/admin/auth/login', { email: 'victim@bhookzy.test', password: 'Victim-Pass-12345' });
  assert.equal(r.status, 429);
  await H.db.query(`DELETE FROM login_attempts`);
});

test('CSRF: cross-site / origin-less writes are blocked even with a valid session', async () => {
  const evil = H.client(S.base, { origin: 'https://evil.example' });
  await evil.raw('POST', '/api/admin/auth/login', { email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026' }, { origin: S.base });  // login from our origin to get a cookie
  const r = await evil.patch('/api/admin/orders/1/status', { to: 'confirmed' });
  assert.equal(r.status, 403); assert.equal(r.data.error.code, 'CSRF');
  const noOrigin = H.client(S.base, { origin: '' });
  const r2 = await noOrigin.raw('POST', '/api/admin/auth/login', { email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026' }, { origin: '' });
  assert.equal(r2.status, 403);
});

test('password rules and change-password', async () => {
  const c = await H.adminClient(S.base);
  let r = await c.post('/api/admin/auth/change-password', { current_password: 'Bhookzy-Test-2026', new_password: 'short1' });
  assert.equal(r.status, 400);
  r = await c.post('/api/admin/auth/change-password', { current_password: 'nope-nope-nope1', new_password: 'Another-Good-Pass-9' });
  assert.equal(r.status, 400);
  assert.ok((await H.db.query('SELECT password_hash FROM users WHERE email = $1', ['owner@bhookzy.test'])).rows[0].password_hash.startsWith('scrypt$'));
});

// ------------------------------------------------------------------ order workflow
test('order workflow: confirm → prepare → ready → out → delivered with COD collection, history recorded', async () => {
  const o = await place({ name: 'Creamy Malai Soya Chaap' });
  let r = await owner.get('/api/admin/orders?q=' + o.code);
  assert.equal(r.data.total, 1); assert.equal(r.data.rows[0].status, 'new');
  r = await owner.get(`/api/admin/orders/${o.id}`);
  assert.equal(r.data.order.customer_name, 'Rahul Kumar');
  assert.ok(r.data.order.links.customer_whatsapp.startsWith('https://wa.me/91'));

  for (const to of ['confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery']) {
    r = await owner.patch(`/api/admin/orders/${o.id}/status`, { to });
    assert.equal(r.status, 200, `${to}: ${JSON.stringify(r.data)}`);
  }
  // customer sees the live status
  const t = await pub.post('/api/orders/track', { order_id: o.code, token: o.token });
  assert.equal(t.data.order.status_label, 'Out for Delivery');

  // cannot go backwards
  r = await owner.patch(`/api/admin/orders/${o.id}/status`, { to: 'preparing' });
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'BAD_TRANSITION');

  // delivered does NOT mark cash as collected unless the owner says so
  r = await owner.patch(`/api/admin/orders/${o.id}/status`, { to: 'delivered' });
  assert.equal(r.data.order.payment_status, 'pending');
  r = await owner.patch(`/api/admin/orders/${o.id}/payment`, { status: 'paid', reference: 'Cash to rider' });
  assert.equal(r.data.order.payment_status, 'paid'); assert.equal(r.data.order.amount_received, o.total);

  // delivered orders are final
  r = await owner.patch(`/api/admin/orders/${o.id}/status`, { to: 'cancelled', cancel_reason: 'x' });
  assert.equal(r.status, 409);
  r = await owner.get(`/api/admin/orders/${o.id}`);
  assert.deepEqual(r.data.order.history.map((h) => h.to_status), ['new', 'confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery', 'delivered']);
  assert.ok(r.data.order.history.every((h, i) => i === 0 || h.by === 'Test Owner'));
});

test('cancel needs a reason (shown to customer); collect_cod on delivery records cash explicitly', async () => {
  const a = await place({ name: 'Veg Steam Momos' });
  let r = await owner.patch(`/api/admin/orders/${a.id}/status`, { to: 'cancelled' });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'REASON_REQUIRED');
  r = await owner.patch(`/api/admin/orders/${a.id}/status`, { to: 'cancelled', cancel_reason: 'Item sold out' });
  assert.equal(r.status, 200);
  const t = await pub.post('/api/orders/track', { order_id: a.code, token: a.token });
  assert.equal(t.data.order.status_label, 'Cancelled'); assert.equal(t.data.order.cancel_reason, 'Item sold out');

  const b = await place({ name: 'Veg Steam Momos' });
  await owner.patch(`/api/admin/orders/${b.id}/status`, { to: 'confirmed' });
  r = await owner.patch(`/api/admin/orders/${b.id}/status`, { to: 'delivered', collect_cod: true });
  assert.equal(r.data.order.payment_status, 'paid');
  // paid cannot be recorded on a cancelled order
  r = await owner.patch(`/api/admin/orders/${a.id}/payment`, { status: 'paid' });
  assert.equal(r.status, 409);
});

test('internal notes are private; search by phone/id and filters work', async () => {
  const o = await place({ name: 'Masala Dosa' });
  let r = await owner.post(`/api/admin/orders/${o.id}/notes`, { note: 'Customer asked for extra napkins' });
  assert.match(r.data.order.internal_notes, /extra napkins/);
  const t = await pub.post('/api/orders/track', { order_id: o.code, token: o.token });
  assert.ok(!JSON.stringify(t.data).includes('napkins'));
  const phone = (await H.db.query('SELECT customer_phone FROM orders WHERE id = $1', [o.id])).rows[0].customer_phone;
  assert.equal((await owner.get('/api/admin/orders?q=' + phone)).data.total, 1);
  assert.ok((await owner.get('/api/admin/orders?status=new&payment_method=cod&payment_status=pending')).data.total >= 1);
  assert.equal((await owner.get('/api/admin/orders?status=bogus')).status, 200);
  assert.equal((await owner.get('/api/admin/orders?q=' + encodeURIComponent("'; DROP TABLE orders;--"))).status, 200);
  assert.ok((await H.db.query('SELECT count(*)::int n FROM orders')).rows[0].n > 0);
});

test('polling endpoint reports new orders', async () => {
  const before = (await owner.get('/api/admin/orders/poll?since_id=0')).data.max_id;
  await place({ name: 'Crispy Veg Classic Burger' });
  const r = await owner.get(`/api/admin/orders/poll?since_id=${before}`);
  assert.equal(r.data.new_count, 1); assert.equal(r.data.latest.length, 1); assert.ok(r.data.pending_count >= 1);
});

test('invoice renders for admins only and hides internal data', async () => {
  const o = await place({ name: 'Masala Dosa' });
  const r = await owner.get(`/api/admin/orders/${o.id}/invoice`);
  assert.equal(r.status, 200); assert.match(r.data, /INVOICE/); assert.match(r.data, new RegExp(o.code));
  assert.ok(!/ingredient|\bcost\b|profit|est_margin|estimated/i.test(r.data), 'invoice must not leak cost/profit data');
  assert.equal((await H.client(S.base).get(`/api/admin/orders/${o.id}/invoice`)).status, 401);
});

// ------------------------------------------------------------------ analytics: numbers must reconcile
test('sales analytics reconcile: gross = pending + in-progress + delivered + cancelled', async () => {
  await H.db.query('TRUNCATE orders, customers RESTART IDENTITY CASCADE');
  const a = await place({ name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20' });   // 229 - 20 = 209, delivered + paid
  const b = await place({ name: 'Creamy Malai Soya Chaap', qty: 2 });                        // 458, delivered, unpaid (outstanding)
  const c = await place({ name: 'Crispy Veg Classic Burger', qty: 1 });                      // 69 + 20 = 89 pending
  const d = await place({ name: 'Veg Steam Momos', qty: 1 });                                // cancelled
  const e = await place({ name: 'Masala Dosa', qty: 1 });                                    // confirmed (in progress)
  await owner.patch(`/api/admin/orders/${a.id}/status`, { to: 'delivered', collect_cod: true });
  await owner.patch(`/api/admin/orders/${b.id}/status`, { to: 'delivered' });
  await owner.patch(`/api/admin/orders/${d.id}/status`, { to: 'cancelled', cancel_reason: 'test' });
  await owner.patch(`/api/admin/orders/${e.id}/status`, { to: 'confirmed' });

  const r = await owner.get('/api/admin/dashboard?range=today');
  assert.equal(r.status, 200);
  assert.ok(r.data.overview && r.data.overview.total_restaurants >= 3 && r.data.overview.total_dishes >= 270);
  const s = r.data.summary;
  assert.equal(s.orders_total, 5);
  assert.equal(s.delivered_sales, 209 + 458);
  assert.equal(s.pending_value, c.total);
  assert.equal(s.cancelled_value, d.total);
  assert.equal(s.in_progress_value, e.total);
  assert.equal(s.gross_order_value, s.pending_value + s.in_progress_value + s.delivered_sales + s.cancelled_value);
  assert.equal(s.confirmed_value, s.in_progress_value + s.delivered_sales);
  assert.equal(s.collected_revenue, 209);          // only the order explicitly marked paid
  assert.equal(s.cod_collected, 209);
  assert.equal(s.online_collected, 0);
  assert.equal(s.outstanding, 458);                // delivered but cash not recorded
  assert.equal(s.delivered_coupon_discounts, 20);
  assert.equal(s.net_sales, (229 + 458) - 20);
  assert.ok(s.est_margin > 0 && s.est_margin < s.net_sales);
  assert.equal(s.delivered_orders, 2); assert.equal(s.cancelled_orders, 1); assert.equal(s.pending_orders, 1);
  assert.equal(r.data.customers.total_customers, 5);
  assert.ok(r.data.top_products.length >= 3 && !r.data.top_products.some((p) => p.name.includes('Veg Steam Momos')));   // cancelled excluded
  assert.equal(r.data.payment_mix.reduce((n, x) => n + x.orders, 0), 4);
  assert.equal(r.data.series.at(-1).delivered_sales, 209 + 458);
  assert.equal(r.data.fixed.today.delivered_sales, 209 + 458);
  assert.equal(r.data.by_restaurant.reduce((n, x) => n + x.delivered_sales, 0), 209 + 458);

  // yesterday has nothing; custom range validated
  assert.equal((await owner.get('/api/admin/dashboard?range=yesterday')).data.summary.orders_total, 0);
  assert.equal((await owner.get('/api/admin/dashboard?range=custom&from=2026-01-05&to=2026-01-01')).status, 400);
  assert.equal((await owner.get('/api/admin/dashboard?range=custom&from=2020-01-01&to=2026-12-31')).status, 400);
  const week = await owner.get('/api/admin/dashboard?range=last30&granularity=week');
  assert.equal(week.data.series.length, 12);
});

test('reports and exports (CSV + Excel) from real data; formula injection neutralised', async () => {
  await H.db.query(`UPDATE orders SET customer_name = '=HYPERLINK("http://evil","x")' WHERE id = (SELECT min(id) FROM orders)`);
  let r = await owner.get('/api/admin/reports/sales?range=today');
  assert.equal(r.status, 200); assert.equal(r.data.daily.length, 1); assert.equal(r.data.summary.delivered_sales, 209 + 458);
  r = await owner.get('/api/admin/reports/export?type=orders&format=csv&range=today');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.ok(r.data.includes("'=HYPERLINK"), 'cells starting with = must be prefixed');
  assert.ok(!/,=HYPERLINK/.test(r.data));
  r = await owner.get('/api/admin/reports/export?type=sales&format=xlsx&range=last7');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /spreadsheetml/); assert.equal(r.data.slice(0, 2).toString(), 'PK');
  r = await owner.get('/api/admin/reports/export?type=items&format=csv&range=today');
  assert.equal(r.status, 200); assert.match(r.data, /Dish/);
});

// ------------------------------------------------------------------ menu & restaurant management
test('add a restaurant → category → dish; website reflects it immediately; cost stays private', async () => {
  let r = await owner.post('/api/admin/restaurants', { name: 'Bhookzy Special Kitchen', description: 'Test kitchen', cuisine_text: 'North Indian', min_order_value: 100, delivery_charge: 30, free_delivery_above: 300, sort_order: 5 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rid = r.data.restaurant.id; assert.equal(r.data.restaurant.slug, 'bhookzy-special-kitchen'); assert.equal(r.data.restaurant.hours.length, 7);
  r = await owner.put(`/api/admin/restaurants/${rid}/hours`, { hours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day_of_week: d, opens_at: '00:00', closes_at: '23:59', is_closed: false })) });
  assert.equal(r.status, 200);
  r = await owner.post('/api/admin/menu/categories', { restaurant_id: rid, name: 'Starters' });
  assert.equal(r.status, 201); const cid = r.data.category.id;

  // invalid: price above MRP
  r = await owner.post('/api/admin/menu/products', { restaurant_id: rid, category_id: cid, name: 'Paneer Tikka', variants: [{ label: 'Regular', mrp: 100, price: 179, cost: 95 }] });
  assert.equal(r.status, 400);
  r = await owner.post('/api/admin/menu/products', { restaurant_id: rid, category_id: cid, name: 'Paneer Tikka', description: 'Smoky', image_url: 'javascript:alert(1)', variants: [{ label: 'Regular', mrp: 220, price: 179, cost: 95 }] });
  assert.equal(r.status, 400);
  r = await owner.post('/api/admin/menu/products', {
    restaurant_id: rid, category_id: cid, name: 'Paneer Tikka', description: 'Smoky tandoori paneer', is_bestseller: true, spice_options: ['Mild', 'Medium'],
    variants: [{ label: 'Half', mrp: 120, price: 99, cost: 50 }, { label: 'Full', mrp: 220, price: 179, cost: 95 }], addons: [{ name: 'Extra mint chutney', price: 10, cost: 2 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data)); const pid = r.data.product.id;

  const menu = (await pub.get('/api/menu')).data;
  const p = menu.products.find((x) => x.id === pid);
  assert.ok(p, 'new dish visible to customers right away');
  assert.deepEqual(p.variants.map((v) => [v.label, v.price, v.mrp]), [['Half', 99, 120], ['Full', 179, 220]]);
  assert.ok(menu.restaurants.some((x) => x.id === rid && x.item_count === 1));
  assert.ok(!JSON.stringify(menu).includes('"cost"'));
  const adminView = (await owner.get(`/api/admin/menu/products/${pid}`)).data.product;
  assert.equal(adminView.variants[1].cost, 95);

  // price edit reflects instantly in quotes (ordering uses the new price)
  const q1 = await pub.post('/api/quote', { restaurant_id: rid, items: [{ product_id: pid, variant_id: p.variants[1].id, qty: 1 }] });
  assert.equal(q1.data.quote.subtotal, 179); assert.equal(q1.data.quote.delivery_fee, 30);   // restaurant-level delivery charge
  assert.equal(q1.data.quote.can_order, true);
  const q0 = await pub.post('/api/quote', { restaurant_id: rid, items: [{ product_id: pid, variant_id: p.variants[0].id, qty: 1 }] });
  assert.equal(q0.data.quote.can_order, false); assert.equal(q0.data.quote.blockers[0].code, 'MIN_ORDER');   // ₹99 < ₹100 minimum

  const full = (await owner.get(`/api/admin/menu/products/${pid}`)).data.product;
  r = await owner.put(`/api/admin/menu/products/${pid}`, { ...full, variants: full.variants.map((v) => (v.label === 'Full' ? { ...v, price: 169 } : v)), addons: full.addons, availability: full.availability });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const q2 = await pub.post('/api/quote', { restaurant_id: rid, items: [{ product_id: pid, variant_id: p.variants[1].id, qty: 1 }] });
  assert.equal(q2.data.quote.subtotal, 169);

  // out of stock / disable
  await owner.patch(`/api/admin/menu/products/${pid}/quick`, { in_stock: false });
  assert.equal((await pub.get('/api/menu')).data.products.find((x) => x.id === pid).available, false);
  await owner.patch(`/api/admin/menu/products/${pid}/quick`, { is_active: false });
  assert.ok(!(await pub.get('/api/menu')).data.products.some((x) => x.id === pid));
  await owner.patch(`/api/admin/menu/products/${pid}/quick`, { is_active: true, in_stock: true });

  // category with dishes cannot be deleted
  assert.equal((await owner.del(`/api/admin/menu/categories/${cid}`)).status, 409);
  // restaurant with orders cannot be deleted → deactivate instead
  const ordBody = { restaurant_id: rid, zone_id: menu.zones[0].id, payment_method: 'cod', items: [{ product_id: pid, variant_id: p.variants[1].id, qty: 2, spice: 'Mild', addon_ids: [] }],
    customer: H.customer({ phone: nextPhone() }), address: H.address(), idempotency_key: H.key() };
  assert.equal((await pub.post('/api/orders', ordBody)).status, 201, 'order to new restaurant');
  r = await owner.del(`/api/admin/restaurants/${rid}`);
  assert.equal(r.status, 409); assert.equal(r.data.error.code, 'HAS_ORDERS');
  const cur = (await owner.get(`/api/admin/restaurants/${rid}`)).data.restaurant;
  r = await owner.put(`/api/admin/restaurants/${rid}`, { ...cur, is_active: false });
  assert.equal(r.status, 200);
  assert.ok(!(await pub.get('/api/menu')).data.restaurants.some((x) => x.id === rid), 'deactivated restaurant hidden');
  assert.ok(!(await pub.get('/api/menu')).data.products.some((x) => x.restaurant_id === rid));
  // an unused restaurant can be deleted outright
  const t = (await owner.post('/api/admin/restaurants', { name: 'Temp Kitchen' })).data.restaurant;
  assert.equal((await owner.del(`/api/admin/restaurants/${t.id}`)).status, 200);
  // the order history survived
  assert.ok((await owner.get('/api/admin/orders?restaurant_id=' + rid)).data.total >= 1);
});

test('historical orders keep their snapshot after a dish is edited or deleted', async () => {
  const o = await place({ name: 'Masala Dosa' });
  const before = (await owner.get(`/api/admin/orders/${o.id}`)).data.order.items[0];
  await owner.del(`/api/admin/menu/products/${o.product.id}`);
  const after = (await owner.get(`/api/admin/orders/${o.id}`)).data.order.items[0];
  assert.equal(after.product_name, before.product_name); assert.equal(after.unit_price, before.unit_price); assert.equal(after.product_id, null);
});

test('bulk actions and image upload', async () => {
  const list = (await owner.get('/api/admin/menu/products?restaurant_id=2&page_size=5')).data;
  assert.equal(list.products.length, 5);
  const ids = list.products.map((p) => p.id);
  assert.equal((await owner.post('/api/admin/menu/products/bulk', { ids, action: 'out_of_stock' })).status, 200);
  assert.equal((await owner.get('/api/admin/menu/products?status=out_of_stock&restaurant_id=2')).data.total, 5);
  await owner.post('/api/admin/menu/products/bulk', { ids, action: 'in_stock' });

  const sharp = require('sharp');
  const png = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#E23744' } }).png().toBuffer();
  const form = new FormData(); form.append('image', new Blob([png], { type: 'image/png' }), 'dish.png');
  let r = await owner.raw('POST', '/api/admin/menu/upload', form);
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.match(r.data.url, /^\/media\/[\w-]+$/);
  const img = await fetch(S.base + r.data.url);
  assert.equal(img.headers.get('content-type'), 'image/webp');
  assert.match(img.headers.get('cache-control'), /immutable/);
  const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata(); assert.equal(meta.width, 1200);
  assert.equal((await fetch(S.base + r.data.url + '/thumb')).status, 200);

  const svg = new FormData(); svg.append('image', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/png' }), 'x.png');
  r = await owner.raw('POST', '/api/admin/menu/upload', svg);
  assert.equal(r.status, 400);
  const fake = new FormData(); fake.append('image', new Blob(['not an image at all, just text pretending'], { type: 'image/jpeg' }), 'x.jpg');
  assert.equal((await owner.raw('POST', '/api/admin/menu/upload', fake)).status, 400);
  assert.equal((await H.client(S.base).raw('POST', '/api/admin/menu/upload', form)).status, 401);
});

// ------------------------------------------------------------------ coupons, zones, settings
test('coupons: create, enforce limits/expiry, edit, delete; settings change WhatsApp number & closure', async () => {
  let r = await owner.post('/api/admin/coupons', { code: 'diwali50', description: 'Diwali', discount_type: 'flat', discount_value: 50, min_order: 200, usage_limit: 1, is_public: true });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.coupon.code, 'DIWALI50');
  const cid = r.data.coupon.id;
  assert.equal((await owner.post('/api/admin/coupons', { code: 'DIWALI50', discount_type: 'flat', discount_value: 5 })).status, 409);   // duplicate code
  assert.equal((await owner.post('/api/admin/coupons', { code: 'BAD', discount_type: 'percent', discount_value: 150 })).status, 400);

  const a = await H.orderPayload(pub, { name: 'Creamy Malai Soya Chaap', coupon: 'DIWALI50', phone: nextPhone() });
  let q = await pub.post('/api/quote', a.body); assert.equal(q.data.quote.coupon_discount, 50);
  assert.equal((await pub.post('/api/orders', a.body)).status, 201);
  const b = await H.orderPayload(pub, { name: 'Creamy Malai Soya Chaap', coupon: 'DIWALI50', phone: nextPhone() });
  q = await pub.post('/api/quote', b.body); assert.match(q.data.quote.coupon_error, /fully redeemed/);   // usage limit 1

  r = await owner.put(`/api/admin/coupons/${cid}`, { ...r.data.coupon, usage_limit: '', expires_on: '2020-01-01' });
  assert.equal(r.status, 200);
  q = await pub.post('/api/quote', b.body); assert.match(q.data.quote.coupon_error, /expired/);
  r = await owner.put(`/api/admin/coupons/${cid}`, { ...r.data.coupon, expires_on: '2099-01-01', is_active: false });
  q = await pub.post('/api/quote', b.body); assert.match(q.data.quote.coupon_error, /Invalid/);
  assert.equal((await owner.del(`/api/admin/coupons/${cid}`)).status, 200);

  // settings: WhatsApp number and temporary closure
  r = await owner.put('/api/admin/settings/whatsapp', { order_number: '9876543210', support_number: '9110062453' });
  assert.equal(r.status, 200); assert.equal(r.data.settings.whatsapp.order_number, '919876543210');
  const c = await H.orderPayload(pub, { name: 'Masala Dosa', phone: nextPhone() });
  const o = await pub.post('/api/orders', c.body);
  assert.ok(o.data.whatsapp_url.startsWith('https://wa.me/919876543210?text='));
  await owner.put('/api/admin/settings/whatsapp', { order_number: '919110062453', support_number: '919110062453' });
  assert.equal((await owner.put('/api/admin/settings/whatsapp', { order_number: 'abc', support_number: '1' })).status, 400);
  assert.equal((await owner.put('/api/admin/settings/nonsense', {})).status, 404);
  assert.equal((await owner.put('/api/admin/settings/payment', { cod_enabled: true, upi_whatsapp_enabled: true, upi_id: 'bhookzy@upi' })).status, 200);
  assert.ok(!JSON.stringify((await pub.get('/api/menu')).data).includes('bhookzy@upi'));
  assert.equal((await owner.put('/api/admin/settings/branding', { logo_url: 'javascript:alert(1)', hero_title: 'Hi there', hero_bullets: [], hero_image: '', banner_enabled: false, banner_text: '' })).status, 400);

  // store on/close toggle
  r = await owner.patch('/api/admin/store-status', { open: false, closed_message: 'Closed for maintenance' });
  assert.equal(r.status, 200); assert.equal(r.data.store.open, false);
  let menu = (await pub.get('/api/menu')).data;
  assert.equal(menu.settings.service.temporarily_closed, true);
  assert.equal(menu.restaurants.every((x) => !x.open_now && !x.orderable), true);
  assert.equal((await pub.post('/api/orders', (await H.orderPayload(pub, { name: 'Masala Dosa', phone: nextPhone() })).body)).status, 409);
  r = await owner.patch('/api/admin/store-status', { open: true });
  assert.equal(r.status, 200); assert.equal(r.data.store.open, true);
  menu = (await pub.get('/api/menu')).data;
  assert.equal(menu.settings.service.temporarily_closed, false);
  assert.equal(menu.restaurants.every((x) => x.open_now && x.orderable), true);
});

test('zones: charge/threshold per area are honoured', async () => {
  const zs = (await owner.get('/api/admin/zones')).data.zones;
  const z = zs[1];
  await owner.put(`/api/admin/zones/${z.id}`, { ...z, delivery_charge: 40, free_delivery_threshold: 500 });
  const p = await H.orderPayload(pub, { name: 'Creamy Malai Soya Chaap' });
  const q = await pub.post('/api/quote', { ...p.body, zone_id: z.id });
  assert.equal(q.data.quote.delivery_fee, 40);
  await owner.put(`/api/admin/zones/${z.id}`, { ...z });
});

test('customers, reviews moderation', async () => {
  const cs = (await owner.get('/api/admin/customers?q=98765')).data;
  assert.ok(cs.total >= 0);
  const all = (await owner.get('/api/admin/customers')).data;
  assert.ok(all.customers.length > 0 && all.customers[0].phone);
  const d = (await owner.get(`/api/admin/customers/${all.customers[0].id}`)).data;
  assert.ok(Array.isArray(d.orders));
  await pub.post('/api/reviews', { customer_name: 'Tester', rating: 4, comment: 'Nice' });
  const pending = (await owner.get('/api/admin/reviews?status=pending')).data.reviews;
  assert.equal(pending.length, 1);
  await owner.patch(`/api/admin/reviews/${pending[0].id}`, { status: 'approved' });
  assert.ok((await pub.get('/api/menu')).data.reviews.some((r) => r.customer_name === 'Tester'));
});

// ------------------------------------------------------------------ roles
test('restaurant manager is confined to their restaurant and cannot reach owner-only areas', async () => {
  const menu = (await pub.get('/api/menu')).data;
  const mp = menu.restaurants.find((r) => r.slug === 'momos-point'); const cdh = menu.restaurants.find((r) => r.slug === 'chaap-di-hatti');
  let r = await owner.post('/api/admin/team', { email: 'mgr@bhookzy.test', full_name: 'Momo Manager', password: 'Manager-Pass-12345', role: 'manager', restaurant_ids: [mp.id] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await owner.post('/api/admin/team', { email: 'm2@bhookzy.test', full_name: 'No Scope', password: 'Manager-Pass-12345', role: 'manager', restaurant_ids: [] })).status, 400);
  const mgr = await H.adminClient(S.base, 'mgr@bhookzy.test', 'Manager-Pass-12345');

  await place({ name: 'Veg Steam Momos' });                 // Momo's Point
  const other = await place({ name: 'Creamy Malai Soya Chaap' });   // Chaap Di Hatti

  const orders = (await mgr.get('/api/admin/orders')).data;
  assert.ok(orders.total >= 1 && orders.rows.every((o) => o.restaurant_id === mp.id), 'manager sees only own restaurant orders');
  assert.equal((await mgr.get(`/api/admin/orders/${other.id}`)).status, 404);
  assert.equal((await mgr.patch(`/api/admin/orders/${other.id}/status`, { to: 'confirmed' })).status, 404);
  assert.equal((await mgr.patch(`/api/admin/orders/${other.id}/payment`, { status: 'paid' })).status, 404);
  assert.equal((await mgr.get(`/api/admin/orders?restaurant_id=${cdh.id}`)).status, 403);
  assert.equal((await mgr.get(`/api/admin/dashboard?restaurant_id=${cdh.id}`)).status, 403);
  const dash = (await mgr.get('/api/admin/dashboard?range=today')).data;
  assert.ok(dash.by_restaurant.every((x) => x.restaurant_id === mp.id), 'no other restaurant finances');
  assert.ok(dash.summary.gross_order_value < (await owner.get('/api/admin/dashboard?range=today')).data.summary.gross_order_value);

  assert.deepEqual((await mgr.get('/api/admin/restaurants')).data.restaurants.map((x) => x.id), [mp.id]);
  assert.equal((await mgr.get(`/api/admin/restaurants/${cdh.id}`)).status, 403);
  assert.equal((await mgr.get(`/api/admin/menu/products?restaurant_id=${cdh.id}`)).status, 403);
  const cdhProduct = menu.products.find((p) => p.restaurant_id === cdh.id);
  assert.equal((await mgr.patch(`/api/admin/menu/products/${cdhProduct.id}/quick`, { is_active: false })).status, 403);
  assert.equal((await mgr.del(`/api/admin/menu/products/${cdhProduct.id}`)).status, 403);
  const own = menu.products.find((p) => p.restaurant_id === mp.id);
  assert.equal((await mgr.patch(`/api/admin/menu/products/${own.id}/quick`, { in_stock: true })).status, 200);

  for (const path of ['/api/admin/coupons', '/api/admin/zones', '/api/admin/settings', '/api/admin/customers', '/api/admin/team', '/api/admin/reviews', '/api/admin/activity']) {
    assert.equal((await mgr.get(path)).status, 403, path);
  }
  assert.equal((await mgr.post('/api/admin/restaurants', { name: 'Hack' })).status, 403);
  assert.equal((await mgr.put(`/api/admin/restaurants/${mp.id}`, { name: 'Hack' })).status, 403);
  assert.equal((await mgr.patch('/api/admin/store-status', { open: false })).status, 403);
  const exp = await mgr.get('/api/admin/reports/export?type=orders&format=csv&range=today');
  assert.equal(exp.status, 200); assert.ok(!exp.data.includes('Chaap Di Hatti'), 'export is scoped too');

  // deactivated users lose access immediately
  const id = (await H.db.query(`SELECT id FROM users WHERE email = 'mgr@bhookzy.test'`)).rows[0].id;
  assert.equal((await owner.patch(`/api/admin/team/${id}`, { is_active: false })).status, 200);
  assert.equal((await mgr.get('/api/admin/orders')).status, 401);
  // the last owner can't be removed / self-deactivate
  const me = (await owner.get('/api/admin/auth/me')).data.user;
  assert.equal((await owner.patch(`/api/admin/team/${me.id}`, { is_active: false })).status, 403);
});

test('audit log records admin actions', async () => {
  const a = (await owner.get('/api/admin/activity')).data.activity;
  assert.ok(a.some((x) => x.action === 'order_status') && a.some((x) => x.action === 'product_create'));
});

test('admin setup lock, forgot-password recovery, UPI verification flow, and restaurant maps/contacts', async () => {
  // Setup is locked because an admin already exists
  assert.equal((await H.client(S.base).get('/api/admin/auth/setup-status')).data.needs_setup, false);
  assert.equal((await H.client(S.base).post('/api/admin/auth/setup', { full_name: 'Hacker', email: 'hack@bhookzy.test', password: 'HackPass1234', recovery_key: 'mysecret1' })).status, 403);

  // Recovery key + forgot password
  assert.equal((await owner.post('/api/admin/auth/recovery-key', { current_password: 'Bhookzy-Test-2026', recovery_key: 'RecoverKey99' })).status, 200);
  assert.equal((await H.client(S.base).post('/api/admin/auth/forgot-password', { email: 'owner@bhookzy.test', recovery_key: 'WrongKey', new_password: 'NewOwnerPass123' })).status, 401);
  assert.equal((await H.client(S.base).post('/api/admin/auth/forgot-password', { email: 'owner@bhookzy.test', recovery_key: 'RecoverKey99', new_password: 'NewOwnerPass123' })).status, 200);
  owner = await H.adminClient(S.base, 'owner@bhookzy.test', 'NewOwnerPass123');

  // Restaurant contact numbers & Google Maps link
  const rests = (await owner.get('/api/admin/restaurants')).data.restaurants;
  const r0 = rests[0];
  let ur = await owner.put(`/api/admin/restaurants/${r0.id}`, { ...r0, contact_numbers: ['9110062453', '9876543210'], maps_url: 'https://maps.google.com/?q=Kanke+Road+Ranchi' });
  assert.equal(ur.status, 200);
  const pubRest = (await pub.get('/api/menu')).data.restaurants.find((x) => x.id === r0.id);
  assert.deepEqual(pubRest.contact_numbers, ['9110062453', '9876543210']);
  assert.equal(pubRest.maps_url, 'https://maps.google.com/?q=Kanke+Road+Ranchi');

  // UPI order: returns QR & 9110062453, blocks confirmation until payment is verified, then auto-confirms
  const upiOrdPayload = await H.orderPayload(pub, { name: 'Veg Steam Momos', payment: 'upi_whatsapp', phone: nextPhone() });
  const upiRes = await pub.post('/api/orders', upiOrdPayload.body);
  assert.equal(upiRes.status, 201);
  assert.equal(upiRes.data.upi.number, '9110062453');
  assert.ok(upiRes.data.upi.qr_data_url.startsWith('data:image/png;base64,'));
  const upiOid = (await H.db.query('SELECT id FROM orders WHERE order_code = $1', [upiRes.data.order.order_id])).rows[0].id;
  assert.equal((await owner.patch(`/api/admin/orders/${upiOid}/status`, { to: 'confirmed' })).status, 409);

  const proof = await pub.post(`/api/orders/${upiRes.data.order.order_id}/payment-proof`, { transaction_ref: 'UTR412345678901', token: upiRes.data.tracking_token });
  assert.equal(proof.status, 200); assert.equal(proof.data.payment.status, 'verification_pending');

  const pays = (await owner.get('/api/admin/payments?status=verification_pending')).data;
  assert.ok(pays.rows.some((x) => x.order_id === upiOid && x.reference === 'UTR412345678901'));

  const ver = await owner.patch(`/api/admin/payments/${upiOid}/verify`, { action: 'approve' });
  assert.equal(ver.status, 200);
  assert.equal(ver.data.order.payment_status, 'verified');
  assert.equal(ver.data.order.status, 'confirmed');
});
