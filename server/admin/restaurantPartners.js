'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { asyncH, parse, badRequest, notFound, conflict, slugify } = require('../lib/util');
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
  const q = req.query.q ? String(req.query.q).trim() : '';
  const params = [];
  const conds = [];
  if (status) { params.push(status); conds.push(`rp.status = $${params.length}`); }
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    const n = params.length;
    conds.push(`(rp.partner_code ILIKE $${n} OR rp.restaurant_name ILIKE $${n} OR rp.owner_name ILIKE $${n} OR rp.phone LIKE $${n})`);
  }
  const where = conds.length ? conds.join(' AND ') : '1=1';

  const rows = (await db.query(
    `SELECT rp.id, rp.partner_code, rp.owner_name, rp.restaurant_name, rp.phone, rp.email, rp.city_area,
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
  const restaurants = (await db.query('SELECT id, name, area FROM restaurants ORDER BY sort_order, id')).rows;
  res.json({ partner, docs, restaurants });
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
  }), req.body);
  if (['rejected', 'suspended'].includes(b.status) && !b.reason) {
    throw badRequest('Please enter a reason for rejecting or suspending this restaurant partner.', 'REASON_REQUIRED');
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
        const restRow = (await client.query(
          `INSERT INTO restaurants (
             slug, name, description, cuisine_text, logo_url, cover_url, address, area, phone, contact_numbers, maps_url,
             is_active, online_ordering_enabled, delivery_available
           ) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9::jsonb,$10,true,true,true)
           RETURNING id`,
          [
            slug, cur.restaurant_name, cur.description || '100% Pure Veg Kitchen on Bhookzy', cur.cuisine_text || 'Pure Veg Indian',
            savedPhotoUrl, cur.address, cur.city_area, cur.phone, JSON.stringify([cur.phone]), cur.maps_url || null,
          ],
        )).rows[0];
        restId = restRow.id;
        await client.query(
          `INSERT INTO restaurant_categories (restaurant_id, name, slug, is_active, sort_order) VALUES ($1,'Specials','specials',true,1)`,
          [restId],
        );
      } else {
        await client.query(`UPDATE restaurants SET is_active = true, online_ordering_enabled = true WHERE id = $1`, [restId]);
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
              is_online = CASE WHEN $2 = 'approved' THEN true ELSE false END,
              verified_by = CASE WHEN $2 = 'approved' THEN $5 ELSE verified_by END,
              verified_at = CASE WHEN $2 = 'approved' THEN now() ELSE verified_at END
        WHERE id = $1
        RETURNING id, partner_code, restaurant_name, restaurant_id, status, rejection_reason`,
      [partnerId, b.status, b.status === 'approved' ? null : (b.reason || null), restId, req.admin.id],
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
