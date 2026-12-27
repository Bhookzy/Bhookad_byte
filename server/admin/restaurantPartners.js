'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound, conflict, slugify, todayStr } = require('../lib/util');
const config = require('../config');
const A = require('../lib/analytics');
const { text, optText, id } = require('../lib/schemas');
const { getSettings, saveGroup, bumpMenuVersion } = require('../lib/settings');
const { saveImage } = require('../lib/media');
const { requireOwner, audit } = require('../middleware/auth');

const router = express.Router();
const DOC_TYPES = ['restaurant_photo', 'owner_photo', 'fssai', 'pan', 'aadhaar'];

router.get('/program', asyncH(async (req, res) => {
  const s = await getSettings();
  res.json(s.restaurant_program);
}));

router.put('/program', requireOwner, asyncH(async (req, res) => {
  const b = parse(z.object({
    partner_share_pct: z.coerce.number().int().min(1).max(100),
    min_withdrawal: z.coerce.number().int().min(10).max(50000),
    advance_notice_days: z.coerce.number().int().min(0).max(90),
    policy_version: text(1, 20),
    policy_notice: text(5, 500),
    terms_text: z.string().trim().min(20).max(15000),
  }), req.body);
  await saveGroup('restaurant_program', b, req.admin.id);
  await audit(req, 'restaurant_partner.program_update', 'settings', 'restaurant_program', {
    partner_share_pct: b.partner_share_pct,
    policy_version: b.policy_version,
  });
  res.json(b);
}));

// Restaurant Partner Today & Period Settlement Ledger
router.get('/settlements', asyncH(async (req, res) => {
  const q = req.query;
  const isAll = q.range === 'all';
  const range = isAll ? { range: 'all', from: null, to: null, label: 'All time' } : A.resolveRange({ range: q.range || 'today', from: q.from, to: q.to });
  const today = todayStr();
  const params = [config.timezone, today];
  let periodCond = `o.status = 'delivered'`;
  if (range.from && range.to) {
    params.push(range.from, range.to);
    periodCond += ` AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date BETWEEN $3::date AND $4::date`;
  }

  const rows = (await db.query(
    `SELECT rp.id, rp.partner_code, rp.restaurant_name, rp.owner_name, rp.phone, rp.fssai_number,
            rp.restaurant_id, rp.status, rp.is_online, rp.upi_id, rp.bank_account_holder, rp.bank_account_number, rp.bank_ifsc,
            COUNT(*) FILTER (WHERE o.status = 'delivered' AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date = $2::date)::int AS today_orders,
            COALESCE(SUM(GREATEST(0, o.subtotal - COALESCE(o.coupon_discount, 0))) FILTER (WHERE o.status = 'delivered' AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date = $2::date), 0)::int AS today_food_total,
            COALESCE(SUM(o.restaurant_net_earning) FILTER (WHERE o.status = 'delivered' AND (COALESCE(o.delivered_at, o.created_at) AT TIME ZONE $1)::date = $2::date), 0)::int AS today_kitchen_share,
            COUNT(*) FILTER (WHERE ${periodCond})::int AS period_orders,
            COALESCE(SUM(GREATEST(0, o.subtotal - COALESCE(o.coupon_discount, 0))) FILTER (WHERE ${periodCond}), 0)::int AS period_food_total,
            COALESCE(SUM(o.restaurant_net_earning) FILTER (WHERE ${periodCond}), 0)::int AS period_kitchen_share,
            COALESCE(SUM(o.restaurant_net_earning) FILTER (WHERE o.status = 'delivered'), 0)::int AS lifetime_earned,
            (SELECT COALESCE(SUM(w.amount), 0)::int FROM restaurant_partner_withdrawals w WHERE w.partner_id = rp.id AND w.status = 'paid') AS total_paid,
            (SELECT COALESCE(SUM(w.amount), 0)::int FROM restaurant_partner_withdrawals w WHERE w.partner_id = rp.id AND w.status = 'pending') AS pending_payouts
       FROM restaurant_partners rp
       LEFT JOIN orders o ON o.restaurant_id = rp.restaurant_id
      GROUP BY rp.id
      ORDER BY today_orders DESC, period_orders DESC, rp.created_at DESC`,
    params,
  )).rows.map((r) => ({
    ...r,
    today_platform_fee: Math.max(0, (r.today_food_total || 0) - (r.today_kitchen_share || 0)),
    period_platform_fee: Math.max(0, (r.period_food_total || 0) - (r.period_kitchen_share || 0)),
    balance_due: Math.max(0, (r.lifetime_earned || 0) - (r.total_paid || 0) - (r.pending_payouts || 0)),
  }));

  const totals = rows.reduce((t, r) => ({
    today_orders: t.today_orders + r.today_orders,
    today_food_total: t.today_food_total + r.today_food_total,
    today_kitchen_share: t.today_kitchen_share + r.today_kitchen_share,
    today_platform_fee: t.today_platform_fee + r.today_platform_fee,
    period_orders: t.period_orders + r.period_orders,
    period_kitchen_share: t.period_kitchen_share + r.period_kitchen_share,
    total_paid: t.total_paid + r.total_paid,
    balance_due: t.balance_due + r.balance_due,
  }), { today_orders: 0, today_food_total: 0, today_kitchen_share: 0, today_platform_fee: 0, period_orders: 0, period_kitchen_share: 0, total_paid: 0, balance_due: 0 });

  res.json({ range, today_date: today, rows, totals });
}));

