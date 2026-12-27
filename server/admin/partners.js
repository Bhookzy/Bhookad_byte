'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound, conflict, todayStr } = require('../lib/util');
const config = require('../config');
const A = require('../lib/analytics');
const { text, optText, id } = require('../lib/schemas');
const { getSettings, saveGroup } = require('../lib/settings');
const { requireOwner, audit } = require('../middleware/auth');
const { round2, calculateDeliverySplit, getPartnerWallet } = require('../lib/partnerLedger');

const router = express.Router();
const DOC_TYPES = ['photo', 'aadhaar', 'pan', 'dl', 'dl_back', 'rc'];

// Program configuration & policies (Owner controls commission %, min withdrawal, EV compliance & T&C)
router.get('/program', asyncH(async (req, res) => {
  const s = await getSettings();
  res.json(s.partner_program);
}));

router.put('/program', requireOwner, asyncH(async (req, res) => {
  const b = parse(z.object({
    commission_pct: z.coerce.number().int().min(1).max(100),
    min_withdrawal: z.coerce.number().int().min(50).max(50000),
    ev_requires_license_rc: z.union([z.boolean(), z.string()]).optional().transform((v) => v === true || v === 'true' || v === '1'),
    free_delivery_incentive: z.coerce.number().min(0).max(500).optional().default(0),
    advance_notice_days: z.coerce.number().int().min(0).max(90),
    policy_version: text(1, 20),
    policy_notice: text(5, 500),
    terms_text: z.string().trim().min(20).max(15000),
  }), req.body);
  const payload = { ...b, policy_updated_at: new Date().toISOString() };
  await saveGroup('partner_program', payload, req.admin.id);
  await audit(req, 'partner.program_update', 'settings', 'partner_program', {
    commission_pct: b.commission_pct,
    min_withdrawal: b.min_withdrawal,
    ev_requires_license_rc: b.ev_requires_license_rc,
    policy_version: b.policy_version,
  });
  res.json(payload);
}));

