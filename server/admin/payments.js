'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, cleanText, notFound, badRequest, conflict } = require('../lib/util');
const O = require('../lib/orders');
const { audit } = require('../middleware/auth');

const router = express.Router();
const idParam = z.coerce.number().int().positive();

router.get('/', asyncH(async (req, res) => {
  const f = parse(z.object({
    status: z.enum(['all', 'pending', 'verification_pending', 'verified', 'paid', 'failed', 'rejected', 'refunded']).optional().default('all'),
    method: z.enum(['', 'cod', 'upi_whatsapp', 'razorpay']).optional().default(''),
    restaurant_id: z.coerce.number().int().positive().optional(),
    q: z.string().max(60).optional().default(''),
    page: z.coerce.number().int().min(1).optional().default(1),
    page_size: z.coerce.number().int().min(1).max(100).optional().default(30),
  }), req.query);

  const params = [];
  let where = 'TRUE' + O.scopeSql(req.scope, 'o.restaurant_id', params);
  if (f.restaurant_id) {
    if (!req.scope.all && !req.scope.restaurantIds.includes(f.restaurant_id)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this restaurant.' } });
    }
    params.push(f.restaurant_id);
    where += ` AND o.restaurant_id = $${params.length}`;
  }
  if (f.status && f.status !== 'all') {
    if (f.status === 'verified') where += ` AND p.status IN ('verified','paid')`;
    else { params.push(f.status); where += ` AND p.status = $${params.length}`; }
  }
  if (f.method) { params.push(f.method); where += ` AND p.method = $${params.length}`; }
  if (f.q.trim()) {
    params.push(`%${f.q.trim().replace(/[%_\\]/g, '\\$&')}%`);
    where += ` AND (o.order_code ILIKE $${params.length} OR o.customer_name ILIKE $${params.length} OR o.customer_phone LIKE $${params.length} OR COALESCE(p.reference,'') ILIKE $${params.length})`;
  }

  const cParams = [];
  const cWhere = 'TRUE' + O.scopeSql(req.scope, 'o.restaurant_id', cParams);
  const counts = (await db.query(
    `SELECT count(*) FILTER (WHERE p.status = 'verification_pending')::int AS verification_pending,
            count(*) FILTER (WHERE p.status = 'pending')::int AS pending,
            count(*) FILTER (WHERE p.status IN ('verified','paid'))::int AS verified,
            count(*) FILTER (WHERE p.status = 'rejected')::int AS rejected,
            count(*) FILTER (WHERE p.status = 'failed')::int AS failed
       FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${cWhere}`, cParams,
  )).rows[0];

  const total = (await db.query(`SELECT count(*)::int AS n FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${where}`, params)).rows[0].n;
  params.push(f.page_size, (f.page - 1) * f.page_size);
  const rows = (await db.query(
    `SELECT p.id, p.order_id, p.method, p.provider, p.status, p.amount_due, p.amount_received,
            p.reference, p.screenshot_url, p.rejection_reason, p.paid_at, p.verified_at, p.created_at, p.updated_at,
            o.order_code, o.restaurant_id, o.restaurant_name, o.customer_name, o.customer_phone, o.status AS order_status, o.total,
            vu.full_name AS verified_by_name
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN users vu ON vu.id = p.verified_by
      WHERE ${where}
      ORDER BY (p.status = 'verification_pending') DESC, p.updated_at DESC, p.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`, params,
  )).rows;

  res.json({ rows, total, page: f.page, page_size: f.page_size, counts });
}));

router.patch('/:orderId/verify', asyncH(async (req, res) => {
  const orderId = parse(idParam, req.params.orderId);
  const b = parse(z.object({
    action: z.enum(['approve', 'reject', 'fail']),
    reference: z.string().max(120).optional(),
    reason: z.string().max(300).optional(),
    notes: z.string().max(300).optional(),
  }), req.body);

  const reason = cleanText(b.reason, 300);
  if (b.action === 'reject' && !reason) {
    throw badRequest('Please enter a reason for rejecting this payment.', 'REASON_REQUIRED');
  }

  await db.tx(async (client) => {
    const o = (await client.query(
      `SELECT o.id, o.restaurant_id, o.status, o.total FROM orders o WHERE o.id = $1 FOR UPDATE`, [orderId],
    )).rows[0];
    if (!o || (!req.scope.all && !req.scope.restaurantIds.includes(o.restaurant_id))) throw notFound('Order not found');
    if (b.action === 'approve' && o.status === 'cancelled') {
      throw conflict('This order is cancelled. Cannot verify payment on a cancelled order.', 'ORDER_CANCELLED');
    }

    const ref = cleanText(b.reference, 120) || null;
    const notes = cleanText(b.notes, 300) || null;

    if (b.action === 'approve') {
      await client.query(
        `UPDATE payments
            SET status = 'verified',
                amount_received = $2,
                paid_at = COALESCE(paid_at, now()),
                verified_by = $3,
                verified_at = now(),
                recorded_by = $3,
                rejection_reason = NULL,
                reference = COALESCE($4, reference),
                notes = COALESCE($5, notes)
          WHERE order_id = $1`,
        [orderId, o.total, req.admin.id, ref, notes],
      );
      if (['new', 'pending_confirmation'].includes(o.status)) {
        await client.query(
          `UPDATE orders SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, now()) WHERE id = $1`,
          [orderId],
        );
        await client.query(
          `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,'confirmed',$3,'Payment verified — order confirmed')`,
          [orderId, o.status, req.admin.id],
        );
      }
    } else {
      const nextStatus = b.action === 'reject' ? 'rejected' : 'failed';
      await client.query(
        `UPDATE payments
            SET status = $2,
                amount_received = 0,
                paid_at = NULL,
                verified_by = $3,
                verified_at = now(),
                recorded_by = $3,
                rejection_reason = $4,
                notes = COALESCE($5, notes)
          WHERE order_id = $1`,
        [orderId, nextStatus, req.admin.id, reason || null, notes],
      );
    }
  });

  await audit(req, 'payment_verify', 'order', orderId, { action: b.action });
  res.json({ ok: true, order: await O.getOrderAdmin(orderId, req.scope) });
}));

module.exports = router;
