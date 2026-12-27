'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, notFound, badRequest, todayStr } = require('../lib/util');
const { id, bool, optText, money } = require('../lib/schemas');
const A = require('../lib/analytics');
const { requireOwner, audit } = require('../middleware/auth');
const { getSettings, saveGroup, bumpMenuVersion } = require('../lib/settings');

const router = express.Router();
router.use(requireOwner);

const SEG_ENUM = z.enum(['veg', 'nonveg', 'local']);

const ORDER_SEG_EXPR = `
  CASE
    WHEN COALESCE(r.vendor_type, 'restaurant') <> 'restaurant' THEN 'local'
    WHEN COALESCE(r.food_scope, 'veg') = 'non_veg'
      OR EXISTS (
        SELECT 1 FROM order_items oi
        JOIN products pr ON pr.id = oi.product_id
        WHERE oi.order_id = o.id AND pr.food_type IN ('non_veg', 'egg')
      ) THEN 'nonveg'
    ELSE 'veg'
  END
`;

async function afterChange(req) {
  await bumpMenuVersion();
  if (req.app?.locals?.invalidateMenuCache) req.app.locals.invalidateMenuCache();
}

function emptySegStats(seg) {
  return {
    segment: seg,
    orders_total: 0,
    pending_orders: 0,
    active_orders: 0,
    delivered_orders: 0,
    cancelled_orders: 0,
    gross_order_value: 0,
    delivered_sales: 0,
    net_sales: 0,
    est_ingredient_cost: 0,
    gross_profit: 0,
    kitchen_commission_profit: 0,
    delivery_company_profit: 0,
    platform_profit: 0,
    collected_revenue: 0,
    outstanding: 0,
    avg_order_value: 0,
  };
}

/**
 * Compute Veg / Non-Veg / Local comparison metrics for a given date range (or all-time when from/to are null).
 */
async function computeSegmentComparison({ from = null, to = null } = {}) {
  const params = [config.timezone];
  let dateCond = 'TRUE';
  if (from && to) {
    params.push(from, to);
    dateCond = `(o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`;
  }

  const rows = (await db.query(
    `SELECT seg.seg_key AS segment,
            COUNT(*)::int AS orders_total,
            COUNT(*) FILTER (WHERE seg.status IN ('new','pending_confirmation'))::int AS pending_orders,
            COUNT(*) FILTER (WHERE seg.status IN ('confirmed','preparing','ready_for_pickup','out_for_delivery'))::int AS active_orders,
            COUNT(*) FILTER (WHERE seg.status = 'delivered')::int AS delivered_orders,
            COUNT(*) FILTER (WHERE seg.status = 'cancelled')::int AS cancelled_orders,
            COALESCE(SUM(seg.total), 0)::int AS gross_order_value,
            COALESCE(SUM(seg.total) FILTER (WHERE seg.status = 'delivered'), 0)::int AS delivered_sales,
            COALESCE(SUM(seg.subtotal - seg.coupon_discount) FILTER (WHERE seg.status = 'delivered'), 0)::int AS net_sales,
            COALESCE(SUM(seg.est_ingredient_cost) FILTER (WHERE seg.status = 'delivered'), 0)::int AS est_ingredient_cost,
            COALESCE(SUM(GREATEST(0, (seg.subtotal - seg.coupon_discount) - COALESCE(seg.restaurant_net_earning, 0))) FILTER (WHERE seg.status = 'delivered'), 0)::int AS kitchen_commission_profit,
            COALESCE(SUM(GREATEST(0, COALESCE(seg.delivery_fee, 0) - COALESCE(seg.partner_earning, 0))) FILTER (WHERE seg.status = 'delivered'), 0)::numeric(10,2) AS delivery_company_profit,
            COALESCE(SUM(seg.amount_received) FILTER (WHERE seg.payment_status IN ('paid','verified') AND seg.status <> 'cancelled'), 0)::int AS collected_revenue,
            COALESCE(SUM(seg.total - seg.amount_received) FILTER (WHERE seg.status = 'delivered' AND seg.payment_status NOT IN ('paid','verified')), 0)::int AS outstanding,
            COALESCE(SUM(seg.total) FILTER (WHERE seg.status <> 'cancelled'), 0)::int AS active_value,
            COUNT(*) FILTER (WHERE seg.status <> 'cancelled')::int AS non_cancelled_count
       FROM (
         SELECT o.id, o.status, o.total, o.subtotal, o.coupon_discount, o.est_ingredient_cost,
                o.restaurant_net_earning, o.delivery_fee, o.partner_earning,
                p.status AS payment_status, p.amount_received,
                ${ORDER_SEG_EXPR} AS seg_key
           FROM orders o
           JOIN payments p ON p.order_id = o.id
           LEFT JOIN restaurants r ON r.id = o.restaurant_id
          WHERE ${dateCond}
       ) seg
      GROUP BY seg.seg_key`,
    params,
  )).rows;

  const map = new Map();
  for (const seg of ['veg', 'nonveg', 'local']) map.set(seg, emptySegStats(seg));

  for (const r of rows) {
    const net = Number(r.net_sales || 0);
    const cost = Number(r.est_ingredient_cost || 0);
    const kitchenComm = Number(r.kitchen_commission_profit || 0);
    const deliveryShare = Math.round(Number(r.delivery_company_profit || 0) * 100) / 100;
    map.set(r.segment, {
      segment: r.segment,
      orders_total: Number(r.orders_total || 0),
      pending_orders: Number(r.pending_orders || 0),
      active_orders: Number(r.active_orders || 0),
      delivered_orders: Number(r.delivered_orders || 0),
      cancelled_orders: Number(r.cancelled_orders || 0),
      gross_order_value: Number(r.gross_order_value || 0),
      delivered_sales: Number(r.delivered_sales || 0),
      net_sales: net,
      est_ingredient_cost: cost,
      gross_profit: net - cost,
      kitchen_commission_profit: kitchenComm,
      delivery_company_profit: deliveryShare,
      platform_profit: Math.round((kitchenComm + deliveryShare) * 100) / 100,
      collected_revenue: Number(r.collected_revenue || 0),
      outstanding: Number(r.outstanding || 0),
      avg_order_value: r.non_cancelled_count ? Math.round(r.active_value / r.non_cancelled_count) : 0,
    });
  }

  return {
    veg: map.get('veg'),
    nonveg: map.get('nonveg'),
    local: map.get('local'),
  };
}