// Delivery Partner Today & Period Settlement Ledger (exact ₹.paise precision via partner_ledger)
router.get('/settlements', asyncH(async (req, res) => {
  const q = req.query;
  const isAll = q.range === 'all';
  const range = isAll ? { range: 'all', from: null, to: null, label: 'All time' } : A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const today = todayStr();
  const params = [config.timezone, today];
  let ledgerPeriodCond = `l.entry_type IN ('delivery_earning', 'free_delivery_incentive', 'reversal')`;
  let ordPeriodCond = `o.status = 'delivered'`;
  if (range.from && range.to) {
    params.push(range.from, range.to);
    ledgerPeriodCond += ` AND (l.created_at AT TIME ZONE $1)::date BETWEEN $3::date AND $4::date`;
    ordPeriodCond += ` AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date BETWEEN $3::date AND $4::date`;
  }

  const rows = (await db.query(
    `SELECT dp.id, dp.partner_code, dp.full_name, dp.phone, dp.vehicle_category, dp.vehicle_type,
            dp.status, dp.is_online, dp.bank_verified, dp.upi_id, dp.bank_account_holder,
            dp.bank_account_number, dp.bank_ifsc,
            (SELECT COUNT(*)::int FROM orders o
              WHERE o.delivery_partner_id = dp.id AND o.status = 'delivered'
                AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date = $2::date) AS today_deliveries,
            (SELECT COALESCE(SUM(l.delivery_charge) FILTER (WHERE l.entry_type = 'delivery_earning'), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND (l.created_at AT TIME ZONE $1)::date = $2::date) AS today_delivery_fees,
            (SELECT COALESCE(SUM(l.partner_amount) FILTER (WHERE l.entry_type IN ('delivery_earning','free_delivery_incentive','reversal')), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND (l.created_at AT TIME ZONE $1)::date = $2::date) AS today_partner_share,
            (SELECT COALESCE(SUM(l.company_amount) FILTER (WHERE l.entry_type = 'delivery_earning'), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND (l.created_at AT TIME ZONE $1)::date = $2::date) AS today_company_share,
            (SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND ${ordPeriodCond}) AS period_deliveries,
            (SELECT COALESCE(SUM(l.delivery_charge) FILTER (WHERE l.entry_type = 'delivery_earning'), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND ${ledgerPeriodCond}) AS period_delivery_fees,
            (SELECT COALESCE(SUM(l.partner_amount), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND ${ledgerPeriodCond}) AS period_partner_share,
            (SELECT COALESCE(SUM(l.company_amount) FILTER (WHERE l.entry_type = 'delivery_earning'), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id AND ${ledgerPeriodCond}) AS period_company_share,
            (SELECT COALESCE(SUM(l.partner_amount) FILTER (WHERE l.entry_type IN ('delivery_earning','free_delivery_incentive','adjustment','reversal')), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id) AS lifetime_earned,
            (SELECT COALESCE(SUM(l.company_amount) FILTER (WHERE l.entry_type = 'delivery_earning'), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id) AS lifetime_company_revenue,
            (SELECT COALESCE(SUM(w.amount), 0)::numeric(10,2) FROM partner_withdrawals w WHERE w.partner_id = dp.id AND w.status = 'paid') AS total_paid,
            (SELECT COALESCE(SUM(w.amount), 0)::numeric(10,2) FROM partner_withdrawals w WHERE w.partner_id = dp.id AND w.status IN ('pending','approved','processing')) AS pending_payouts
       FROM delivery_partners dp
      ORDER BY today_deliveries DESC, period_deliveries DESC, dp.created_at DESC`,
    params,
  )).rows.map((r) => {
    const lifetimeEarned = round2(r.lifetime_earned);
    const totalPaid = round2(r.total_paid);
    const pendingPayouts = round2(r.pending_payouts);
    return {
      ...r,
      today_delivery_fees: round2(r.today_delivery_fees),
      today_partner_share: round2(r.today_partner_share),
      today_company_share: round2(r.today_company_share),
      period_delivery_fees: round2(r.period_delivery_fees),
      period_partner_share: round2(r.period_partner_share),
      period_company_share: round2(r.period_company_share),
      lifetime_earned: lifetimeEarned,
      lifetime_company_revenue: round2(r.lifetime_company_revenue),
      total_paid: totalPaid,
      pending_payouts: pendingPayouts,
      balance_due: Math.max(0, round2(lifetimeEarned - totalPaid - pendingPayouts)),
    };
  });

  const totals = rows.reduce((t, r) => ({
    today_deliveries: t.today_deliveries + r.today_deliveries,
    today_delivery_fees: round2(t.today_delivery_fees + r.today_delivery_fees),
    today_partner_share: round2(t.today_partner_share + r.today_partner_share),
    today_company_share: round2(t.today_company_share + r.today_company_share),
    period_deliveries: t.period_deliveries + r.period_deliveries,
    period_partner_share: round2(t.period_partner_share + r.period_partner_share),
    period_company_share: round2(t.period_company_share + r.period_company_share),
    lifetime_company_revenue: round2(t.lifetime_company_revenue + r.lifetime_company_revenue),
    total_paid: round2(t.total_paid + r.total_paid),
    balance_due: round2(t.balance_due + r.balance_due),
  }), {
    today_deliveries: 0, today_delivery_fees: 0, today_partner_share: 0, today_company_share: 0,
    period_deliveries: 0, period_partner_share: 0, period_company_share: 0, lifetime_company_revenue: 0,
    total_paid: 0, balance_due: 0,
  });

  res.json({ range, today_date: today, rows, totals });
}));

