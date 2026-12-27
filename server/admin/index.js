'use strict';
const express = require('express');
const { attachAdmin, requireAdmin, originCheck } = require('../middleware/auth');

const router = express.Router();

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(attachAdmin);
router.use(originCheck);
router.use('/auth', require('./auth'));

// everything below needs a signed-in admin (role/scope rules are enforced inside each router)
router.use(requireAdmin);
router.use('/dashboard', require('./dashboard'));
router.use('/orders', require('./orders'));
router.use('/payments', require('./payments'));
router.use('/reports', require('./reports'));
router.use('/restaurants', require('./restaurants'));
router.use('/menu', require('./menu'));
router.use('/partners', require('./partners'));
router.use('/restaurant-partners', require('./restaurantPartners'));
router.use('/flash-feast', require('./flashFeast'));
router.use('/segments', require('./segments'));
router.use('/', require('./business'));    // owner-only: coupons, zones, settings, customers, reviews, team

module.exports = router;
