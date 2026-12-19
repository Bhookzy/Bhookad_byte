'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound, conflict } = require('../lib/util');
const { text, optText, id } = require('../lib/schemas');
const { getSettings, saveGroup } = require('../lib/settings');
const { requireOwner, audit } = require('../middleware/auth');

const router = express.Router();
const DOC_TYPES = ['photo', 'aadhaar', 'pan', 'dl'];

// Program configuration & policies (Owner controls commission % and Terms & Conditions)
router.get('/program', asyncH(async (req, res) => {
  const s = await getSettings();
  res.json(s.partner_program);
}));

router.put('/program', requireOwner, asyncH(async (req, res) => {
  const b = parse(z.object({
    commission_pct: z.coerce.number().int().min(1).max(100),
    min_withdrawal: z.coerce.number().int().min(10).max(50000),
    advance_notice_days: z.coerce.number().int().min(0).max(90),
    policy_version: text(1, 20),
    policy_notice: text(5, 500),
    terms_text: z.string().trim().min(20).max(15000),
  }), req.body);
  await saveGroup('partner_program', b, req.admin.id);
  await audit(req, 'partner.program_update', 'settings', 'partner_program', {
    commission_pct: b.commission_pct,
    policy_version: b.policy_version,
  });
  res.json(b);
}));

// Delivery partner withdrawals & payout history
router.get('/withdrawals', asyncH(async (req, res) => {
  const status = req.query.status && ['pending', 'paid', 'rejected'].includes(req.query.status) ? req.query.status : null;
  const params = [];
  let where = '1=1';
  if (status) { params.push(status); where = `w.status = $${params.length}`; }
  const rows = (await db.query(
    `SELECT w.*, dp.partner_code, dp.full_name, dp.phone, dp.upi_id, dp.bank_account_holder, dp.bank_account_number, dp.bank_ifsc,
            u.full_name AS processed_by_name
       FROM partner_withdrawals w
       JOIN delivery_partners dp ON dp.id = w.partner_id
       LEFT JOIN users u ON u.id = w.processed_by
      WHERE ${where}
      ORDER BY (w.status = 'pending') DESC, w.created_at DESC
      LIMIT 100`,
    params,
  )).rows;
  res.json(rows);
}));

router.post('/withdrawals/:id', requireOwner, asyncH(async (req, res) => {
  const wdId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['paid', 'rejected']),
    transaction_ref: optText(120),
    admin_note: optText(300),
  }), req.body);
  if (b.status === 'paid' && !b.transaction_ref) {
    throw badRequest('Enter the UPI/Bank transaction reference ID before marking paid.', 'REF_REQUIRED');
  }
  const updated = await db.tx(async (client) => {
    const cur = (await client.query('SELECT * FROM partner_withdrawals WHERE id = $1 FOR UPDATE', [wdId])).rows[0];
    if (!cur) throw notFound('Withdrawal request not found.');
    if (cur.status !== 'pending') throw conflict('This withdrawal has already been processed.');
    return (await client.query(
      `UPDATE partner_withdrawals
          SET status = $2, transaction_ref = $3, admin_note = $4, processed_by = $5, processed_at = now()
        WHERE id = $1 RETURNING *`,
      [wdId, b.status, b.transaction_ref || null, b.admin_note || null, req.admin.id],
    )).rows[0];
  });
  await audit(req, 'partner.withdrawal_process', 'partner_withdrawal', wdId, { status: b.status, amount: updated.amount });
  res.json(updated);
}));

// Delivery partner support tickets
router.get('/tickets', asyncH(async (req, res) => {
  const rows = (await db.query(
    `SELECT t.*, dp.partner_code, dp.full_name, dp.phone
       FROM partner_tickets t
       JOIN delivery_partners dp ON dp.id = t.partner_id
      ORDER BY (t.status != 'resolved') DESC, t.created_at DESC
      LIMIT 100`,
  )).rows;
  res.json(rows);
}));