// Direct Admin Payout Settlement for a Delivery Partner
router.post('/:id/settle', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({
    amount: z.coerce.number().positive('Enter payout amount').max(100000),
    payout_method: z.enum(['upi', 'bank']),
    transaction_ref: text(2, 120),
    admin_note: optText(300),
  }), req.body);

  const settleAmt = round2(b.amount);
  const settings = await getSettings();

  const row = await db.tx(async (client) => {
    const dp = (await client.query('SELECT * FROM delivery_partners WHERE id = $1 FOR UPDATE', [partnerId])).rows[0];
    if (!dp) throw notFound('Delivery partner not found.');
    const wallet = await getPartnerWallet(client, partnerId, settings);
    if (settleAmt > wallet.available_balance) {
      throw conflict(`Cannot settle ₹${settleAmt.toFixed(2)}: partner balance due is only ₹${wallet.available_balance.toFixed(2)}.`, 'EXCEEDS_DUE');
    }
    const details = b.payout_method === 'upi'
      ? (dp.upi_id || `Phone UPI (${dp.phone})`)
      : `${dp.bank_account_holder || dp.full_name} · ${dp.bank_account_number || 'Bank'} (${dp.bank_ifsc || '-'})`;

    const ins = await client.query(
      `INSERT INTO partner_withdrawals (partner_id, amount, payout_method, payout_details, status, transaction_ref, admin_note, processed_by, processed_at)
       VALUES ($1, $2, $3, $4, 'paid', $5, $6, $7, now()) RETURNING *`,
      [partnerId, settleAmt, b.payout_method, details, b.transaction_ref, b.admin_note || 'Settled by Admin', req.admin.id],
    );
    return { ...ins.rows[0], amount: round2(ins.rows[0].amount) };
  });

  await audit(req, 'partner.direct_settle', 'partner_withdrawal', row.id, { partner_id: partnerId, amount: settleAmt, transaction_ref: b.transaction_ref });
  res.status(201).json({ settlement: row });
}));

// List all withdrawal requests
router.get('/withdrawals', asyncH(async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const params = [];
  const where = status ? (params.push(status), `WHERE w.status = $1`) : '';
  const rows = (await db.query(
    `SELECT w.*, dp.full_name AS partner_name, dp.partner_code, dp.phone AS partner_phone,
            dp.bank_verified, dp.bank_account_holder, dp.bank_account_number, dp.bank_ifsc, dp.upi_id
       FROM partner_withdrawals w
       JOIN delivery_partners dp ON dp.id = w.partner_id
       ${where}
      ORDER BY CASE w.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'processing' THEN 2 ELSE 3 END, w.created_at DESC
      LIMIT 150`,
    params,
  )).rows.map((w) => ({ ...w, amount: round2(w.amount) }));
  res.json({ rows });
}));

// Approve / Mark Processing / Mark Paid / Reject a withdrawal request
router.patch('/withdrawals/:id', requireOwner, asyncH(async (req, res) => {
  const wdId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['approved', 'processing', 'paid', 'rejected']),
    transaction_ref: optText(120),
    admin_note: optText(300),
  }), req.body);

  if (b.status === 'paid' && !b.transaction_ref) {
    throw badRequest('Enter a UPI/Bank transaction reference ID to mark this payout as Paid.', 'REF_REQUIRED');
  }

  const row = await db.tx(async (client) => {
    const cur = (await client.query('SELECT * FROM partner_withdrawals WHERE id = $1 FOR UPDATE', [wdId])).rows[0];
    if (!cur) throw notFound('Withdrawal request not found.');
    if (['paid', 'rejected'].includes(cur.status)) {
      throw conflict(`This withdrawal has already been marked "${cur.status}".`, 'ALREADY_PROCESSED');
    }

    const validNext = {
      pending: ['approved', 'processing', 'paid', 'rejected'],
      approved: ['processing', 'paid', 'rejected'],
      processing: ['paid', 'rejected'],
    };
    if (!validNext[cur.status]?.includes(b.status)) {
      throw conflict(`Cannot transition withdrawal from "${cur.status}" to "${b.status}".`, 'BAD_TRANSITION');
    }

    const upd = (await client.query(
      `UPDATE partner_withdrawals
          SET status = $2,
              transaction_ref = COALESCE($3, transaction_ref),
              admin_note = COALESCE($4, admin_note),
              processed_by = $5,
              processed_at = CASE WHEN $2 IN ('paid', 'rejected') THEN now() ELSE processed_at END
        WHERE id = $1 RETURNING *`,
      [wdId, b.status, b.transaction_ref || null, b.admin_note || null, req.admin.id],
    )).rows[0];
    return { ...upd, amount: round2(upd.amount) };
  });

  await audit(req, `partner.withdrawal_${b.status}`, 'partner_withdrawal', wdId, { amount: row.amount, transaction_ref: b.transaction_ref || null });
  res.json({ withdrawal: row });
}));

