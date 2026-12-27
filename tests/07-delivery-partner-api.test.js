'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { db, resetDb, startServer, client, adminClient, createAdmin } = require('./helpers');

let srv;
let imgBuf;

before(async () => {
  imgBuf = await sharp({
    create: { width: 80, height: 80, channels: 3, background: { r: 220, g: 120, b: 40 } },
  }).jpeg().toBuffer();

  await resetDb();
  await createAdmin({ email: 'owner@bhookzy.test', password: 'Bhookzy-Test-2026', name: 'Owner', role: 'owner' });
  srv = await startServer();
});

after(async () => {
  if (srv) await srv.close();
  await db.close();
});

function docBlob() {
  return new Blob([imgBuf], { type: 'image/jpeg' });
}

test('conditional registration: Bicycle skips DL/RC while Other requires DL + RC', async () => {
  const bikeForm = new FormData();
  bikeForm.set('full_name', 'Raju Cycle');
  bikeForm.set('phone', '9800112201');
  bikeForm.set('email', 'raju.cycle@bhookzy.test');
  bikeForm.set('password', 'CycleRider123');
  bikeForm.set('address', 'Station Road Sector 2 Ranchi');
  bikeForm.set('city', 'Ranchi');
  bikeForm.set('pin_code', '834001');
  bikeForm.set('emergency_contact', '9800112202');
  bikeForm.set('vehicle_category', 'bicycle');
  bikeForm.set('vehicle_type', 'Bicycle');
  bikeForm.set('aadhaar_number', '445566778801');
  bikeForm.set('pan_number', 'ABCDE1234F');
  bikeForm.set('bank_account_holder', 'Raju Cycle');
  bikeForm.set('bank_account_number', '12345678901');
  bikeForm.set('bank_ifsc', 'SBIN0001234');
  bikeForm.set('terms_accepted', 'true');
  bikeForm.set('photo', docBlob(), 'photo.jpg');
  bikeForm.set('aadhaar', docBlob(), 'aadhaar.jpg');
  bikeForm.set('pan', docBlob(), 'pan.jpg');

  const cCycle = client(srv.base);
  const resCycle = await cCycle.post('/api/partner/register', bikeForm);
  assert.equal(resCycle.status, 201);
  assert.equal(resCycle.data.partner.vehicle_category, 'bicycle');
  assert.equal(resCycle.data.partner.vehicle_number, null);
  assert.equal(resCycle.data.partner.dl_number, null);

  // Other vehicle without DL/RC must be rejected cleanly
  const motoMissing = new FormData();
  motoMissing.set('full_name', 'Amit Bike');
  motoMissing.set('phone', '9800112203');
  motoMissing.set('email', 'amit.bike@bhookzy.test');
  motoMissing.set('password', 'MotoRider123');
  motoMissing.set('address', 'Lalpur Chowk Ranchi');
  motoMissing.set('city', 'Ranchi');
  motoMissing.set('pin_code', '834002');
  motoMissing.set('emergency_contact', '9800112204');
  motoMissing.set('vehicle_category', 'other');
  motoMissing.set('vehicle_type', 'Bike');
  motoMissing.set('aadhaar_number', '445566778802');
  motoMissing.set('pan_number', 'FGHIJ5678K');
  motoMissing.set('bank_account_holder', 'Amit Bike');
  motoMissing.set('bank_account_number', '98765432101');
  motoMissing.set('bank_ifsc', 'SBIN0001234');
  motoMissing.set('terms_accepted', 'true');
  motoMissing.set('photo', docBlob(), 'photo.jpg');
  motoMissing.set('aadhaar', docBlob(), 'aadhaar.jpg');
  motoMissing.set('pan', docBlob(), 'pan.jpg');

  const resFail = await client(srv.base).post('/api/partner/register', motoMissing);
  assert.equal(resFail.status, 400);
});

