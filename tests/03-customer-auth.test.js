'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let S;
let owner;

before(async () => {
  await H.resetDb();
  await H.createAdmin({ email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026', name: 'Test Owner', role: 'owner' });
  S = await H.startServer();
  owner = await H.adminClient(S.base);
});

after(async () => {
  await S.close();
  await H.db.close();
});

test('protected routes reject anonymous requests with 401; branding is safe', async () => {
  const anon = H.client(S.base);
  const brand = await anon.get('/api/auth/branding');
  assert.equal(brand.status, 200);
  assert.ok(brand.data.business.name);
  assert.ok(!('products' in brand.data) && !('restaurants' in brand.data));
  assert.ok(!('admin' in brand.data), 'anonymous visitor must not see admin metadata');
  const ownerBrand = await owner.get('/api/auth/branding');
  assert.equal(ownerBrand.status, 200);
  assert.equal(ownerBrand.data.admin.role, 'owner');

  assert.equal((await anon.get('/api/menu')).status, 200, 'public menu loads without login');

  for (const path of ['/api/auth/me', '/api/account/profile', '/api/account/addresses', '/api/account/orders']) {
    const r = await anon.get(path);
    assert.equal(r.status, 401, `GET ${path} should be 401`);
  }
  for (const [method, path] of [
    ['patch', '/api/account/profile'],
    ['post', '/api/account/addresses'],
    ['post', '/api/account/orders/BKZ-123456/reorder'],
  ]) {
    const r = await anon[method](path, {});
    assert.equal(r.status, 401, `${method.toUpperCase()} ${path} should be 401`);
  }
  assert.equal((await anon.post('/api/orders/track', { order_id: 'BKZ-123456' })).status, 404);
});

test('signup validates inputs, hashes password with scrypt, sets HttpOnly SameSite=Strict cookie', async () => {
  const c = H.client(S.base);

  let r = await c.post('/api/auth/signup', { full_name: 'A', email: 'bad', phone: '123', password: 'short' });
  assert.equal(r.status, 400);

  r = await c.post('/api/auth/signup', { full_name: 'Ankit Sharma', email: 'ankit@bhookzy.test', phone: '9876543211', password: 'onlyletters' });
  assert.equal(r.status, 400);

  r = await c.post('/api/auth/signup', { full_name: 'Ankit Sharma', email: 'ankit@bhookzy.test', phone: '9876543211', password: 'UserPass123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.email, 'ankit@bhookzy.test');
  assert.equal(r.data.user.phone, '9876543211');
  assert.ok(!JSON.stringify(r.data).includes('password'));
  const cookie = r.setCookie.join(';');
  assert.match(cookie, /bkz_cust=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);

  const row = (await H.db.query(`SELECT kind, password_hash FROM users WHERE email = 'ankit@bhookzy.test'`)).rows[0];
  assert.equal(row.kind, 'customer');
  assert.ok(row.password_hash.startsWith('scrypt$'));

  // duplicate email or phone rejected
  const c2 = H.client(S.base);
  assert.equal((await c2.post('/api/auth/signup', { full_name: 'Other', email: 'ANKIT@bhookzy.test', phone: '9876543212', password: 'UserPass123' })).status, 409);
  assert.equal((await c2.post('/api/auth/signup', { full_name: 'Other', email: 'other@bhookzy.test', phone: '9876543211', password: 'UserPass123' })).status, 409);
});

test('login works with email or mobile; lockout, CSRF, and logout work', async () => {
  const c = H.client(S.base);

  // generic error on wrong password or unknown user
  let r = await c.post('/api/auth/login', { identifier: 'ankit@bhookzy.test', password: 'wrong-password' });
  assert.equal(r.status, 401);
  const msg1 = r.data.error.message;
  r = await c.post('/api/auth/login', { identifier: 'nobody@bhookzy.test', password: 'wrong-password' });
  assert.equal(r.status, 401);
  assert.equal(r.data.error.message, msg1);

  // login by mobile number
  r = await c.post('/api/auth/login', { identifier: '9876543211', password: 'UserPass123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.email, 'ankit@bhookzy.test');
  assert.equal((await c.get('/api/menu')).status, 200);

  // CSRF check
  const evil = H.client(S.base, { origin: 'https://evil.example' });
  await evil.raw('POST', '/api/auth/login', { identifier: 'ankit@bhookzy.test', password: 'UserPass123' }, { origin: S.base });
  assert.equal((await evil.patch('/api/account/profile', { full_name: 'Hacked', email: 'h@x.com', phone: '9876543211' })).status, 403);

  // logout destroys session
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await c.get('/api/menu')).status, 401);

  // brute force lockout
  const victim = await H.customerClient(S.base, { email: 'lockme@bhookzy.test', phone: '9876543219', password: 'LockPass123' });
  await victim.post('/api/auth/logout');
  for (let i = 0; i < 5; i++) {
    assert.equal((await c.post('/api/auth/login', { identifier: 'lockme@bhookzy.test', password: `bad-pass-${i}` })).status, 401);
  }
  assert.equal((await c.post('/api/auth/login', { identifier: 'lockme@bhookzy.test', password: 'LockPass123' })).status, 429);
  await H.db.query('DELETE FROM login_attempts');
});

test('profile update, password change, and saved delivery addresses CRUD', async () => {
  const c1 = await H.customerClient(S.base, { name: 'Priya Verma', email: 'priya@bhookzy.test', phone: '9811111111' });
  const c2 = await H.customerClient(S.base, { name: 'Rohan Das', email: 'rohan@bhookzy.test', phone: '9822222222' });

  // profile read & update
  let r = await c1.get('/api/account/profile');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.full_name, 'Priya Verma');

  r = await c1.patch('/api/account/profile', { full_name: 'Priya Singh', email: 'priya@bhookzy.test', phone: '9811111111' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.full_name, 'Priya Singh');

  // cannot steal another user's email/phone
  assert.equal((await c1.patch('/api/account/profile', { full_name: 'Priya Singh', email: 'rohan@bhookzy.test', phone: '9811111111' })).status, 409);

  // saved addresses CRUD + isolation
  const menu = (await c1.get('/api/menu')).data;
  const z1 = menu.zones[0].id;
  const a1 = await c1.post('/api/account/addresses', { label: 'Home', recipient_name: 'Priya Singh', phone: '9811111111', house: 'Flat 4B', zone_id: z1, landmark: 'Near Park' });
  assert.equal(a1.status, 201);
  assert.equal(a1.data.address.is_default, true);

  const a2 = await c1.post('/api/account/addresses', { label: 'Office', recipient_name: 'Priya Singh', phone: '9811111111', house: 'Floor 3, Tech Hub', zone_id: z1, is_default: true });
  assert.equal(a2.status, 201);
  assert.equal(a2.data.address.is_default, true);

  const list1 = (await c1.get('/api/account/addresses')).data.addresses;
  assert.equal(list1.length, 2);
  assert.equal(list1[0].id, a2.data.address.id);
  assert.equal(list1[1].is_default, false);

  // User 2 cannot read, update, set default, or delete User 1's address
  assert.equal((await c2.get('/api/account/addresses')).data.addresses.length, 0);
  assert.equal((await c2.put(`/api/account/addresses/${a1.data.address.id}`, { label: 'Home', recipient_name: 'Rohan', phone: '9822222222', house: 'Hack', zone_id: z1 })).status, 404);
  assert.equal((await c2.patch(`/api/account/addresses/${a1.data.address.id}/default`, {})).status, 404);
  assert.equal((await c2.del(`/api/account/addresses/${a1.data.address.id}`)).status, 404);

  // deleting default promotes remaining address
  assert.equal((await c1.del(`/api/account/addresses/${a2.data.address.id}`)).status, 200);
  const afterDel = (await c1.get('/api/account/addresses')).data.addresses;
  assert.equal(afterDel.length, 1);
  assert.equal(afterDel[0].is_default, true);

  // password change invalidates other sessions
  const secondDevice = H.client(S.base);
  assert.equal((await secondDevice.post('/api/auth/login', { identifier: 'priya@bhookzy.test', password: 'UserPass123' })).status, 200);
  assert.equal((await c1.post('/api/auth/change-password', { current_password: 'UserPass123', new_password: 'NewUserPass456' })).status, 200);
  assert.equal((await secondDevice.get('/api/auth/me')).status, 401);
  assert.equal((await c1.get('/api/auth/me')).status, 200);
});

test('user-linked orders: history, tracking, reorder, save_address, and cross-user isolation', async () => {
  const u1 = await H.customerClient(S.base, { name: 'Sonia', email: 'sonia@bhookzy.test', phone: '9833333333' });
  const u2 = await H.customerClient(S.base, { name: 'Vikram', email: 'vikram@bhookzy.test', phone: '9844444444' });

  const { body, product } = await H.orderPayload(u1, { name: 'Creamy Malai Soya Chaap', qty: 2, phone: '9833333333' });
  body.save_address = true;
  const placed = await u1.post('/api/orders', body);
  assert.equal(placed.status, 201);
  const code = placed.data.order.order_id;

  // Address was saved automatically
  const addrs = (await u1.get('/api/account/addresses')).data.addresses;
  assert.equal(addrs.length, 1);
  assert.equal(addrs[0].house, 'House 12, Morabadi');

  // Re-login on fresh client sees order history & active status
  const u1Fresh = H.client(S.base);
  await u1Fresh.post('/api/auth/login', { identifier: 'sonia@bhookzy.test', password: 'UserPass123' });
  let hist = await u1Fresh.get('/api/account/orders?filter=active');
  assert.equal(hist.status, 200);
  assert.equal(hist.data.orders.length, 1);
  assert.equal(hist.data.orders[0].order_id, code);
  assert.equal(hist.data.orders[0].is_active, true);

  // Admin advances status to delivered; user sees it move to past
  const oid = (await H.db.query('SELECT id FROM orders WHERE order_code = $1', [code])).rows[0].id;
  await owner.patch(`/api/admin/orders/${oid}/status`, { to: 'confirmed' });
  await owner.patch(`/api/admin/orders/${oid}/status`, { to: 'delivered' });

  assert.equal((await u1Fresh.get('/api/account/orders?filter=active')).data.orders.length, 0);
  const past = (await u1Fresh.get('/api/account/orders?filter=past')).data.orders;
  assert.equal(past.length, 1);
  assert.equal(past[0].status, 'delivered');

  // Reorder returns ready cart items
  const re = await u1Fresh.post(`/api/account/orders/${code}/reorder`, {});
  assert.equal(re.status, 200);
  assert.equal(re.data.restaurant_id, product.restaurant_id);
  assert.equal(re.data.items.length, 1);
  assert.equal(re.data.items[0].product_id, product.id);
  assert.equal(re.data.items[0].qty, 2);

  // Cross-user isolation: u2 cannot see, track, or reorder u1's order even with exact order_id & phone
  assert.equal((await u2.get('/api/account/orders')).data.orders.length, 0);
  assert.equal((await u2.get(`/api/account/orders/${code}`)).status, 404);
  assert.equal((await u2.post(`/api/account/orders/${code}/reorder`, {})).status, 404);
  assert.equal((await u2.post('/api/orders/track', { order_id: code, phone: '9833333333' })).status, 404);
  assert.equal((await u2.post('/api/orders/lookup', { orders: [{ order_id: code, token: placed.data.tracking_token }] })).data.orders.length, 0);
});

test('coupons can only be redeemed once per customer ID or mobile number', async () => {
  const u1 = await H.customerClient(S.base, { name: 'Karan', email: 'karan@bhookzy.test', phone: '9855551111' });
  const u2 = await H.customerClient(S.base, { name: 'Neha', email: 'neha@bhookzy.test', phone: '9855552222' });
  const guest = H.client(S.base);

  // 1. Signed-in customer u1 uses RANCHI20 once -> succeeds
  const first = await H.orderPayload(u1, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20', phone: '9855551111' });
  assert.equal((await u1.post('/api/orders', first.body)).status, 201);

  // 2. Same user ID cannot reuse RANCHI20 (even with a different delivery phone)
  const retrySameUserDiffPhone = await H.orderPayload(u1, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20', phone: '9855559999' });
  const qRetry = await u1.post('/api/quote', { ...retrySameUserDiffPhone.body, phone: '9855559999' });
  assert.match(qRetry.data.quote.coupon_error, /once per ID/i);
  const ordRetry = await u1.post('/api/orders', retrySameUserDiffPhone.body);
  assert.equal(ordRetry.status, 400);
  assert.equal(ordRetry.data.error.code, 'COUPON_INVALID');

  // 3. Logging out and trying as guest with u1's mobile number is also blocked
  const guestSamePhone = await H.orderPayload(guest, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20', phone: '9855551111' });
  const qGuest = await guest.post('/api/quote', { ...guestSamePhone.body, phone: '9855551111' });
  assert.match(qGuest.data.quote.coupon_error, /once per ID/i);
  const ordGuest = await guest.post('/api/orders', guestSamePhone.body);
  assert.equal(ordGuest.status, 400);
  assert.equal(ordGuest.data.error.code, 'COUPON_INVALID');

  // 4. Another customer ID u2 can still use RANCHI20 once, then is blocked on second use
  const u2First = await H.orderPayload(u2, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20', phone: '9855552222' });
  assert.equal((await u2.post('/api/orders', u2First.body)).status, 201);
  const u2Second = await H.orderPayload(u2, { name: 'Creamy Malai Soya Chaap', qty: 1, coupon: 'RANCHI20', phone: '9855552222' });
  assert.equal((await u2.post('/api/orders', u2Second.body)).status, 400);
});
