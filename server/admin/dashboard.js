'use strict';
const express = require('express');
const { asyncH } = require('../lib/util');
const A = require('../lib/analytics');
const { assertRestaurantAccess } = require('../middleware/auth');
const { computeSegmentComparison } = require('./segments');

const router = express.Router();

router.get('/', asyncH(async (req, res) => {
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const restaurantId = q.restaurant_id ? Number(q.restaurant_id) : null;
  if (restaurantId) assertRestaurantAccess(req, restaurantId);
  const gran = ['day', 'week', 'month'].includes(q.granularity) ? q.granularity : 'day';
  const opts = { restaurantId, from: range.from, to: range.to };

  const [summary, overview, customers, live, fixed, sales, mix, top, perRestaurant, segmentComparison] = await Promise.all([
    A.summary(req.scope, opts), A.overviewStats(req.scope, restaurantId), A.customerStats(req.scope, restaurantId), A.statusSnapshot(req.scope, restaurantId),
    A.fixedTotals(req.scope, restaurantId), A.series(req.scope, { ...opts, granularity: gran }),
    A.paymentMix(req.scope, opts), A.topProducts(req.scope, opts), A.byRestaurant(req.scope, opts),
    req.scope.all ? computeSegmentComparison({ from: range.from, to: range.to }) : Promise.resolve(null),
  ]);
  res.json({ range, granularity: gran, summary, overview, customers, live, fixed, series: sales, payment_mix: mix, top_products: top, by_restaurant: perRestaurant, segment_comparison: segmentComparison });
}));

module.exports = router;
