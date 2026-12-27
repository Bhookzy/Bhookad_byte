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

// Fast segment attribution: avoids EXISTS scan unless restaurant is mixed ('both')
const ORDER_SEG_EXPR = `
  CASE
    WHEN COALESCE(r.vendor_type, 'restaurant') <> 'restaurant' THEN 'local'
    WHEN COALESCE(r.food_scope, 'veg') = 'non_veg' THEN 'nonveg'
    WHEN COALESCE(r.food_scope, 'veg') = 'both'
      AND EXISTS (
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

function mapSegRow(seg, row, prefix = '') {
  if (!row) return emptySegStats(seg);
  const net = Number(row[`${prefix}net_sales`] || 0);
  const cost = Number(row[`${prefix}est_ingredient_cost`] || 0);
  const kitchenComm = Number(row[`${prefix}kitchen_commission_profit`] || 0);
  const deliveryShare = Math.round(Number(row[`${prefix}delivery_company_profit`] || 0) * 100) / 100;
  const nonCancelled = Number(row[`${prefix}non_cancelled_count`] || 0);
  const activeVal = Number(row[`${prefix}active_value`] || 0);
  return {
    segment: seg,
    orders_total: Number(row[`${prefix}orders_total`] || 0),
    pending_orders: Number(row[`${prefix}pending_orders`] || 0),
    active_orders: Number(row[`${prefix}active_orders`] || 0),
    delivered_orders: Number(row[`${prefix}delivered_orders`] || 0),
    cancelled_orders: Number(row[`${prefix}cancelled_orders`] || 0),
    gross_order_value: Number(row[`${prefix}gross_order_value`] || 0),
    delivered_sales: Number(row[`${prefix}delivered_sales`] || 0),
    net_sales: net,
    est_ingredient_cost: cost,
    gross_profit: net - cost,
    kitchen_commission_profit: kitchenComm,
    delivery_company_profit: deliveryShare,
    platform_profit: Math.round((kitchenComm + deliveryShare) * 100) / 100,
    collected_revenue: Number(row[`${prefix}collected_revenue`] || 0),
    outstanding: Number(row[`${prefix}outstanding`] || 0),
    avg_order_value: nonCancelled ? Math.round(activeVal / nonCancelled) : 0,
  };
}

/**
 * Single-pass SQL scan returning Veg / Non-Veg / Local stats for Period + Today + Lifetime together.
 * Eliminates the 3x duplicate table scans.
 */
async function computeSegmentComparison({ from = null, to = null, includeTodayAndLifetime = false } = {}) {
  const today = todayStr();
  const useFrom = from || today;
  const useTo = to || today;
  const params = [config.timezone, useFrom, useTo, today];

  const rows = (await db.query(
    `WITH base AS (
       SELECT o.status, o.total, o.subtotal, o.coupon_discount, o.est_ingredient_cost,
              o.restaurant_net_earning, o.delivery_fee, o.partner_earning,
              p.status AS payment_status, p.amount_received,
              (o.created_at AT TIME ZONE $1)::date AS odate,
              (${ORDER_SEG_EXPR}) AS seg_key
         FROM orders o
         JOIN payments p ON p.order_id = o.id
         LEFT JOIN restaurants r ON r.id = o.restaurant_id
        ${!includeTodayAndLifetime && from && to ? `WHERE (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date` : ''}
     )
     SELECT seg_key AS segment,
            -- Selected Period
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date' : 'TRUE'})::int AS orders_total,
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status IN ('new','pending_confirmation'))::int AS pending_orders,
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status IN ('confirmed','preparing','ready_for_pickup','out_for_delivery'))::int AS active_orders,
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered')::int AS delivered_orders,
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'cancelled')::int AS cancelled_orders,
            COALESCE(SUM(total) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date' : 'TRUE'}), 0)::int AS gross_order_value,
            COALESCE(SUM(total) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered'), 0)::int AS delivered_sales,
            COALESCE(SUM(subtotal - coupon_discount) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered'), 0)::int AS net_sales,
            COALESCE(SUM(est_ingredient_cost) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered'), 0)::int AS est_ingredient_cost,
            COALESCE(SUM(GREATEST(0, (subtotal - coupon_discount) - COALESCE(restaurant_net_earning, 0))) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered'), 0)::int AS kitchen_commission_profit,
            COALESCE(SUM(GREATEST(0, COALESCE(delivery_fee, 0) - COALESCE(partner_earning, 0))) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered'), 0)::numeric(10,2) AS delivery_company_profit,
            COALESCE(SUM(amount_received) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}payment_status IN ('paid','verified') AND status <> 'cancelled'), 0)::int AS collected_revenue,
            COALESCE(SUM(total - amount_received) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status = 'delivered' AND payment_status NOT IN ('paid','verified')), 0)::int AS outstanding,
            COALESCE(SUM(total) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status <> 'cancelled'), 0)::int AS active_value,
            COUNT(*) FILTER (WHERE ${from && to ? 'odate BETWEEN $2::date AND $3::date AND ' : ''}status <> 'cancelled')::int AS non_cancelled_count
            ${includeTodayAndLifetime ? `,
            -- Today
            COUNT(*) FILTER (WHERE odate = $4::date AND status = 'delivered')::int AS t_delivered_orders,
            COALESCE(SUM(total) FILTER (WHERE odate = $4::date AND status = 'delivered'), 0)::int AS t_delivered_sales,
            COALESCE(SUM(subtotal - coupon_discount) FILTER (WHERE odate = $4::date AND status = 'delivered'), 0)::int AS t_net_sales,
            COALESCE(SUM(est_ingredient_cost) FILTER (WHERE odate = $4::date AND status = 'delivered'), 0)::int AS t_est_ingredient_cost,
            COALESCE(SUM(GREATEST(0, (subtotal - coupon_discount) - COALESCE(restaurant_net_earning, 0))) FILTER (WHERE odate = $4::date AND status = 'delivered'), 0)::int AS t_kitchen_commission_profit,
            COALESCE(SUM(GREATEST(0, COALESCE(delivery_fee, 0) - COALESCE(partner_earning, 0))) FILTER (WHERE odate = $4::date AND status = 'delivered'), 0)::numeric(10,2) AS t_delivery_company_profit,
            -- Lifetime
            COUNT(*) FILTER (WHERE status = 'delivered')::int AS l_delivered_orders,
            COALESCE(SUM(total) FILTER (WHERE status = 'delivered'), 0)::int AS l_delivered_sales,
            COALESCE(SUM(subtotal - coupon_discount) FILTER (WHERE status = 'delivered'), 0)::int AS l_net_sales,
            COALESCE(SUM(est_ingredient_cost) FILTER (WHERE status = 'delivered'), 0)::int AS l_est_ingredient_cost,
            COALESCE(SUM(GREATEST(0, (subtotal - coupon_discount) - COALESCE(restaurant_net_earning, 0))) FILTER (WHERE status = 'delivered'), 0)::int AS l_kitchen_commission_profit,
            COALESCE(SUM(GREATEST(0, COALESCE(delivery_fee, 0) - COALESCE(partner_earning, 0))) FILTER (WHERE status = 'delivered'), 0)::numeric(10,2) AS l_delivery_company_profit` : ''}
       FROM base
      GROUP BY seg_key`,
    params,
  )).rows;

  const bySeg = new Map(rows.map((r) => [r.segment, r]));
  const period = {
    veg: mapSegRow('veg', bySeg.get('veg')),
    nonveg: mapSegRow('nonveg', bySeg.get('nonveg')),
    local: mapSegRow('local', bySeg.get('local')),
  };
  if (!includeTodayAndLifetime) return period;
  return {
    period,
    today: {
      veg: mapSegRow('veg', bySeg.get('veg'), 't_'),
      nonveg: mapSegRow('nonveg', bySeg.get('nonveg'), 't_'),
      local: mapSegRow('local', bySeg.get('local'), 't_'),
    },
    lifetime: {
      veg: mapSegRow('veg', bySeg.get('veg'), 'l_'),
      nonveg: mapSegRow('nonveg', bySeg.get('nonveg'), 'l_'),
      local: mapSegRow('local', bySeg.get('local'), 'l_'),
    },
  };
}

// 3-way Segment Profit Summary (used by Dashboard & comparison strip)
router.get('/summary', asyncH(async (req, res) => {
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const comparison = await computeSegmentComparison({ from: range.from, to: range.to });
  res.json({ range, comparison });
}));

// Fast Segment Hub (single-pass analytics + aggregated joins, cached settings)
router.get('/:seg', asyncH(async (req, res) => {
  const seg = parse(SEG_ENUM, req.params.seg);
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const today = todayStr();

  let restWhere = `COALESCE(r.vendor_type, 'restaurant') = 'restaurant' AND COALESCE(r.food_scope, 'veg') IN ('veg', 'both')`;
  let prodWhere = `COALESCE(r.vendor_type, 'restaurant') = 'restaurant' AND p.food_type = 'veg'`;
  if (seg === 'nonveg') {
    restWhere = `(COALESCE(r.food_scope, 'veg') IN ('non_veg', 'both') OR EXISTS (SELECT 1 FROM products p2 WHERE p2.restaurant_id = r.id AND p2.food_type IN ('non_veg','egg')))`;
    prodWhere = `p.food_type IN ('non_veg', 'egg')`;
  } else if (seg === 'local') {
    restWhere = `COALESCE(r.vendor_type, 'restaurant') <> 'restaurant'`;
    prodWhere = `COALESCE(r.vendor_type, 'restaurant') <> 'restaurant'`;
  }

  const [allMetrics, settings, restaurantsRes, dishesRes, ordersRes, topDishesRes, zonesRes] = await Promise.all([
    computeSegmentComparison({ from: range.from, to: range.to, includeTodayAndLifetime: true }),
    getSettings(),
    db.query(
      `WITH pcounts AS (
         SELECT restaurant_id, COUNT(*)::int AS total_dishes, COUNT(*) FILTER (WHERE is_active)::int AS active_dishes
           FROM products GROUP BY restaurant_id
       ),
       ocounts AS (
         SELECT restaurant_id,
                COUNT(*) FILTER (WHERE status = 'delivered' AND (created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date)::int AS period_delivered,
                COALESCE(SUM(total) FILTER (WHERE status = 'delivered' AND (created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date), 0)::int AS period_sales,
                COALESCE(SUM((subtotal - coupon_discount) - est_ingredient_cost) FILTER (WHERE status = 'delivered' AND (created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date), 0)::int AS period_gross_profit
           FROM orders
          GROUP BY restaurant_id
       )
       SELECT r.id, r.name, r.slug, r.vendor_type, r.food_scope, r.area, r.service_areas,
              r.is_active, r.online_ordering_enabled, r.delivery_available, r.is_featured, r.phone,
              COALESCE(pc.total_dishes, 0) AS total_dishes,
              COALESCE(pc.active_dishes, 0) AS active_dishes,
              COALESCE(oc.period_delivered, 0) AS period_delivered,
              COALESCE(oc.period_sales, 0) AS period_sales,
              COALESCE(oc.period_gross_profit, 0) AS period_gross_profit
         FROM restaurants r
         LEFT JOIN pcounts pc ON pc.restaurant_id = r.id
         LEFT JOIN ocounts oc ON oc.restaurant_id = r.id
        WHERE ${restWhere}
        ORDER BY r.sort_order, r.id`,
      [config.timezone, range.from, range.to],
    ),
    db.query(
      `WITH sold AS (
         SELECT oi.product_id, COALESCE(SUM(oi.qty), 0)::int AS period_qty
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE o.status <> 'cancelled'
            AND (o.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          GROUP BY oi.product_id
       )
       SELECT p.id, p.name, p.restaurant_id, r.name AS restaurant_name, r.vendor_type, p.food_type,
              p.is_active, p.is_bestseller, p.is_featured, COALESCE(pa.in_stock, TRUE) AS in_stock,
              c.name AS category_name,
              pv.id AS default_variant_id, pv.label AS default_variant_label, pv.price, pv.mrp, pv.cost,
              COALESCE(sold.period_qty, 0) AS period_qty
         FROM products p
         JOIN restaurants r ON r.id = p.restaurant_id
         LEFT JOIN restaurant_categories c ON c.id = p.category_id
         LEFT JOIN product_availability pa ON pa.product_id = p.id
         LEFT JOIN sold ON sold.product_id = p.id
         LEFT JOIN LATERAL (
           SELECT id, label, price, mrp, cost
             FROM product_variants
            WHERE product_id = p.id AND is_active
            ORDER BY is_default DESC, sort_order ASC, id ASC
            LIMIT 1
         ) pv ON TRUE
        WHERE ${prodWhere}
        ORDER BY r.sort_order, p.sort_order, p.id
        LIMIT 80`,
      [config.timezone, range.from, range.to],
    ),
    db.query(
      `SELECT o.id, o.order_code, o.customer_name, o.restaurant_name, o.status,
              o.total, o.subtotal, o.coupon_discount, o.est_ingredient_cost, o.created_at,
              p.status AS payment_status, p.method AS payment_method
         FROM orders o
         JOIN payments p ON p.order_id = o.id
         LEFT JOIN restaurants r ON r.id = o.restaurant_id
        WHERE (${ORDER_SEG_EXPR}) = $1
        ORDER BY o.created_at DESC
        LIMIT 25`,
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
      period: allMetrics.period[seg],
      today: allMetrics.today[seg],
      lifetime: allMetrics.lifetime[seg],
    },
    comparison: allMetrics.period,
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