router.post('/tickets/:id', asyncH(async (req, res) => {
  const ticketId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['open', 'in_progress', 'resolved']),
    admin_reply: optText(1000, true),
  }), req.body);
  const row = (await db.query(
    `UPDATE partner_tickets SET status = $2, admin_reply = COALESCE($3, admin_reply) WHERE id = $1 RETURNING *`,
    [ticketId, b.status, b.admin_reply],
  )).rows[0];
  if (!row) throw notFound('Ticket not found.');
  await audit(req, 'partner.ticket_update', 'partner_ticket', ticketId, { status: b.status });
  res.json(row);
}));

// Assign an approved delivery partner to an order
router.post('/assign-order', asyncH(async (req, res) => {
  const b = parse(z.object({
    order_id: id,
    partner_id: z.union([id, z.null()]),
  }), req.body);
  const settings = await getSettings();
  const rate = Number(settings.partner_program?.commission_pct ?? 75);

  const out = await db.tx(async (client) => {
    const ord = (await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [b.order_id])).rows[0];
    if (!ord) throw notFound('Order not found.');
    if (!req.scope.all && !req.scope.restaurantIds.includes(ord.restaurant_id)) {
      throw notFound('Order not found.');
    }
    if (ord.status === 'cancelled') throw conflict('Cannot assign a delivery partner to a cancelled order.');

    if (b.partner_id === null) {
      await client.query(
        `UPDATE orders SET delivery_partner_id = NULL, partner_assigned_at = NULL, partner_commission_rate = NULL, partner_earning = 0 WHERE id = $1`,
        [ord.id],
      );
      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$2,$3,$4)`,
        [ord.id, ord.status, req.admin.id, 'Delivery partner unassigned'],
      );
      return { order_id: ord.id, partner: null };
    }

    const partner = (await client.query('SELECT id, partner_code, full_name, phone, status FROM delivery_partners WHERE id = $1', [b.partner_id])).rows[0];
    if (!partner) throw notFound('Delivery partner not found.');
    if (partner.status !== 'approved') throw conflict(`Partner ${partner.partner_code} is "${partner.status}". Only approved partners can be assigned.`);

    const earning = ord.status === 'delivered' ? Math.round(((ord.delivery_fee || 0) * rate) / 100) : 0;
    await client.query(
      `UPDATE orders
          SET delivery_partner_id = $2, partner_assigned_at = now(), partner_commission_rate = $3, partner_earning = $4
        WHERE id = $1`,
      [ord.id, partner.id, rate, earning],
    );
    await client.query(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$2,$3,$4)`,
      [ord.id, ord.status, req.admin.id, `Assigned delivery partner ${partner.full_name} (${partner.partner_code}) at ${rate}% delivery fee share`],
    );
    return { order_id: ord.id, partner };
  });
  await audit(req, 'order.assign_partner', 'order', b.order_id, { partner_id: b.partner_id });
  res.json(out);
}));