router.post('/:id/settle', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({
    amount: z.coerce.number().int().min(1, 'Enter payout amount'),
    payout_method: z.enum(['upi', 'bank']),
    transaction_ref: text(2, 120),
    admin_note: optText(300),
  }), req.body);

  const row = await db.tx(async (client) => {
    const rp = (await client.query('SELECT * FROM restaurant_partners WHERE id = $1 FOR UPDATE', [partnerId])).rows[0];
    if (!rp) throw notFound('Restaurant partner not found.');
    const earned = rp.restaurant_id ? ((await client.query(
      `SELECT COALESCE(SUM(restaurant_net_earning) FILTER (WHERE status = 'delivered'), 0)::int AS e FROM orders WHERE restaurant_id = $1`,
      [rp.restaurant_id],
    )).rows[0].e || 0) : 0;
    const paidOrPending = (await client.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status IN ('paid', 'pending')), 0)::int AS p FROM restaurant_partner_withdrawals WHERE partner_id = $1`,
      [partnerId],
    )).rows[0].p || 0;
    const available = Math.max(0, earned - paidOrPending);
    if (b.amount > available) throw badRequest(`Amount exceeds kitchen balance due (₹${available}).`, 'EXCEEDS_BALANCE');

    const details = b.payout_method === 'upi'
      ? { upi_id: rp.upi_id || 'Direct UPI' }
      : { account_holder: rp.bank_account_holder || rp.owner_name, account_number_masked: rp.bank_account_number ? `XXXX${rp.bank_account_number.slice(-4)}` : 'Bank', ifsc: rp.bank_ifsc || '' };

    return (await client.query(
      `INSERT INTO restaurant_partner_withdrawals (partner_id, amount, payout_method, payout_details, status, transaction_ref, admin_note, processed_by, processed_at)
       VALUES ($1,$2,$3,$4::jsonb,'paid',$5,$6,$7,now()) RETURNING *`,
      [partnerId, b.amount, b.payout_method, JSON.stringify(details), b.transaction_ref, b.admin_note || 'Direct Admin settlement', req.admin.id],
    )).rows[0];
  });
  await audit(req, 'restaurant_partner.direct_settle', 'restaurant_partner', partnerId, { amount: b.amount, ref: b.transaction_ref });
  res.status(201).json(row);
}));

router.get('/withdrawals', asyncH(async (req, res) => {
  const rows = (await db.query(
    `SELECT w.*, rp.partner_code, rp.restaurant_name, rp.owner_name, rp.phone, rp.upi_id,
            rp.bank_account_holder, rp.bank_account_number, rp.bank_ifsc
       FROM restaurant_partner_withdrawals w
       JOIN restaurant_partners rp ON rp.id = w.partner_id
      ORDER BY (w.status = 'pending') DESC, w.created_at DESC
      LIMIT 100`,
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
    const cur = (await client.query('SELECT * FROM restaurant_partner_withdrawals WHERE id = $1 FOR UPDATE', [wdId])).rows[0];
    if (!cur) throw notFound('Withdrawal request not found.');
    if (cur.status !== 'pending') throw conflict('This withdrawal has already been processed.');
    return (await client.query(
      `UPDATE restaurant_partner_withdrawals
          SET status = $2, transaction_ref = $3, admin_note = $4, processed_by = $5, processed_at = now()
        WHERE id = $1 RETURNING *`,
      [wdId, b.status, b.transaction_ref || null, b.admin_note || null, req.admin.id],
    )).rows[0];
  });
  await audit(req, 'restaurant_partner.withdrawal_process', 'restaurant_partner_withdrawal', wdId, { status: b.status, amount: updated.amount });
  res.json(updated);
}));

router.get('/tickets', asyncH(async (req, res) => {
  const rows = (await db.query(
    `SELECT t.*, rp.partner_code, rp.restaurant_name, rp.owner_name, rp.phone
       FROM restaurant_partner_tickets t
       JOIN restaurant_partners rp ON rp.id = t.partner_id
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
    `UPDATE restaurant_partner_tickets SET status = $2, admin_reply = COALESCE($3, admin_reply) WHERE id = $1 RETURNING *`,
    [ticketId, b.status, b.admin_reply],
  )).rows[0];
  if (!row) throw notFound('Ticket not found.');
  await audit(req, 'restaurant_partner.ticket_update', 'restaurant_partner_ticket', ticketId, { status: b.status });
  res.json(row);
}));