// Support tickets list + Admin reply
router.get('/tickets', asyncH(async (req, res) => {
  const rows = (await db.query(
    `SELECT t.*, dp.full_name AS partner_name, dp.partner_code, dp.phone AS partner_phone
       FROM partner_tickets t
       JOIN delivery_partners dp ON dp.id = t.partner_id
      ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, t.created_at DESC
      LIMIT 100`,
  )).rows;
  res.json({ rows });
}));

router.patch('/tickets/:id', asyncH(async (req, res) => {
  const ticketId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['open', 'in_progress', 'resolved']),
    admin_reply: optText(1500),
  }), req.body);
  const row = (await db.query(
    `UPDATE partner_tickets SET status = $2, admin_reply = COALESCE($3, admin_reply), updated_at = now() WHERE id = $1 RETURNING *`,
    [ticketId, b.status, b.admin_reply || null],
  )).rows[0];
  if (!row) throw notFound('Ticket not found');
  await audit(req, 'partner.ticket_update', 'partner_ticket', ticketId, { status: b.status });
  res.json({ ticket: row });
}));

// Assign (or unassign) an Approved Delivery Partner to an active Order
router.post('/assign-order', asyncH(async (req, res) => {
  const b = parse(z.object({
    order_id: id,
    partner_id: id.nullable(),
  }), req.body);

  const settings = await getSettings();
  const rate = Number(settings.partner_program?.commission_pct ?? 75);
  const incentive = Number(settings.partner_program?.free_delivery_incentive ?? 0);

  await db.tx(async (client) => {
    const order = (await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [b.order_id])).rows[0];
    if (!order) throw notFound('Order not found');
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw conflict('Delivered or cancelled orders cannot be reassigned.', 'ORDER_CLOSED');
    }

    if (b.partner_id === null) {
      await client.query(
        `UPDATE orders
            SET delivery_partner_id = NULL, delivery_stage = 'unassigned',
                partner_assigned_at = NULL, partner_commission_rate = NULL, partner_earning = 0
          WHERE id = $1`,
        [b.order_id],
      );
    } else {
      const partner = (await client.query('SELECT * FROM delivery_partners WHERE id = $1', [b.partner_id])).rows[0];
      if (!partner) throw notFound('Delivery partner not found');
      if (partner.status !== 'approved') throw conflict('Only approved delivery partners can be assigned orders.', 'PARTNER_NOT_APPROVED');
      const split = calculateDeliverySplit(order.delivery_fee || 0, rate, incentive);
      await client.query(
        `UPDATE orders
            SET delivery_partner_id = $2,
                delivery_stage = 'assigned',
                partner_assigned_at = now(),
                partner_commission_rate = $3,
                partner_earning = $4
          WHERE id = $1`,
        [b.order_id, b.partner_id, split.partner_share_pct, split.partner_earning],
      );
      await client.query('DELETE FROM partner_order_rejections WHERE order_id = $1 AND partner_id = $2', [b.order_id, b.partner_id]);
      await client.query(
        `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$2,$3,$4)`,
        [b.order_id, order.status, req.admin.id, `Assigned to Delivery Partner ${partner.full_name} (${partner.partner_code})`],
      );
    }
  });

  await audit(req, 'order.assign_partner', 'order', b.order_id, { partner_id: b.partner_id });
  res.json({ ok: true });
}));