test('admin doc correction request, bank verify, 6-stage delivery, 75/25 ledger & ₹700 withdrawal gate', async () => {
  const admin = await adminClient(srv.base);
  const partnersRes = await admin.get('/api/admin/partners');
  const partnerId = partnersRes.data.rows[0].id;

  // Request correction then partner resubmits, then Admin approves & verifies bank
  const corrRes = await admin.post(`/api/admin/partners/${partnerId}/status`, { status: 'correction_requested', reason: 'Re-upload clearer PAN' });
  assert.equal(corrRes.status, 200);
  assert.equal(corrRes.data.partner.status, 'correction_requested');

  const bankRes = await admin.patch(`/api/admin/partners/${partnerId}/bank-verify`, { bank_verified: true });
  assert.equal(bankRes.status, 200);
  assert.equal(bankRes.data.bank_verified, true);

  const approveRes = await admin.post(`/api/admin/partners/${partnerId}/status`, { status: 'approved' });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.partner.status, 'approved');

  // Sign in as approved partner
  const rider = client(srv.base);
  const loginRes = await rider.post('/api/partner/login', { identifier: '9800112201', password: 'CycleRider123' });
  assert.equal(loginRes.status, 200);
  await rider.post('/api/partner/online', { is_online: true });

  // Place a confirmed test order directly with ₹30 delivery_fee via SQL + advance through workflow
  const restId = (await db.query('SELECT id FROM restaurants LIMIT 1')).rows[0].id;
  const ord = (await db.query(
    `INSERT INTO orders (
       order_code, tracking_token, restaurant_id, restaurant_name, customer_name, customer_phone,
       address_house, address_area, subtotal, delivery_fee, total, payment_method, status, delivery_stage
     ) VALUES ('BKZDP1001', 'tok1001', $1, 'Test Kitchen', 'Cust A', '9999999991', 'H-12', 'Morabadi', 200, 30, 230, 'cod', 'confirmed', 'unassigned')
     RETURNING id`,
    [restId],
  )).rows[0];
  await db.query(`INSERT INTO payments (order_id, method, status, amount_due) VALUES ($1, 'cod', 'pending', 230)`, [ord.id]);

  // Accept order -> 6-stage updates
  const acc = await rider.post(`/api/partner/orders/${ord.id}/accept`, {});
  assert.equal(acc.status, 200);
  assert.equal(acc.data.partner_earning, 22.5);

  for (const st of ['reached_pickup', 'picked_up', 'out_for_delivery', 'delivered']) {
    const step = await rider.post(`/api/partner/deliveries/${ord.id}/stage`, { stage: st, collect_cod: true });
    assert.equal(step.status, 200);
  }

  const dash = await rider.get('/api/partner/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.wallet.total_earnings, 22.5);
  assert.equal(dash.data.wallet.can_withdraw, false);
  assert.equal(dash.data.wallet.withdrawable_balance, 0);

  // Below ₹700 withdrawal MUST fail cleanly
  const badWd = await rider.post('/api/partner/withdrawals', { amount: 20, payout_method: 'bank' });
  assert.equal(badWd.status, 400);

  // Add adjustment to push balance >= ₹700 and withdraw
  await db.query(`INSERT INTO partner_ledger (partner_id, entry_type, partner_amount, note) VALUES ($1, 'adjustment', 680, 'Bonus top-up')`, [partnerId]);
  const okWd = await rider.post('/api/partner/withdrawals', { amount: 700, payout_method: 'bank' });
  assert.equal(okWd.status, 201);
  assert.equal(okWd.data.withdrawal.status, 'pending');

  const approveWd = await admin.patch(`/api/admin/partners/withdrawals/${okWd.data.withdrawal.id}`, { status: 'approved' });
  assert.equal(approveWd.status, 200);
  assert.equal(approveWd.data.withdrawal.status, 'approved');

  const paidWd = await admin.patch(`/api/admin/partners/withdrawals/${okWd.data.withdrawal.id}`, { status: 'paid', transaction_ref: 'UTR123456' });
  assert.equal(paidWd.status, 200);
  assert.equal(paidWd.data.withdrawal.status, 'paid');
});