router.get('/', asyncH(async (req, res) => {
  const status = req.query.status && ['pending', 'approved', 'rejected', 'suspended'].includes(req.query.status) ? req.query.status : null;
  const vendorType = req.query.vendor_type && ['restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet', 'local'].includes(req.query.vendor_type) ? req.query.vendor_type : null;
  const q = req.query.q ? String(req.query.q).trim() : '';
  const params = [];
  const conds = [];
  if (status) { params.push(status); conds.push(`rp.status = $${params.length}`); }
  if (vendorType === 'local') { conds.push(`rp.vendor_type <> 'restaurant'`); }
  else if (vendorType) { params.push(vendorType); conds.push(`rp.vendor_type = $${params.length}`); }
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    const n = params.length;
    conds.push(`(rp.partner_code ILIKE $${n} OR rp.restaurant_name ILIKE $${n} OR rp.owner_name ILIKE $${n} OR rp.city_area ILIKE $${n} OR rp.phone LIKE $${n})`);
  }
  const where = conds.length ? conds.join(' AND ') : '1=1';

  const rows = (await db.query(
    `SELECT rp.id, rp.partner_code, rp.owner_name, rp.restaurant_name, rp.phone, rp.email, rp.city_area,
            rp.vendor_type, rp.food_scope, rp.service_areas,
            rp.fssai_number, rp.pan_number, rp.aadhaar_masked, rp.restaurant_id, rp.is_online,
            rp.status, rp.rejection_reason, rp.verified_at, rp.created_at,
            r.name AS linked_restaurant_name,
            (SELECT COUNT(*)::int FROM orders o WHERE o.restaurant_id = rp.restaurant_id AND o.status = 'delivered') AS delivered_count,
            (SELECT COALESCE(SUM(o.restaurant_net_earning), 0)::int FROM orders o WHERE o.restaurant_id = rp.restaurant_id AND o.status = 'delivered') AS total_earnings
       FROM restaurant_partners rp
       LEFT JOIN restaurants r ON r.id = rp.restaurant_id
      WHERE ${where}
      ORDER BY (rp.status = 'pending') DESC, rp.created_at DESC
      LIMIT 200`,
    params,
  )).rows;

  const summary = (await db.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_partners,
            COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_partners,
            COUNT(*) FILTER (WHERE status = 'approved' AND is_online)::int AS online_partners,
            (SELECT COUNT(*)::int FROM restaurant_partner_withdrawals WHERE status = 'pending') AS pending_withdrawals,
            (SELECT COUNT(*)::int FROM restaurant_partner_tickets WHERE status != 'resolved') AS open_tickets
       FROM restaurant_partners`,
  )).rows[0];

  res.json({ rows, summary });
}));

router.get('/:id', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const partner = (await db.query(
    `SELECT rp.*, r.name AS linked_restaurant_name
       FROM restaurant_partners rp
       LEFT JOIN restaurants r ON r.id = rp.restaurant_id
      WHERE rp.id = $1`,
    [partnerId],
  )).rows[0];
  if (!partner) throw notFound('Restaurant partner not found.');
  delete partner.password_hash;
  delete partner.aadhaar_hash;
  const docs = (await db.query('SELECT doc_type, size_bytes, created_at FROM restaurant_partner_documents WHERE partner_id = $1', [partnerId])).rows;
  const restaurants = (await db.query('SELECT id, name, area, vendor_type, food_scope FROM restaurants ORDER BY sort_order, id')).rows;
  const areas = (await db.query('SELECT id, name, short_name FROM delivery_zones WHERE is_active AND NOT is_custom_area ORDER BY sort_order, id')).rows;
  res.json({ partner, docs, restaurants, areas });
}));

router.get('/:id/documents/:docType', asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found.');
  const row = (await db.query(
    'SELECT mime, data FROM restaurant_partner_documents WHERE partner_id = $1 AND doc_type = $2',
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

router.post('/:id/status', requireOwner, asyncH(async (req, res) => {
  const partnerId = parse(id, req.params.id);
  const b = parse(z.object({
    status: z.enum(['pending', 'approved', 'rejected', 'suspended']),
    reason: optText(300),
    restaurant_id: z.union([id, z.null()]).optional(),
    vendor_type: z.enum(['restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet']).optional(),
    food_scope: z.enum(['veg', 'non_veg', 'both']).optional(),
    city_area: optText(80),
    service_areas: z.array(text(2, 80)).max(25).optional(),
  }), req.body);
  if (['rejected', 'suspended'].includes(b.status) && !b.reason) {
    throw badRequest('Please enter a reason for rejecting or suspending this vendor partner.', 'REASON_REQUIRED');
  }

  let savedPhotoUrl = null;
  if (b.status === 'approved') {
    const docRow = (await db.query(
      `SELECT data FROM restaurant_partner_documents WHERE partner_id = $1 AND doc_type = 'restaurant_photo'`,
      [partnerId],
    )).rows[0];
    if (docRow && docRow.data) {
      try {
        const img = await saveImage(docRow.data, req.admin.id);
        savedPhotoUrl = img.url;
      } catch (_) { /* optional */ }
    }
  }

  const updated = await db.tx(async (client) => {
    const cur = (await client.query('SELECT * FROM restaurant_partners WHERE id = $1 FOR UPDATE', [partnerId])).rows[0];
    if (!cur) throw notFound('Restaurant partner not found.');

    const nextType = b.vendor_type || cur.vendor_type || 'restaurant';
    const nextScope = b.food_scope || cur.food_scope || 'veg';
    const nextArea = b.city_area || cur.city_area;
    const nextAreas = b.service_areas !== undefined ? b.service_areas : (Array.isArray(cur.service_areas) ? cur.service_areas : []);

    let restId = b.restaurant_id !== undefined ? b.restaurant_id : cur.restaurant_id;

    if (b.status === 'approved') {
      if (!restId) {
        const base = slugify(cur.restaurant_name);
        let slug = base;
        for (let i = 0; i < 40; i++) {
          const cand = i === 0 ? base : `${base}-${i + 1}`;
          const exists = await client.query('SELECT id FROM restaurants WHERE slug = $1', [cand]);
          if (!exists.rows[0]) { slug = cand; break; }
        }
        const defaultDesc = nextType === 'restaurant'
          ? 'Fresh Kitchen on Bhookzy'
          : 'Fresh Local Food & Street Specialties on Bhookzy';
        const restRow = (await client.query(
          `INSERT INTO restaurants (
             slug, name, description, cuisine_text, food_scope, vendor_type, logo_url, cover_url, address, area, service_areas, phone, contact_numbers, maps_url,
             is_active, online_ordering_enabled, delivery_available
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10::text[],$11,$12::jsonb,$13,true,true,true)
           RETURNING id`,
          [
            slug, cur.restaurant_name, cur.description || defaultDesc, cur.cuisine_text || 'Local & Fresh Food',
            nextScope, nextType, savedPhotoUrl, cur.address, nextArea, nextAreas, cur.phone, JSON.stringify([cur.phone]), cur.maps_url || null,
          ],
        )).rows[0];
        restId = restRow.id;
        await client.query(
          `INSERT INTO restaurant_categories (restaurant_id, name, slug, is_active, sort_order) VALUES ($1,'Specials','specials',true,1)`,
          [restId],
        );
      } else {
        await client.query(
          `UPDATE restaurants
              SET is_active = true,
                  online_ordering_enabled = true,
                  vendor_type = $2,
                  food_scope = $3,
                  area = COALESCE($4, area),
                  service_areas = $5::text[]
            WHERE id = $1`,
          [restId, nextType, nextScope, nextArea || null, nextAreas],
        );
      }
      await bumpMenuVersion(client);
    } else if (['rejected', 'suspended'].includes(b.status)) {
      await client.query('DELETE FROM restaurant_partner_sessions WHERE partner_id = $1', [partnerId]);
      if (cur.restaurant_id) {
        await client.query(`UPDATE restaurants SET online_ordering_enabled = false WHERE id = $1`, [cur.restaurant_id]);
        await bumpMenuVersion(client);
      }
    }

    return (await client.query(
      `UPDATE restaurant_partners
          SET status = $2,
              rejection_reason = $3,
              restaurant_id = $4,
              vendor_type = $5,
              food_scope = $6,
              city_area = COALESCE($7, city_area),
              service_areas = $8::text[],
              is_online = CASE WHEN $2 = 'approved' THEN true ELSE false END,
              verified_by = CASE WHEN $2 = 'approved' THEN $9 ELSE verified_by END,
              verified_at = CASE WHEN $2 = 'approved' THEN now() ELSE verified_at END
        WHERE id = $1
        RETURNING id, partner_code, restaurant_name, restaurant_id, vendor_type, food_scope, city_area, service_areas, status, rejection_reason`,
      [partnerId, b.status, b.status === 'approved' ? null : (b.reason || null), restId, nextType, nextScope, nextArea || null, nextAreas, req.admin.id],
    )).rows[0];
  });

  if (req.app.locals.invalidateMenuCache) req.app.locals.invalidateMenuCache();
  await audit(req, 'restaurant_partner.status_change', 'restaurant_partner', partnerId, {
    status: b.status,
    restaurant_id: updated.restaurant_id,
    reason: b.reason || null,
  });
  res.json(updated);
}));

module.exports = router;