// List all Delivery Partners + Live Assignments overview
router.get('/', asyncH(async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const q = req.query.q ? String(req.query.q).trim() : null;
  const clauses = [];
  const params = [];
  if (status) { params.push(status); clauses.push(`dp.status = $${params.length}`); }
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    clauses.push(`(dp.full_name ILIKE $${params.length} OR dp.phone LIKE $${params.length} OR dp.partner_code ILIKE $${params.length} OR COALESCE(dp.city, '') ILIKE $${params.length})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = (await db.query(
    `SELECT dp.id, dp.partner_code, dp.full_name, dp.phone, dp.email, dp.city, dp.pin_code,
            dp.vehicle_category, dp.vehicle_type, dp.vehicle_ev_exempt, dp.vehicle_number,
            dp.status, dp.is_online, dp.bank_verified, dp.correction_note, dp.rejection_reason,
            dp.created_at, dp.verified_at, dp.upi_id, dp.bank_account_holder, dp.bank_account_number, dp.bank_ifsc,
            (SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND o.status = 'delivered') AS completed_deliveries,
            (SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = dp.id AND o.status NOT IN ('delivered','cancelled')) AS active_deliveries,
            (SELECT COALESCE(SUM(l.partner_amount) FILTER (WHERE l.entry_type IN ('delivery_earning','free_delivery_incentive','adjustment','reversal')), 0)::numeric(10,2)
               FROM partner_ledger l WHERE l.partner_id = dp.id) AS total_earnings,
            (SELECT COALESCE(SUM(w.amount), 0)::numeric(10,2) FROM partner_withdrawals w WHERE w.partner_id = dp.id AND w.status = 'paid') AS total_paid_out,
            (SELECT COALESCE(SUM(w.amount), 0)::numeric(10,2) FROM partner_withdrawals w WHERE w.partner_id = dp.id AND w.status IN ('pending','approved','processing')) AS pending_payouts
       FROM delivery_partners dp
      ${where}
      ORDER BY CASE dp.status WHEN 'pending' THEN 0 WHEN 'correction_requested' THEN 1 WHEN 'approved' THEN 2 WHEN 'suspended' THEN 3 ELSE 4 END, dp.created_at DESC
      LIMIT 200`,
    params,
  )).rows.map((r) => ({
    ...r,
    total_earnings: round2(r.total_earnings),
    total_paid_out: round2(r.total_paid_out),
    pending_payouts: round2(r.pending_payouts),
    available_balance: Math.max(0, round2(Number(r.total_earnings || 0) - Number(r.total_paid_out || 0) - Number(r.pending_payouts || 0))),
  }));

  const counts = (await db.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
       COUNT(*) FILTER (WHERE status = 'correction_requested')::int AS correction_requested,
       COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
       COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended,
       COUNT(*) FILTER (WHERE is_online = true AND status = 'approved')::int AS online_now,
       (SELECT COUNT(*)::int FROM partner_withdrawals WHERE status IN ('pending','approved','processing')) AS pending_withdrawals,
       (SELECT COUNT(*)::int FROM partner_tickets WHERE status IN ('open', 'in_progress')) AS open_tickets,
       (SELECT COUNT(*)::int FROM orders WHERE status IN ('confirmed','preparing','ready_for_pickup','out_for_delivery') AND delivery_partner_id IS NOT NULL) AS live_deliveries
       FROM delivery_partners`,
  )).rows[0];

  const liveAssignments = (await db.query(
    `SELECT o.id, o.order_code, o.restaurant_name, o.customer_name, o.address_area,
            o.status, o.delivery_stage, o.delivery_fee, o.partner_earning, o.delivery_distance_km,
            o.partner_assigned_at, o.partner_accepted_at, o.partner_reached_pickup_at,
            o.partner_picked_up_at, o.out_for_delivery_at,
            dp.id AS partner_id, dp.full_name AS partner_name, dp.partner_code, dp.phone AS partner_phone
       FROM orders o
       LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
      WHERE o.status IN ('confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery')
      ORDER BY CASE WHEN o.delivery_partner_id IS NULL THEN 0 ELSE 1 END, o.created_at DESC
      LIMIT 40`,
  )).rows.map((o) => ({
    ...o,
    delivery_fee: round2(o.delivery_fee),
    partner_earning: round2(o.partner_earning),
  }));

  res.json({ rows, counts, live_assignments: liveAssignments });
}));

