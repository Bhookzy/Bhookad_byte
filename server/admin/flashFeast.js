'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound } = require('../lib/util');
const { optText, id, bool } = require('../lib/schemas');
const { getSettings, saveGroup } = require('../lib/settings');
const { requireOwner, audit } = require('../middleware/auth');
const FF = require('../lib/flashFeast');

const router = express.Router();

const settingsSchema = z.object({
  enabled: bool,
  auto_popup: bool.default(true),
  require_admin_approval: bool,
  min_discount_pct: z.coerce.number().int().min(5).max(85),
  max_discount_pct: z.coerce.number().int().min(10).max(90),
  allowed_durations: z.array(z.coerce.number().int().refine((v) => v === 1 || v === 2)).min(1, 'Select at least one duration'),
  max_holding_hours: z.coerce.number().int().min(1).max(6),
}).refine((v) => v.min_discount_pct <= v.max_discount_pct, { message: 'Min discount cannot exceed max discount', path: ['min_discount_pct'] });

async function afterFFChange(req) {
  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
}

router.get('/', asyncH(async (req, res) => {
  await FF.syncExpiredHotDeals(db);
  const s = await getSettings({ fresh: true });
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim().toUpperCase();
  const restId = req.query.restaurant_id ? Number(req.query.restaurant_id) : null;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : null;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(5, parseInt(req.query.page_size, 10) || 15));
  const offset = (page - 1) * pageSize;

  const scopeClause = (col, params) => {
    if (!req.scope.all) {
      params.push(req.scope.restaurantIds);
      return ` AND ${col} = ANY($${params.length})`;
    }
    return '';
  };

  // Overview KPIs
  const ovP = [];
  const ovRestCo = restId ? (ovP.push(restId), ` AND co.restaurant_id = $${ovP.length}`) : '';
  const ovScopeCo = scopeClause('co.restaurant_id', ovP);
  const coStats = (await db.query(
    `SELECT count(*)::int AS total_cancelled,
            count(*) FILTER (WHERE co.is_eligible_hot_deal)::int AS eligible_cancelled,
            count(*) FILTER (WHERE co.is_eligible_hot_deal AND co.owner_decision = 'PENDING')::int AS awaiting_owner
       FROM cancelled_orders co WHERE TRUE ${ovRestCo} ${ovScopeCo}`,
    ovP,
  )).rows[0];

  const hdP = [];
  const hdRest = restId ? (hdP.push(restId), ` AND hd.restaurant_id = $${hdP.length}`) : '';
  const hdScope = scopeClause('hd.restaurant_id', hdP);
  const hdStats = (await db.query(
    `SELECT count(*) FILTER (WHERE hd.status = 'ACTIVE')::int AS active_deals,
            count(*) FILTER (WHERE hd.status = 'PENDING_APPROVAL')::int AS pending_approval,
            count(*) FILTER (WHERE hd.status = 'SOLD_OUT')::int AS sold_out_deals,
            count(*) FILTER (WHERE hd.status = 'EXPIRED')::int AS expired_deals,
            COALESCE(sum(hd.initial_qty - hd.available_qty), 0)::int AS claimed_portions
       FROM hot_deals hd WHERE TRUE ${hdRest} ${hdScope}`,
    hdP,
  )).rows[0];

  const ordP = [];
  const ordRest = restId ? (ordP.push(restId), ` AND o.restaurant_id = $${ordP.length}`) : '';
  const ordScope = scopeClause('o.restaurant_id', ordP);
  const ordStats = (await db.query(
    `SELECT count(*) FILTER (WHERE o.is_hot_deal_order AND o.status <> 'cancelled')::int AS hot_deal_orders,
            COALESCE(sum(o.food_saved_qty) FILTER (WHERE o.is_hot_deal_order AND o.status <> 'cancelled'), 0)::int AS food_saved_qty,
            COALESCE(sum(o.subtotal) FILTER (WHERE o.is_hot_deal_order AND o.status <> 'cancelled'), 0)::int AS hot_deal_revenue
       FROM orders o WHERE TRUE ${ordRest} ${ordScope}`,
    ordP,
  )).rows[0];

  // Filtered Hot Deals list (paginated)
  const dParams = [];
  let dWhere = 'TRUE' + scopeClause('hd.restaurant_id', dParams);
  if (restId) { dParams.push(restId); dWhere += ` AND hd.restaurant_id = $${dParams.length}`; }
  if (status && ['PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'SOLD_OUT', 'EXPIRED', 'REJECTED', 'DEACTIVATED'].includes(status)) {
    dParams.push(status); dWhere += ` AND hd.status = $${dParams.length}`;
  }
  if (q) {
    dParams.push(`%${q}%`);
    dWhere += ` AND (hd.deal_code ILIKE $${dParams.length} OR hd.food_name ILIKE $${dParams.length} OR hd.restaurant_name ILIKE $${dParams.length})`;
  }
  if (from) { dParams.push(from); dWhere += ` AND (hd.created_at AT TIME ZONE 'Asia/Kolkata')::date >= $${dParams.length}::date`; }
  if (to) { dParams.push(to); dWhere += ` AND (hd.created_at AT TIME ZONE 'Asia/Kolkata')::date <= $${dParams.length}::date`; }

  const dealsTotal = (await db.query(`SELECT count(*)::int AS n FROM hot_deals hd WHERE ${dWhere}`, dParams)).rows[0].n;
  const dealRows = (await db.query(
    `SELECT hd.*, co.order_code AS original_order_code, co.prep_status_at_cancel, co.cancelled_by,
            GREATEST(0, EXTRACT(EPOCH FROM (hd.expires_at - now())))::int AS seconds_left,
            (SELECT count(*)::int FROM orders o WHERE o.hot_deal_id = hd.id AND o.status <> 'cancelled') AS orders_count,
            (SELECT COALESCE(sum(o.subtotal), 0)::int FROM orders o WHERE o.hot_deal_id = hd.id AND o.status <> 'cancelled') AS revenue
       FROM hot_deals hd
       JOIN cancelled_orders co ON co.id = hd.cancelled_order_id
      WHERE ${dWhere}
      ORDER BY (hd.status = 'PENDING_APPROVAL') DESC, (hd.status = 'ACTIVE') DESC, hd.created_at DESC
      LIMIT $${dParams.length + 1} OFFSET $${dParams.length + 2}`,
    [...dParams, pageSize, offset],
  )).rows;

  // Filtered Cancelled Orders list (paginated same window)
  const cParams = [];
  let cWhere = 'TRUE' + scopeClause('co.restaurant_id', cParams);
  if (restId) { cParams.push(restId); cWhere += ` AND co.restaurant_id = $${cParams.length}`; }
  if (req.query.eligible === '1') cWhere += ` AND co.is_eligible_hot_deal = TRUE`;
  else if (req.query.eligible === '0') cWhere += ` AND co.is_eligible_hot_deal = FALSE`;
  if (q) {
    cParams.push(`%${q}%`);
    cWhere += ` AND (co.order_code ILIKE $${cParams.length} OR co.restaurant_name ILIKE $${cParams.length} OR co.items_snapshot::text ILIKE $${cParams.length})`;
  }
  if (from) { cParams.push(from); cWhere += ` AND (co.cancelled_at AT TIME ZONE 'Asia/Kolkata')::date >= $${cParams.length}::date`; }
  if (to) { cParams.push(to); cWhere += ` AND (co.cancelled_at AT TIME ZONE 'Asia/Kolkata')::date <= $${cParams.length}::date`; }

  const cancelledTotal = (await db.query(`SELECT count(*)::int AS n FROM cancelled_orders co WHERE ${cWhere}`, cParams)).rows[0].n;
  const cancelledRows = (await db.query(
    `SELECT co.*,
            (SELECT hd.deal_code FROM hot_deals hd WHERE hd.cancelled_order_id = co.id ORDER BY hd.id DESC LIMIT 1) AS linked_deal_code,
            (SELECT hd.status FROM hot_deals hd WHERE hd.cancelled_order_id = co.id ORDER BY hd.id DESC LIMIT 1) AS linked_deal_status
       FROM cancelled_orders co
      WHERE ${cWhere}
      ORDER BY (co.is_eligible_hot_deal AND co.owner_decision = 'PENDING') DESC, co.cancelled_at DESC
      LIMIT $${cParams.length + 1} OFFSET $${cParams.length + 2}`,
    [...cParams, pageSize, offset],
  )).rows;

  // Restaurant-wise performance report
  const rpParams = [];
  let rpWhere = 'r.is_active' + scopeClause('r.id', rpParams);
  const byRestaurant = (await db.query(
    `SELECT r.id AS restaurant_id, r.name AS restaurant_name,
            (SELECT count(*)::int FROM cancelled_orders co WHERE co.restaurant_id = r.id) AS cancelled_count,
            (SELECT count(*)::int FROM cancelled_orders co WHERE co.restaurant_id = r.id AND co.is_eligible_hot_deal) AS eligible_count,
            (SELECT count(*)::int FROM hot_deals hd WHERE hd.restaurant_id = r.id) AS deals_created,
            (SELECT count(*)::int FROM hot_deals hd WHERE hd.restaurant_id = r.id AND hd.status = 'ACTIVE') AS active_deals,
            (SELECT count(*)::int FROM hot_deals hd WHERE hd.restaurant_id = r.id AND hd.status = 'SOLD_OUT') AS sold_out_deals,
            (SELECT COALESCE(sum(o.food_saved_qty), 0)::int FROM orders o WHERE o.restaurant_id = r.id AND o.is_hot_deal_order AND o.status <> 'cancelled') AS portions_saved,
            (SELECT COALESCE(sum(o.subtotal), 0)::int FROM orders o WHERE o.restaurant_id = r.id AND o.is_hot_deal_order AND o.status <> 'cancelled') AS revenue
       FROM restaurants r
      WHERE ${rpWhere}
      ORDER BY revenue DESC, portions_saved DESC, r.id`,
    rpParams,
  )).rows;

  const nParams = [];
  let nWhere = `audience = 'admin'` + scopeClause('restaurant_id', nParams);
  const notifications = (await db.query(
    `SELECT id, restaurant_id, hot_deal_id, order_id, type, title, message, is_read, created_at
       FROM flash_feast_notifications WHERE ${nWhere}
      ORDER BY created_at DESC LIMIT 30`,
    nParams,
  )).rows;

  const restaurants = (await db.query(
    `SELECT id, name FROM restaurants WHERE is_active ${req.scope.all ? '' : 'AND id = ANY($1)'} ORDER BY sort_order, id`,
    req.scope.all ? [] : [req.scope.restaurantIds],
  )).rows;

  res.json({
    overview: {
      total_cancelled: coStats.total_cancelled,
      eligible_cancelled: coStats.eligible_cancelled,
      awaiting_owner: coStats.awaiting_owner,
      active_deals: hdStats.active_deals,
      pending_approval: hdStats.pending_approval,
      sold_out_deals: hdStats.sold_out_deals,
      expired_deals: hdStats.expired_deals,
      food_saved_qty: ordStats.food_saved_qty,
      hot_deal_orders: ordStats.hot_deal_orders,
      hot_deal_revenue: ordStats.hot_deal_revenue,
    },
    settings: s.flash_feast,
    hot_deals: { items: dealRows, total: dealsTotal, page, page_size: pageSize },
    cancelled_orders: { items: cancelledRows, total: cancelledTotal, page, page_size: pageSize },
    by_restaurant: byRestaurant,
    notifications,
    restaurants,
  });
}));

