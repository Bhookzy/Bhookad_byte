'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, cleanText, notFound } = require('../lib/util');
const O = require('../lib/orders');
const { assertRestaurantAccess, audit } = require('../middleware/auth');
const { getSettings, storeStatus } = require('../lib/settings');
const { invoiceHtml } = require('../lib/invoice');

const router = express.Router();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const idParam = z.coerce.number().int().positive();

router.get('/', asyncH(async (req, res) => {
  const f = parse(z.object({
    q: z.string().max(60).optional(), status: z.string().max(30).optional(), payment_status: z.enum(['pending', 'paid', 'failed', 'refunded']).optional(),
    payment_method: z.enum(['cod', 'upi_whatsapp', 'razorpay']).optional(), restaurant_id: z.coerce.number().int().positive().optional(),
    from: dateStr, to: dateStr, page: z.coerce.number().int().min(1).optional(), page_size: z.coerce.number().int().min(1).max(100).optional(),
  }), req.query);
  if (f.status && f.status !== 'active' && !O.STATUSES.includes(f.status)) f.status = undefined;
  if (f.restaurant_id) assertRestaurantAccess(req, f.restaurant_id);
  res.json(await O.listOrders(f, req.scope));
}));

// Single-pass poll used by the dashboard to detect new orders & notification badges.
router.get('/poll', asyncH(async (req, res) => {
  const since = Math.max(0, parseInt(req.query.since_id, 10) || 0);
  const params = [since];
  const sc = O.scopeSql(req.scope, 'o.restaurant_id', params);
  const agg = (await db.query(
    `SELECT COALESCE(max(o.id), 0)::int AS max_id,
            count(*) FILTER (WHERE o.id > $1)::int AS new_count,
            count(*) FILTER (WHERE o.status IN ('new','pending_confirmation'))::int AS pending_count,
            ((SELECT count(*)::int FROM hot_deals WHERE status = 'PENDING_APPROVAL')
              + (SELECT count(*)::int FROM cancelled_orders WHERE is_eligible_hot_deal AND owner_decision = 'PENDING'))::int AS pending_ff,
            (SELECT count(*)::int FROM flash_feast_notifications WHERE audience = 'admin' AND NOT is_read)::int AS unread_ff,
            (SELECT count(*)::int FROM support_tickets WHERE status = 'open')::int AS open_tickets
       FROM orders o WHERE TRUE ${sc}`, params)).rows[0];
  const latest = agg.new_count ? (await db.query(
    `SELECT o.id, o.order_code, o.customer_name, o.total, o.restaurant_name FROM orders o WHERE o.id > $1 ${sc} ORDER BY o.id DESC LIMIT 5`, params)).rows : [];
  const settings = await getSettings();
  res.json({
    max_id: agg.max_id,
    new_count: agg.new_count,
    pending_count: agg.pending_count,
    latest,
    store: storeStatus(settings),
    flash_feast_badge: agg.pending_ff || agg.unread_ff,
    support_open_count: agg.open_tickets || 0,
  });
}));

router.get('/:id', asyncH(async (req, res) => {
  res.json({ order: await O.getOrderAdmin(parse(idParam, req.params.id), req.scope) });
}));

router.patch('/:id/status', asyncH(async (req, res) => {
  const id = parse(idParam, req.params.id);
  const b = parse(z.object({
    to: z.enum(O.STATUSES), note: z.string().max(300).optional(), cancel_reason: z.string().max(300).optional(), collect_cod: z.boolean().optional(),
  }), req.body);
  const r = await O.changeStatus(id, { ...b, note: cleanText(b.note, 300), cancel_reason: cleanText(b.cancel_reason, 300) }, req.admin, req.scope);
  await audit(req, 'order_status', 'order', id, { from: r.from, to: r.to });
  res.json({ ok: true, order: await O.getOrderAdmin(id, req.scope) });
}));

router.patch('/:id/payment', asyncH(async (req, res) => {
  const id = parse(idParam, req.params.id);
  const b = parse(z.object({ status: z.enum(['pending', 'verification_pending', 'verified', 'paid', 'failed', 'rejected', 'refunded']), reference: z.string().max(120).optional(), notes: z.string().max(300).optional() }), req.body);
  await O.updatePayment(id, { status: b.status, reference: cleanText(b.reference, 120), notes: cleanText(b.notes, 300) }, req.admin, req.scope);
  await audit(req, 'order_payment', 'order', id, { status: b.status });
  res.json({ ok: true, order: await O.getOrderAdmin(id, req.scope) });
}));

router.post('/:id/notes', asyncH(async (req, res) => {
  const id = parse(idParam, req.params.id);
  const { note } = parse(z.object({ note: z.string().min(1).max(500) }), req.body);
  await O.addNote(id, cleanText(note, 500, { multiline: true }), req.admin, req.scope);
  res.json({ ok: true, order: await O.getOrderAdmin(id, req.scope) });
}));

router.get('/:id/invoice', asyncH(async (req, res) => {
  const id = parse(idParam, req.params.id);
  const order = await O.getOrderAdmin(id, req.scope);
  if (!order) throw notFound();
  const settings = await getSettings();
  res.type('html').send(invoiceHtml(order, settings));
}));

module.exports = router;