// List delivery partners + aggregate stats
router.get('/', asyncH(async (req, res) => {
  const status = req.query.status && ['pending', 'approved', 'rejected', 'suspended'].includes(req.query.status) ? req.query.status : null;
  const q = req.query.q ? String(req.query.q).trim() : '';
  const params = [];
  const conds = [];
  if (status) { params.push(status); conds.push(`dp.status = $${params.length}`); }
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    const n = params.length;
    conds.push(`(dp.partner_code ILIKE $${n} OR dp.full_name ILIKE $${n} OR dp.phone LIKE $${n} OR dp.email ILIKE $${n})`);
  }
  const where = conds.length ? conds.join(' AND ') : '1=1';

  const rows = (await db.query(
    `SELECT dp.id, dp.partner_code, dp.full_name, dp.phone, dp.email, dp.vehicle_type, dp.vehicle_number,
            dp.aadhaar_masked, dp.pan_number, dp.dl_number, dp.upi_id, dp.bank_account_number, dp.bank_ifsc,
            dp.status, dp.rejection_reason, dp.verified_at, dp.last_login_at, dp.created_at,
            (SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND o.status = 'delivered') AS delivered_count,
            (SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND o.status NOT IN ('delivered','cancelled')) AS active_count,
            (SELECT COALESCE(SUM(o.partner_earning), 0)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND o.status = 'delivered') AS total_earnings,
            (SELECT COALESCE(SUM(w.amount), 0)::int FROM partner_withdrawals w WHERE w.partner_id = dp.id AND w.status = 'paid') AS total_paid_out
       FROM delivery_partners dp
      WHERE ${where}
      ORDER BY (dp.status = 'pending') DESC, dp.created_at DESC
      LIMIT 200`,
    params,
  )).rows;

  const summary = (await db.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_partners,
            COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_partners,
            COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_partners,
            (SELECT COUNT(*)::int FROM partner_withdrawals WHERE status = 'pending') AS pending_withdrawals,
            (SELECT COUNT(*)::int FROM partner_tickets WHERE status != 'resolved') AS open_tickets
       FROM delivery_partners`,
  )).rows[0];

  res.json({ rows, summary });
}));

// Single partner detail
router.get('/:id', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const partner = (await db.query(
    `SELECT id, partner_code, full_name, phone, email, address, emergency_contact, vehicle_type, vehicle_number,
            aadhaar_masked, pan_number, dl_number, bank_account_holder, bank_account_number, bank_ifsc, upi_id,
            status, rejection_reason, terms_accepted_at, terms_version, verified_at, last_login_at, created_at
       FROM delivery_partners WHERE id = $1`,
    [partnerId],
  )).rows[0];
  if (!partner) throw notFound('Delivery partner not found.');
  const docs = (await db.query('SELECT doc_type, size_bytes, created_at FROM partner_documents WHERE partner_id = $1', [partnerId])).rows;
  const deliveries = (await db.query(
    `SELECT id, order_code, status, delivery_fee, partner_commission_rate, partner_earning, created_at, delivered_at
       FROM orders WHERE delivery_partner_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [partnerId],
  )).rows;
  const withdrawals = (await db.query(
    `SELECT id, amount, payout_method, status, transaction_ref, created_at, processed_at
       FROM partner_withdrawals WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [partnerId],
  )).rows;
  res.json({ partner, docs, deliveries, withdrawals });
}));

// Private KYC document viewer (admin-authenticated only)
router.get('/:id/documents/:docType', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found.');
  const row = (await db.query(
    'SELECT mime, data FROM partner_documents WHERE partner_id = $1 AND doc_type = $2',
    [partnerId, docType],
  )).rows[0];
  if (!row) throw notFound('Document not found.');
  res.set({
    'Content-Type': row.mime,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(row.data);
}));

// Approve / Reject / Suspend / Set Pending
router.post('/:id/status', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['pending', 'approved', 'rejected', 'suspended']),
    reason: optText(300),
  }), req.body);
  if (['rejected', 'suspended'].includes(b.status) && !b.reason) {
    throw badRequest('Please enter a reason for rejecting or suspending this partner.', 'REASON_REQUIRED');
  }
  const updated = await db.tx(async (client) => {
    const row = (await client.query(
      `UPDATE delivery_partners
          SET status = $2,
              rejection_reason = $3,
              verified_by = CASE WHEN $2 = 'approved' THEN $4 ELSE verified_by END,
              verified_at = CASE WHEN $2 = 'approved' THEN now() ELSE verified_at END
        WHERE id = $1
        RETURNING id, partner_code, full_name, status, rejection_reason, verified_at`,
      [partnerId, b.status, b.status === 'approved' ? null : (b.reason || null), req.admin.id],
    )).rows[0];
    if (!row) throw notFound('Delivery partner not found.');
    if (['rejected', 'suspended'].includes(b.status)) {
      await client.query('DELETE FROM partner_sessions WHERE partner_id = $1', [partnerId]);
    }
    return row;
  });
  await audit(req, 'partner.status_change', 'delivery_partner', partnerId, { status: b.status, reason: b.reason || null });
  res.json(updated);
}));

module.exports = router;