// Full Partner Details including KYC documents, Wallet Breakdown, Orders & Ledger
router.get('/:id', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const dp = (await db.query('SELECT * FROM delivery_partners WHERE id = $1', [partnerId])).rows[0];
  if (!dp) throw notFound('Delivery partner not found');
  const s = await getSettings();

  const docs = (await db.query('SELECT doc_type, mime_type, uploaded_at FROM partner_documents WHERE partner_id = $1 ORDER BY doc_type', [partnerId])).rows;
  const wallet = await getPartnerWallet(db, partnerId, s);
  const orders = (await db.query(
    `SELECT id, order_code, restaurant_name, customer_name, address_area, status, delivery_stage,
            delivery_fee, partner_commission_rate, partner_earning, delivery_distance_km,
            partner_assigned_at, partner_accepted_at, partner_reached_pickup_at, partner_picked_up_at,
            out_for_delivery_at, created_at, delivered_at
       FROM orders WHERE delivery_partner_id = $1 ORDER BY created_at DESC LIMIT 35`,
    [partnerId],
  )).rows.map((o) => ({ ...o, delivery_fee: round2(o.delivery_fee), partner_earning: round2(o.partner_earning) }));

  const ledger = (await db.query(
    `SELECT l.*, o.order_code
       FROM partner_ledger l
       LEFT JOIN orders o ON o.id = l.order_id
      WHERE l.partner_id = $1
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 40`,
    [partnerId],
  )).rows.map((l) => ({
    ...l,
    delivery_charge: round2(l.delivery_charge),
    partner_amount: round2(l.partner_amount),
    company_amount: round2(l.company_amount),
  }));

  const withdrawals = (await db.query(
    `SELECT id, amount, payout_method, payout_details, status, transaction_ref, admin_note, created_at, processed_at
       FROM partner_withdrawals WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [partnerId],
  )).rows.map((w) => ({ ...w, amount: round2(w.amount) }));

  const { password_hash, aadhaar_hash, ...safe } = dp;
  res.json({ partner: safe, documents: docs, wallet, orders, ledger, withdrawals });
}));

// View uploaded KYC Document (Admin-only)
router.get('/:id/documents/:docType', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const docType = String(req.params.docType || '').toLowerCase();
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found');
  const row = (await db.query('SELECT mime_type, file_data FROM partner_documents WHERE partner_id = $1 AND doc_type = $2', [partnerId, docType])).rows[0];
  if (!row) throw notFound('Document not uploaded');
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(row.file_data);
}));

// Verify or unverify partner's Bank Account details
router.patch('/:id/bank-verify', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({ bank_verified: z.boolean() }), req.body);
  const row = (await db.query(
    `UPDATE delivery_partners
        SET bank_verified = $2,
            bank_verified_by = CASE WHEN $2 THEN $3 ELSE NULL END,
            bank_verified_at = CASE WHEN $2 THEN now() ELSE NULL END
      WHERE id = $1 RETURNING id, bank_verified, bank_verified_at`,
    [partnerId, b.bank_verified, req.admin.id],
  )).rows[0];
  if (!row) throw notFound('Delivery partner not found');
  await audit(req, b.bank_verified ? 'partner.bank_verify' : 'partner.bank_unverify', 'delivery_partner', partnerId);
  res.json(row);
}));

// Approve / Request Corrections / Reject / Suspend Partner
router.post('/:id/status', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['approved', 'correction_requested', 'rejected', 'suspended', 'pending']),
    reason: optText(400),
  }), req.body);
  if (['rejected', 'suspended', 'correction_requested'].includes(b.status) && !b.reason) {
    throw badRequest('Please enter a reason or document correction instruction for the partner.', 'REASON_REQUIRED');
  }

  const row = (await db.query(
    `UPDATE delivery_partners
        SET status = $2,
            rejection_reason = CASE WHEN $2 IN ('rejected', 'suspended') THEN $3 WHEN $2 = 'approved' THEN NULL ELSE rejection_reason END,
            correction_note = CASE WHEN $2 = 'correction_requested' THEN $3 WHEN $2 = 'approved' THEN NULL ELSE correction_note END,
            is_online = CASE WHEN $2 <> 'approved' THEN false ELSE is_online END,
            verified_by = CASE WHEN $2 = 'approved' THEN $4 ELSE verified_by END,
            verified_at = CASE WHEN $2 = 'approved' THEN COALESCE(verified_at, now()) ELSE verified_at END
      WHERE id = $1 RETURNING id, partner_code, full_name, status, rejection_reason, correction_note`,
    [partnerId, b.status, b.reason || null, req.admin.id],
  )).rows[0];
  if (!row) throw notFound('Delivery partner not found');

  await audit(req, `partner.${b.status}`, 'delivery_partner', partnerId, { reason: b.reason || null });
  res.json({ partner: row });
}));

module.exports = router;