// 3-way Segment Profit Summary (for Dashboard & comparison strip)
router.get('/summary', asyncH(async (req, res) => {
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const comparison = await computeSegmentComparison({ from: range.from, to: range.to });
  res.json({ range, comparison });
}));

// Detailed Segment Hub: Profit (Period + Today + Lifetime), Kitchens/Stalls, Dishes/Prices, Zones & Website Controls
router.get('/:seg', asyncH(async (req, res) => {
  const seg = parse(SEG_ENUM, req.params.seg);
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const today = todayStr();

  const [periodComp, todayComp, lifetimeComp, settings] = await Promise.all([
    computeSegmentComparison({ from: range.from, to: range.to }),
    computeSegmentComparison({ from: today, to: today }),
    computeSegmentComparison({ from: null, to: null }),
    getSettings({ fresh: true }),
  ]);

  let restWhere = `COALESCE(r.vendor_type, 'restaurant') = 'restaurant' AND COALESCE(r.food_scope, 'veg') IN ('veg', 'both')`;
  let prodWhere = `COALESCE(r.vendor_type, 'restaurant') = 'restaurant' AND p.food_type = 'veg'`;
  if (seg === 'nonveg') {
    restWhere = `(COALESCE(r.food_scope, 'veg') IN ('non_veg', 'both') OR EXISTS (SELECT 1 FROM products p2 WHERE p2.restaurant_id = r.id AND p2.food_type IN ('non_veg','egg')))`;
    prodWhere = `p.food_type IN ('non_veg', 'egg')`;
  } else if (seg === 'local') {
    restWhere = `COALESCE(r.vendor_type, 'restaurant') <> 'restaurant'`;
    prodWhere = `COALESCE(r.vendor_type, 'restaurant') <> 'restaurant'`;
  }

  const [restaurantsRes, dishesRes, ordersRes, topDishesRes, zonesRes] = await Promise.all([
    db.query(
      `SELECT r.id, r.name, r.slug, r.vendor_type, r.food_scope, r.area, r.service_areas,
              r.is_active, r.online_ordering_enabled, r.delivery_available, r.is_featured, r.phone,
              (SELECT COUNT(*)::int FROM products p WHERE p.restaurant_id = r.id) AS total_dishes,
              (SELECT COUNT(*)::int FROM products p WHERE p.restaurant_id = r.id AND p.is_active) AS active_dishes,
              COUNT(o.id) FILTER (WHERE o.status = 'delivered' AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date)::int AS period_delivered,
              COALESCE(SUM(o.total) FILTER (WHERE o.status = 'delivered' AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date), 0)::int AS period_sales,
              COALESCE(SUM((o.subtotal - o.coupon_discount) - o.est_ingredient_cost) FILTER (WHERE o.status = 'delivered' AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date), 0)::int AS period_gross_profit
         FROM restaurants r
         LEFT JOIN orders o ON o.restaurant_id = r.id
        WHERE ${restWhere}
        GROUP BY r.id
        ORDER BY r.sort_order, r.id`,
      [config.timezone, range.from, range.to],
    ),
    db.query(
      `SELECT p.id, p.name, p.restaurant_id, r.name AS restaurant_name, r.vendor_type, p.food_type,
              p.is_active, p.is_bestseller, p.is_featured, COALESCE(pa.in_stock, TRUE) AS in_stock,
              c.name AS category_name,
              pv.id AS default_variant_id, pv.label AS default_variant_label, pv.price, pv.mrp, pv.cost,
              (SELECT COALESCE(SUM(oi.qty), 0)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id
                WHERE oi.product_id = p.id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date) AS period_qty
         FROM products p
         JOIN restaurants r ON r.id = p.restaurant_id
         LEFT JOIN restaurant_categories c ON c.id = p.category_id
         LEFT JOIN product_availability pa ON pa.product_id = p.id
         LEFT JOIN LATERAL (
           SELECT id, label, price, mrp, cost
             FROM product_variants
            WHERE product_id = p.id AND is_active
            ORDER BY is_default DESC, sort_order ASC, id ASC
            LIMIT 1
         ) pv ON TRUE
        WHERE ${prodWhere}
        ORDER BY r.sort_order, p.sort_order, p.id
        LIMIT 120`,
      [config.timezone, range.from, range.to],
    ),
    db.query(
      `SELECT seg.id, seg.order_code, seg.customer_name, seg.restaurant_name, seg.status,
              seg.total, seg.subtotal, seg.coupon_discount, seg.est_ingredient_cost, seg.created_at,
              seg.payment_status, seg.payment_method
         FROM (
           SELECT o.*, p.status AS payment_status, ${ORDER_SEG_EXPR} AS seg_key
             FROM orders o
             JOIN payments p ON p.order_id = o.id
             LEFT JOIN restaurants r ON r.id = o.restaurant_id
         ) seg
        WHERE seg.seg_key = $1
        ORDER BY seg.created_at DESC
        LIMIT 30`,
      [seg],
    ),
    db.query(
      `SELECT oi.product_name AS name, o.restaurant_name, SUM(oi.qty)::int AS qty, SUM(oi.line_total)::int AS revenue
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN restaurants r ON r.id = o.restaurant_id
        WHERE o.status <> 'cancelled'
          AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          AND (${ORDER_SEG_EXPR}) = $4
        GROUP BY oi.product_name, o.restaurant_name
        ORDER BY qty DESC, revenue DESC
        LIMIT 10`,
      [config.timezone, range.from, range.to, seg],
    ),
    db.query('SELECT * FROM delivery_zones ORDER BY sort_order, id'),
  ]);

  res.json({
    segment: seg,
    range,
    today_date: today,
    metrics: {
      period: periodComp[seg],
      today: todayComp[seg],
      lifetime: lifetimeComp[seg],
    },
    comparison: periodComp,
    restaurants: restaurantsRes.rows,
    dishes: dishesRes.rows,
    orders: ordersRes.rows,
    top_dishes: topDishesRes.rows,
    zones: zonesRes.rows,
    controls: {
      site_controls: settings.site_controls,
      branding: settings.branding,
      service: settings.service,
    },
  });
}));

