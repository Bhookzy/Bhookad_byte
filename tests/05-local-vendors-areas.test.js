'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDb, startServer, client, customerClient, adminClient, createAdmin, key } = require('./helpers');

let srv;
before(async () => {
  await resetDb();
  await createAdmin({ email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026', name: 'Owner', role: 'owner' });
  srv = await startServer();
});
after(async () => {
  await srv.close();
  await db.close();
});

test('configurable Ranchi areas exist in public menu zones', async () => {
  const pub = client(srv.base);
  const res = await pub.get('/api/menu');
  assert.equal(res.status, 200);
  const names = (res.data.zones || []).map((z) => z.short_name);
  for (const area of ['Morabadi', 'Lalpur', 'Kanke Road', 'Harmu', 'Main Road', 'Doranda']) {
    assert.ok(names.includes(area), `Expected Ranchi area ${area} to exist in delivery zones`);
  }
});

test('street stall vendor registration (without FSSAI), admin approval, dish CRUD & order flow', async () => {
  const vendor = client(srv.base);
  const reg = await vendor.post('/api/restaurant-partner/register', {
    vendor_type: 'street_stall',
    food_scope: 'veg',
    restaurant_name: 'Morabadi Chaat Corner',
    owner_name: 'Ramesh Sahu',
    phone: '9876501122',
    email: 'chaat.stall@bhookzy.test',
    password: 'VendorPass123',
    city_area: 'Morabadi',
    service_areas: ['Morabadi', 'Lalpur'],
    address: 'Near Morabadi Maidan Gate 2, Ranchi',
    cuisine_text: 'Chaat, Golgappa, Tikki',
    terms_accepted: true,
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.partner.vendor_type, 'street_stall');
  assert.equal(reg.data.partner.status, 'pending');

  // Restaurant vendor_type still validates FSSAI if missing
  const badRest = await client(srv.base).post('/api/restaurant-partner/register', {
    vendor_type: 'restaurant',
    food_scope: 'veg',
    restaurant_name: 'Big Kitchen',
    owner_name: 'Suresh',
    phone: '9876501133',
    email: 'bigkitchen@bhookzy.test',
    password: 'VendorPass123',
    city_area: 'Lalpur',
    address: 'Main Road Lalpur, Ranchi',
    terms_accepted: true,
  });
  assert.equal(badRest.status, 400);

  // Admin inspects and approves vendor
  const owner = await adminClient(srv.base);
  const listRes = await owner.get('/api/admin/restaurant-partners?vendor_type=local');
  assert.equal(listRes.status, 200);
  const pending = listRes.data.rows.find((x) => x.id === reg.data.partner.id);
  assert.ok(pending);

  const approve = await owner.post(`/api/admin/restaurant-partners/${reg.data.partner.id}/status`, {
    status: 'approved',
    vendor_type: 'street_stall',
    food_scope: 'veg',
    city_area: 'Morabadi',
    service_areas: ['Morabadi', 'Lalpur'],
  });
  assert.equal(approve.status, 200);
  assert.ok(approve.data.restaurant_id);
  const restId = approve.data.restaurant_id;

  // Vendor adds category and ₹45 budget dish, edits price to ₹40
  const catRes = await vendor.post('/api/restaurant-partner/categories', { name: 'Chaat Specials' });
  assert.equal(catRes.status, 201);

  const dishForm = new FormData();
  dishForm.set('name', 'Aloo Tikki Chaat');
  dishForm.set('category_name', 'Chaat Specials');
  dishForm.set('price', '45');
  dishForm.set('mrp', '50');
  dishForm.set('food_type', 'veg');
  const dishAdd = await vendor.post('/api/restaurant-partner/dishes', dishForm);
  assert.equal(dishAdd.status, 201);
  const pid = dishAdd.data.dish.id;

  const editForm = new FormData();
  editForm.set('name', 'Aloo Tikki Dahi Chaat');
  editForm.set('category_name', 'Chaat Specials');
  editForm.set('price', '40');
  editForm.set('mrp', '50');
  editForm.set('food_type', 'veg');
  const dishEdit = await vendor.put(`/api/restaurant-partner/dishes/${pid}`, editForm);
  assert.equal(dishEdit.status, 200);

  // Public menu exposes local vendor with service_areas & updated budget dish
  const pubMenu = (await client(srv.base).get('/api/menu')).data;
  const pubVendor = pubMenu.restaurants.find((r) => r.id === restId);
  assert.ok(pubVendor);
  assert.equal(pubVendor.vendor_type, 'street_stall');
  assert.deepEqual(pubVendor.service_areas, ['Morabadi', 'Lalpur']);
  const pubDish = pubMenu.products.find((p) => p.id === pid);
  assert.ok(pubDish);
  assert.equal(pubDish.variants[0].price, 40);

  // Customer places real order from the approved Local Street Stall
  const cust = await customerClient(srv.base);
  const orderRes = await cust.post('/api/orders', {
    restaurant_id: restId,
    zone_id: pubMenu.zones[0].id,
    payment_method: 'cod',
    items: [{ product_id: pid, variant_id: pubDish.variants[0].id, qty: 2, spice: '', addon_ids: [] }],
    customer: { name: 'Ankit Verma', phone: '9876543219' },
    address: { tag: 'Home', house: 'Flat 3B', area: 'Morabadi' },
    idempotency_key: key(),
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.data.order.bill.subtotal, 80);
});
