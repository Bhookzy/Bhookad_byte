'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateDeliverySplit, computeWalletSummary, haversineKm } = require('../server/lib/partnerLedger');

test('exact 75% / 25% delivery charge split on ₹30, ₹40, ₹50', () => {
  const s30 = calculateDeliverySplit(30, 75);
  assert.equal(s30.delivery_charge, 30);
  assert.equal(s30.partner_earning, 22.5);
  assert.equal(s30.company_share, 7.5);
  assert.equal(s30.partner_earning + s30.company_share, 30);

  const s40 = calculateDeliverySplit(40, 75);
  assert.equal(s40.partner_earning, 30);
  assert.equal(s40.company_share, 10);

  const s50 = calculateDeliverySplit(50, 75);
  assert.equal(s50.partner_earning, 37.5);
  assert.equal(s50.company_share, 12.5);
});

test('free delivery (₹0) does not invent earnings unless separate incentive configured', () => {
  const freeDefault = calculateDeliverySplit(0, 75, 0);
  assert.equal(freeDefault.delivery_charge, 0);
  assert.equal(freeDefault.partner_earning, 0);
  assert.equal(freeDefault.company_share, 0);
  assert.equal(freeDefault.free_delivery_incentive, 0);
  assert.equal(freeDefault.total_partner_credit, 0);

  const freeIncentive = calculateDeliverySplit(0, 75, 15);
  assert.equal(freeIncentive.partner_earning, 0);
  assert.equal(freeIncentive.free_delivery_incentive, 15);
  assert.equal(freeIncentive.total_partner_credit, 15);
});

test('configurable commission rates (e.g. 80/20 or 70/30) calculate without rounding drift', () => {
  const s80 = calculateDeliverySplit(35, 80);
  assert.equal(s80.partner_earning, 28);
  assert.equal(s80.company_share, 7);

  const sOdd = calculateDeliverySplit(29, 75);
  assert.equal(sOdd.partner_earning, 21.75);
  assert.equal(sOdd.company_share, 7.25);
});

test('₹700 minimum withdrawal threshold enforcement', () => {
  const below = computeWalletSummary({ totalCredits: 699.5, pendingHolds: 0, paidWithdrawals: 0, minWithdrawal: 700 });
  assert.equal(below.available_balance, 699.5);
  assert.equal(below.can_withdraw, false);
  assert.equal(below.withdrawable_balance, 0);
  assert.equal(below.shortfall_to_withdraw, 0.5);

  const exact = computeWalletSummary({ totalCredits: 700, pendingHolds: 0, paidWithdrawals: 0, minWithdrawal: 700 });
  assert.equal(exact.can_withdraw, true);
  assert.equal(exact.withdrawable_balance, 700);
  assert.equal(exact.shortfall_to_withdraw, 0);

  // Pending hold reduces available balance below ₹700 and locks new withdrawals
  const held = computeWalletSummary({ totalCredits: 1200, pendingHolds: 600, paidWithdrawals: 0, minWithdrawal: 700 });
  assert.equal(held.available_balance, 600);
  assert.equal(held.can_withdraw, false);
  assert.equal(held.withdrawable_balance, 0);
});

test('Haversine distance computes realistic km and returns null when coords are absent', () => {
  const dist = haversineKm(23.3894, 85.3312, 23.3665, 85.3237); // Morabadi -> Main Road, Ranchi (~2.7 km)
  assert.ok(dist > 2 && dist < 4, `Expected ~2.66 km, got ${dist}`);
  assert.equal(haversineKm(null, 85.3, 23.3, 85.3), null);
});