// Quick toggle Restaurant / Street Stall status directly from Veg / Non-Veg / Local section
router.patch('/restaurant/:id/toggle', asyncH(async (req, res) => {
  const rid = parse(id, req.params.id);
  const b = parse(z.object({
    is_active: bool.optional(),
    online_ordering_enabled: bool.optional(),
    delivery_available: bool.optional(),
    is_featured: bool.optional(),
  }), req.body);

  const sets = [];
  const params = [rid];
  for (const k of ['is_active', 'online_ordering_enabled', 'delivery_available', 'is_featured']) {
    if (b[k] !== undefined) {
      params.push(b[k]);
      sets.push(`${k} = $${params.length}`);
    }
  }
  if (!sets.length) throw badRequest('Provide at least one field to toggle.');
  const r = (await db.query(`UPDATE restaurants SET ${sets.join(', ')} WHERE id = $1 RETURNING id, name, is_active, online_ordering_enabled, delivery_available, is_featured`, params)).rows[0];
  if (!r) throw notFound('Restaurant / stall not found');
  await afterChange(req);
  await audit(req, 'segment.restaurant_toggle', 'restaurant', rid, b);
  res.json({ restaurant: r });
}));

// Quick update dish default variant price / mrp directly from Veg / Non-Veg / Local table
router.patch('/variant/:id/price', asyncH(async (req, res) => {
  const vid = parse(id, req.params.id);
  const b = parse(z.object({
    price: money.refine((n) => n >= 1 && n <= 100000, 'Enter price between ₹1 and ₹1,00,000'),
    mrp: money.optional(),
  }), req.body);

  const cur = (await db.query('SELECT id, price, mrp FROM product_variants WHERE id = $1', [vid])).rows[0];
  if (!cur) throw notFound('Dish variant not found');
  const nextMrp = b.mrp != null ? Math.max(b.price, b.mrp) : (cur.mrp > b.price ? cur.mrp : b.price);
  const upd = (await db.query('UPDATE product_variants SET price = $2, mrp = $3 WHERE id = $1 RETURNING *', [vid, b.price, nextMrp])).rows[0];
  await afterChange(req);
  await audit(req, 'segment.variant_price_update', 'product_variant', vid, { price: b.price, mrp: nextMrp });
  res.json({ variant: upd });
}));

