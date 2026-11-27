'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, formatDateTime, todayStr } = require('../lib/util');
const A = require('../lib/analytics');
const O = require('../lib/orders');
const { toCsv, toXlsx } = require('../lib/exporter');
const { assertRestaurantAccess, audit } = require('../middleware/auth');
const { PAYMENT_LABEL } = require('../lib/whatsapp');

const router = express.Router();

function rangeFrom(req) {
  const q = req.query;
  const range = A.resolveRange({ range: q.range || 'last30', from: q.from, to: q.to });
  const restaurantId = q.restaurant_id ? Number(q.restaurant_id) : null;
  if (restaurantId) assertRestaurantAccess(req, restaurantId);
  return { range, restaurantId };
}

router.get('/sales', asyncH(async (req, res) => {
  const { range, restaurantId } = rangeFrom(req);
  const opts = { restaurantId, from: range.from, to: range.to };
  const [summary, daily, byRestaurant, mix, top] = await Promise.all([
    A.summary(req.scope, opts), A.dailyTable(req.scope, opts), A.byRestaurant(req.scope, opts), A.paymentMix(req.scope, opts), A.topProducts(req.scope, opts, 15),
  ]);
  res.json({ range, summary, daily, by_restaurant: byRestaurant, payment_mix: mix, top_products: top });
}));

const SALES_COLS = [
  { key: 'date', header: 'Date', width: 12 },
  { key: 'orders', header: 'Orders placed' }, { key: 'delivered_orders', header: 'Delivered orders' }, { key: 'cancelled_orders', header: 'Cancelled orders' },
  { key: 'gross_order_value', header: 'Gross order value', type: 'money' }, { key: 'pending_value', header: 'Pending order value', type: 'money' },
  { key: 'in_progress_value', header: 'Confirmed / in-progress value', type: 'money' }, { key: 'delivered_sales', header: 'Delivered sales', type: 'money' },
  { key: 'cancelled_value', header: 'Cancelled order value', type: 'money' }, { key: 'coupon_discounts', header: 'Coupon discounts (delivered)', type: 'money' },
  { key: 'delivery_charges', header: 'Delivery charges (delivered)', type: 'money' }, { key: 'collected', header: 'Collected revenue', type: 'money' },
  { key: 'cod_collected', header: 'COD collected', type: 'money' }, { key: 'online_collected', header: 'Online / UPI collected', type: 'money' },
  { key: 'outstanding', header: 'Outstanding (delivered, unpaid)', type: 'money' },
];
const ORDER_COLS = [
  { key: 'order_code', header: 'Order ID', width: 14 }, { key: 'placed', header: 'Placed (IST)', width: 22 }, { key: 'restaurant_name', header: 'Restaurant', width: 20 },
  { key: 'customer_name', header: 'Customer', width: 20 }, { key: 'customer_phone', header: 'Mobile', width: 14 }, { key: 'address', header: 'Address', width: 40 },
  { key: 'items', header: 'Items', width: 50 }, { key: 'subtotal', header: 'Subtotal', type: 'money' }, { key: 'coupon_code', header: 'Coupon' },
  { key: 'coupon_discount', header: 'Discount', type: 'money' }, { key: 'delivery_fee', header: 'Delivery', type: 'money' }, { key: 'total', header: 'Total', type: 'money' },
  { key: 'payment_method', header: 'Payment method' }, { key: 'payment_status', header: 'Payment status' }, { key: 'status', header: 'Order status' },
];
const ITEM_COLS = [
  { key: 'restaurant_name', header: 'Restaurant', width: 20 }, { key: 'name', header: 'Dish', width: 40 }, { key: 'qty', header: 'Qty sold' }, { key: 'revenue', header: 'Revenue', type: 'money' },
];

router.get('/export', asyncH(async (req, res) => {
  const { range, restaurantId } = rangeFrom(req);
  const q = parse(z.object({ type: z.enum(['sales', 'orders', 'items']).default('sales'), format: z.enum(['csv', 'xlsx']).default('csv') }), req.query);
  const opts = { restaurantId, from: range.from, to: range.to };
  let cols; let rows; let name;
  if (q.type === 'sales') { cols = SALES_COLS; rows = (await A.dailyTable(req.scope, opts)).reverse(); name = 'daily-sales'; }
  else if (q.type === 'items') {
    cols = ITEM_COLS; name = 'item-sales';
    const params = []; const where = A.baseWhere(req.scope, opts, params) + ` AND o.status <> 'cancelled'`;
    rows = (await db.query(
      `SELECT r.name AS restaurant_name, oi.product_name AS name, sum(oi.qty)::int AS qty, sum(oi.line_total)::int AS revenue
         FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN restaurants r ON r.id = oi.restaurant_id
        WHERE ${where} GROUP BY r.name, oi.product_name ORDER BY r.name, qty DESC`, params)).rows;
  } else {
    cols = ORDER_COLS; name = 'orders';
    const { where, params } = O.orderFilter({ restaurant_id: restaurantId, from: range.from, to: range.to, status: req.query.status, payment_status: req.query.payment_status }, req.scope);
    const data = (await db.query(
      `SELECT o.*, p.status AS payment_status,
              (SELECT string_agg(oi.product_name || COALESCE(' (' || NULLIF(oi.variant_label,'Regular') || ')','') || ' x' || oi.qty, '; ' ORDER BY oi.id) FROM order_items oi WHERE oi.order_id = o.id) AS items
         FROM orders o JOIN payments p ON p.order_id = o.id WHERE ${where} ORDER BY o.created_at DESC LIMIT 20000`, params)).rows;
    rows = data.map((o) => ({
      ...o, placed: formatDateTime(o.created_at), address: [o.address_house, o.address_area, o.address_landmark].filter(Boolean).join(', '),
      payment_method: PAYMENT_LABEL[o.payment_method] || o.payment_method, status: O.STATUS_LABEL[o.status],
    }));
  }
  const file = `bhookzy-${name}-${range.from}_to_${range.to}`;
  await audit(req, 'export', 'report', name, { format: q.format, from: range.from, to: range.to });
  res.set('Cache-Control', 'no-store');
  if (q.format === 'xlsx') {
    const buf = await toXlsx(name, cols, rows, { title: `Bhookzy ${name} • ${range.from} to ${range.to} • generated ${formatDateTime(new Date())}` });
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${file}.xlsx"` }).send(Buffer.from(buf));
  } else {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}.csv"` }).send(toCsv(cols, rows));
  }
}));

module.exports = router;
