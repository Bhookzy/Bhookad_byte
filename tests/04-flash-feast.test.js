'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let S; let owner; let pub; let cust;
before(async () => {
  await H.resetDb();
  S = await H.startServer();
  await H.createAdmin({ email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026', name: 'Owner', role: 'owner' });
  owner = await H.adminClient(S.base, 'owner@bhookzy.test', 'Bhookzy-Test-2026');
  pub = H.client(S.base);
  cust = await H.customerClient(S.base, { name: 'Riya Gupta', email: 'riya@bhookzy.test', phone: '9866661111' });
});
after(async () => { await S.close(); });

test('unprepared cancelled order does NOT become eligible for Hot Deal', async () => {
  const { body } = await H.orderPayload(cust, { name: 'Crispy Veg Classic Burger', qty: 1, phone: '9866661111' });
  const ord = await cust.post('/api/orders', body);
  assert.equal(ord.status, 201);
  const code = ord.data.order.order_id;

  const canc = await cust.post(`/api/account/orders/${code}/cancel`, { reason: 'Changed my mind early' });
  assert.equal(canc.status, 200);
  assert.equal(canc.data.is_eligible_hot_deal, false);

  const ff = await owner.get('/api/admin/flash-feast');
  const co = ff.data.cancelled_orders.items.find((x) => x.order_code === code);
  assert.ok(co);
  assert.equal(co.is_prepared, false);
  assert.equal(co.is_eligible_hot_deal, false);
  assert.equal(co.owner_decision, 'INELIGIBLE');
});

test('prepared cancelled order -> eligible -> published as Hot Deal -> purchased atomically -> SOLD_OUT', async () => {
  const { body } = await H.orderPayload(cust, { name: 'Creamy Malai Soya Chaap', qty: 2, phone: '9866661111' });
  const ord = await cust.post('/api/orders', body);
  assert.equal(ord.status, 201);
  const code = ord.data.order.order_id;
  const oid = (await H.db.query('SELECT id FROM orders WHERE order_code = $1', [code])).rows[0].id;

  await owner.patch(`/api/admin/orders/${oid}/status`, { to: 'confirmed' });
  await owner.patch(`/api/admin/orders/${oid}/status`, { to: 'preparing' });

  const canc = await cust.post(`/api/account/orders/${code}/cancel`, { reason: 'Emergency came up' });
  assert.equal(canc.status, 200);
  assert.equal(canc.data.is_eligible_hot_deal, true);

  let ff = await owner.get('/api/admin/flash-feast');
  const co = ff.data.cancelled_orders.items.find((x) => x.order_code === code);
  assert.ok(co && co.is_eligible_hot_deal && co.owner_decision === 'PENDING');

  // Cannot publish without safety confirmation
  const badSafety = await owner.post(`/api/admin/flash-feast/cancelled-orders/${co.id}/hot-deal`, {
    discount_percent: 70, duration_hours: 1, qty: 2, safety_confirmed: false,
  });
  assert.equal(badSafety.status, 400);

  // Valid publish at 70% OFF for 1 hour
  const pubRes = await owner.post(`/api/admin/flash-feast/cancelled-orders/${co.id}/hot-deal`, {
    discount_percent: 70, duration_hours: 1, qty: 2, safety_confirmed: true,
  });
  assert.equal(pubRes.status, 201);
  const deal = pubRes.data.deal;
  assert.equal(deal.status, 'ACTIVE');
  assert.equal(deal.available_qty, 2);
  assert.ok(deal.discounted_price < deal.original_price && deal.discounted_price > 0);

  // Customer endpoint hides original cancelled order ID, customer info, and cancel reason
  const listRes = await pub.get('/api/hot-deals');
  assert.equal(listRes.status, 200);
  const publicDeal = listRes.data.hot_deals.find((x) => x.id === deal.id);
  assert.ok(publicDeal);
  assert.ok(!('original_order_id' in publicDeal));
  assert.ok(!('cancel_reason' in publicDeal));

  // Buyer grabs 2 portions atomically -> deal becomes SOLD_OUT and next buyer gets 409
  const buyer = H.client(S.base);
  const menu = (await buyer.get('/api/menu')).data;
  const ordDeal = await buyer.post(`/api/hot-deals/${deal.id}/order`, {
    qty: 2,
    zone_id: menu.zones[0].id,
    payment_method: 'cod',
    customer: { name: 'Aman Verma', phone: '9877771111' },
    address: { tag: 'Home', house: 'Flat 22, Kanke Road' },
    idempotency_key: H.key(),
  });
  assert.equal(ordDeal.status, 201);
  assert.equal(ordDeal.data.hot_deal.available_qty, 0);
  assert.equal(ordDeal.data.hot_deal.status, 'SOLD_OUT');
  assert.notEqual(ordDeal.data.order.order_id, code);

  const oversell = await buyer.post(`/api/hot-deals/${deal.id}/order`, {
    qty: 1,
    zone_id: menu.zones[0].id,
    payment_method: 'cod',
    customer: { name: 'Late Buyer', phone: '9877772222' },
    address: { tag: 'Home', house: 'Flat 33, Kanke Road' },
    idempotency_key: H.key(),
  });
  assert.equal(oversell.status, 409);

  // Verify admin accounting & wastage saved
  ff = await owner.get('/api/admin/flash-feast');
  assert.ok(ff.data.overview.food_saved_qty >= 2);
  assert.ok(ff.data.overview.hot_deal_revenue > 0);
});