// Quick toggle Ranchi delivery area or delivery fee inside Local / Street Food
router.patch('/zone/:id/toggle', asyncH(async (req, res) => {
  const zid = parse(id, req.params.id);
  const b = parse(z.object({
    is_active: bool.optional(),
    delivery_charge: money.optional(),
    free_delivery_threshold: money.optional(),
  }), req.body);
  const sets = [];
  const params = [zid];
  for (const k of ['is_active', 'delivery_charge', 'free_delivery_threshold']) {
    if (b[k] !== undefined) {
      params.push(b[k]);
      sets.push(`${k} = $${params.length}`);
    }
  }
  if (!sets.length) throw badRequest('No zone fields provided.');
  const z1 = (await db.query(`UPDATE delivery_zones SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params)).rows[0];
  if (!z1) throw notFound('Delivery zone not found');
  await afterChange(req);
  await audit(req, 'segment.zone_toggle', 'delivery_zone', zid, b);
  res.json({ zone: z1 });
}));

// Save segment-level website visibility / hero controls right from Veg / Non-Veg / Local views
router.patch('/controls', asyncH(async (req, res) => {
  const b = parse(z.object({
    default_world: z.enum(['veg', 'nonveg']).optional(),
    enable_nonveg_world: bool.optional(),
    show_pure_veg_filter: bool.optional(),
    show_local_food_section: bool.optional(),
    home_show_dishes: bool.optional(),
    hero_title: optText(120).optional(),
    nonveg_hero_title: optText(120).optional(),
  }), req.body);

  const cur = await getSettings({ fresh: true });
  const nextSc = { ...cur.site_controls };
  for (const k of ['default_world', 'enable_nonveg_world', 'show_pure_veg_filter', 'show_local_food_section', 'home_show_dishes']) {
    if (b[k] !== undefined) nextSc[k] = b[k];
  }
  await saveGroup('site_controls', nextSc, req.admin.id);

  if (b.hero_title !== undefined || b.nonveg_hero_title !== undefined) {
    const nextBrand = { ...cur.branding };
    if (b.hero_title) nextBrand.hero_title = b.hero_title;
    if (b.nonveg_hero_title) nextBrand.nonveg_hero_title = b.nonveg_hero_title;
    await saveGroup('branding', nextBrand, req.admin.id);
  }

  await afterChange(req);
  await audit(req, 'segment.controls_update', 'settings', 'site_controls', b);
  res.json({ ok: true, site_controls: nextSc });
}));

module.exports = router;
module.exports.computeSegmentComparison = computeSegmentComparison;