router.put('/settings', requireOwner, asyncH(async (req, res) => {
  const b = parse(settingsSchema, req.body);
  await saveGroup('flash_feast', b, req.admin.id);
  await afterFFChange(req);
  await audit(req, 'flash_feast_settings', 'settings', 'flash_feast', b);
  res.json({ ok: true, settings: (await getSettings({ fresh: true })).flash_feast });
}));

router.post('/cancelled-orders/:id/hot-deal', requireOwner, asyncH(async (req, res) => {
  const coId = parse(id, req.params.id);
  const b = parse(z.object({
    discount_percent: z.coerce.number().int().min(1).max(95),
    duration_hours: z.coerce.number().int().refine((v) => v === 1 || v === 2, 'Choose 1 Hour or 2 Hours'),
    qty: z.coerce.number().int().min(1).optional(),
    safety_confirmed: z.boolean(),
    safety_notes: optText(250),
  }), req.body);

  const deal = await FF.publishHotDeal({
    cancelledOrderId: coId,
    actorType: 'admin',
    adminId: req.admin.id,
    discountPercent: b.discount_percent,
    durationHours: b.duration_hours,
    qty: b.qty ?? null,
    safetyConfirmed: b.safety_confirmed,
    safetyNotes: b.safety_notes || '',
  });
  await afterFFChange(req);
  await audit(req, 'hot_deal_create_admin', 'hot_deal', deal.id, { deal_code: deal.deal_code, discount: deal.discount_percent });
  res.status(201).json({ deal });
}));

router.post('/cancelled-orders/:id/decline', requireOwner, asyncH(async (req, res) => {
  const coId = parse(id, req.params.id);
  const out = await FF.declineCancelledOrder({ cancelledOrderId: coId, decidedBy: `ADMIN-${req.admin.id}` });
  await audit(req, 'hot_deal_decline_admin', 'cancelled_order', coId);
  res.json(out);
}));

router.post('/hot-deals/:id/review', requireOwner, asyncH(async (req, res) => {
  const dealId = parse(id, req.params.id);
  const b = parse(z.object({
    action: z.enum(['approve', 'reject', 'deactivate']),
    reason: optText(240),
  }), req.body);
  const deal = await FF.adminReviewHotDeal({ dealId, action: b.action, reason: b.reason || '', adminId: req.admin.id });
  await afterFFChange(req);
  await audit(req, `hot_deal_${b.action}`, 'hot_deal', deal.id, { deal_code: deal.deal_code, reason: b.reason || null });
  res.json({ deal });
}));

router.post('/notifications/read', asyncH(async (req, res) => {
  await db.query(`UPDATE flash_feast_notifications SET is_read = TRUE WHERE audience = 'admin' AND NOT is_read`);
  res.json({ ok: true });
}));

module.exports = router;
