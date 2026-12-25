'use strict';
const crypto = require('crypto');
const db = require('../db');
const { getSettings } = require('./settings');
const { HttpError, badRequest, notFound, conflict, forbidden, generateOrderCode, randomToken } = require('./util');
const { loadRestaurants } = require('./catalog');
const { buildOrderWhatsApp } = require('./whatsapp');
const { buildUpiPayload } = require('./upi');

const PREPARED_STATUSES = ['preparing', 'ready_for_pickup', 'out_for_delivery'];
const isPreparedStatus = (status) => PREPARED_STATUSES.includes(String(status || '').toLowerCase());

function generateDealCode() {
  return `FF-${crypto.randomInt(100000, 999999)}`;
}

async function emitNotification(client, {
  audience, restaurantId = null, partnerId = null, userId = null, customerPhone = null,
  hotDealId = null, orderId = null, type, title, message, payload = {},
}) {
  await client.query(
    `INSERT INTO flash_feast_notifications
       (audience, restaurant_id, partner_id, user_id, customer_phone, hot_deal_id, order_id, type, title, message, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [audience, restaurantId, partnerId, userId, customerPhone, hotDealId, orderId, type, title, message, JSON.stringify(payload || {})],
  );
}

/**
 * Server-side expiry enforcement: marks ACTIVE deals whose duration OR food-safety holding window
 * has elapsed as EXPIRED, and triggers one-time expiring-soon customer alerts (<= 15m left).
 */
async function syncExpiredHotDeals(clientOrDb = db) {
  const expired = (await clientOrDb.query(
    `UPDATE hot_deals
        SET status = 'EXPIRED'
      WHERE status = 'ACTIVE'
        AND (expires_at <= now() OR safe_holding_until <= now())
      RETURNING id, deal_code, restaurant_id, restaurant_name, food_name, available_qty, initial_qty`,
  )).rows;

  for (const d of expired) {
    await emitNotification(clientOrDb, {
      audience: 'restaurant_partner',
      restaurantId: d.restaurant_id,
      hotDealId: d.id,
      type: 'HOT_DEAL_EXPIRED',
      title: `⏰ Hot Deal Expired (${d.deal_code})`,
      message: `${d.food_name} deal ended with ${d.initial_qty - d.available_qty}/${d.initial_qty} claimed.`,
      payload: { deal_code: d.deal_code, sold_qty: d.initial_qty - d.available_qty },
    });
    await emitNotification(clientOrDb, {
      audience: 'admin',
      restaurantId: d.restaurant_id,
      hotDealId: d.id,
      type: 'HOT_DEAL_EXPIRED',
      title: `⏰ Deal Expired · ${d.restaurant_name}`,
      message: `${d.food_name} (${d.deal_code}) expired automatically.`,
      payload: { deal_code: d.deal_code },
    });
  }

  const expiringSoon = (await clientOrDb.query(
    `SELECT hd.id, hd.deal_code, hd.restaurant_id, hd.restaurant_name, hd.food_name,
            hd.discounted_price, hd.discount_percent, hd.available_qty, hd.expires_at
       FROM hot_deals hd
      WHERE hd.status = 'ACTIVE'
        AND hd.available_qty > 0
        AND hd.expires_at > now()
        AND hd.expires_at <= now() + interval '15 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM flash_feast_notifications n
           WHERE n.hot_deal_id = hd.id AND n.type = 'HOT_DEAL_EXPIRING_SOON'
        )`,
  )).rows;

  for (const d of expiringSoon) {
    await emitNotification(clientOrDb, {
      audience: 'customer',
      restaurantId: d.restaurant_id,
      hotDealId: d.id,
      type: 'HOT_DEAL_EXPIRING_SOON',
      title: `⏳ Hurry! ${d.food_name} ending soon`,
      message: `${d.discount_percent}% OFF at ${d.restaurant_name} — only ₹${d.discounted_price} (${d.available_qty} left)!`,
      payload: { deal_id: d.id, deal_code: d.deal_code, expires_at: d.expires_at },
    });
  }

  return expired;
}

/**
 * Automatically detects whether a cancelled order already reached preparation stage.
 * Must run inside the same DB transaction as order cancellation.
 */
async function recordCancelledOrder(client, orderRow, { fromStatus, cancelledBy, reason }) {
  const items = (await client.query(
    `SELECT oi.product_id, oi.variant_id, oi.product_name, oi.variant_label, oi.qty, oi.unit_price, oi.line_total, p.image_url
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.id`,
    [orderRow.id],
  )).rows;

  const isPrepared = isPreparedStatus(fromStatus);
  const totalQty = Math.max(1, items.reduce((s, i) => s + Number(i.qty || 0), 0));
  const isEligible = isPrepared && items.length > 0 && Number(orderRow.subtotal || 0) > 0 && !orderRow.is_hot_deal_order;

  const snapshot = items.map((i) => ({
    product_id: i.product_id,
    variant_id: i.variant_id,
    product_name: i.product_name,
    variant_label: i.variant_label || 'Regular',
    image_url: i.image_url || null,
    qty: Number(i.qty || 1),
    unit_price: Number(i.unit_price || 0),
    line_total: Number(i.line_total || 0),
  }));

  await client.query(
    `UPDATE orders SET cancelled_by_type = $2, cancelled_from_status = $3 WHERE id = $1`,
    [orderRow.id, cancelledBy, fromStatus],
  );

  const inserted = (await client.query(
    `INSERT INTO cancelled_orders
       (original_order_id, order_code, restaurant_id, restaurant_name, cancelled_by, prep_status_at_cancel,
        is_prepared, is_eligible_hot_deal, items_snapshot, total_qty, original_total, cancel_reason, owner_decision, cancelled_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13, COALESCE($14, now()))
     ON CONFLICT (original_order_id) DO UPDATE
       SET cancelled_by = EXCLUDED.cancelled_by,
           prep_status_at_cancel = EXCLUDED.prep_status_at_cancel,
           is_prepared = EXCLUDED.is_prepared,
           is_eligible_hot_deal = EXCLUDED.is_eligible_hot_deal,
           cancel_reason = EXCLUDED.cancel_reason,
           cancelled_at = now()
     RETURNING *`,
    [
      orderRow.id,
      orderRow.order_code,
      orderRow.restaurant_id,
      orderRow.restaurant_name,
      cancelledBy,
      fromStatus,
      isPrepared,
      isEligible,
      JSON.stringify(snapshot),
      totalQty,
      Number(orderRow.subtotal || orderRow.total || 0),
      reason || null,
      isEligible ? 'PENDING' : 'INELIGIBLE',
      orderRow.cancelled_at || null,
    ],
  )).rows[0];

  if (isEligible) {
    const label = snapshot.map((i) => `${i.qty}× ${i.product_name}`).join(', ');
    await emitNotification(client, {
      audience: 'restaurant_partner',
      restaurantId: orderRow.restaurant_id,
      orderId: orderRow.id,
      type: 'ELIGIBLE_CANCELLED_ORDER',
      title: `🔥 Recover Cancelled Food · ${orderRow.order_code}`,
      message: `${label} (₹${orderRow.subtotal}) was prepared before cancel. Publish as Flash Feast Hot Deal?`,
      payload: { cancelled_order_id: inserted.id, order_code: orderRow.order_code, subtotal: orderRow.subtotal, prep_status: fromStatus },
    });
    await emitNotification(client, {
      audience: 'admin',
      restaurantId: orderRow.restaurant_id,
      orderId: orderRow.id,
      type: 'ELIGIBLE_CANCELLED_ORDER',
      title: `🔥 Eligible Cancelled Order · ${orderRow.restaurant_name}`,
      message: `${orderRow.order_code}: ${label} (₹${orderRow.subtotal}) eligible for Hot Deal.`,
      payload: { cancelled_order_id: inserted.id, order_code: orderRow.order_code, restaurant_id: orderRow.restaurant_id },
    });
  }

  return inserted;
}

function buildFoodBasisFromCancelled(co) {
  const items = Array.isArray(co.items_snapshot) ? co.items_snapshot : [];
  if (!items.length) throw badRequest('Cancelled order has no dish items.', 'NO_ITEMS');
  if (items.length === 1) {
    const it = items[0];
    return {
      product_id: it.product_id || null,
      variant_id: it.variant_id || null,
      food_name: it.variant_label && it.variant_label !== 'Regular' ? `${it.product_name} (${it.variant_label})` : it.product_name,
      food_image: it.image_url || null,
      unit_original_price: Math.max(1, Number(it.unit_price || co.original_total)),
      max_qty: Math.max(1, Number(it.qty || 1)),
    };
  }
  const names = items.map((i) => `${i.qty}× ${i.product_name}`).join(' + ');
  return {
    product_id: items[0].product_id || null,
    variant_id: items[0].variant_id || null,
    food_name: `${names} Combo Pack`.slice(0, 140),
    food_image: (items.find((i) => i.image_url) || {}).image_url || null,
    unit_original_price: Math.max(1, Number(co.original_total)),
    max_qty: 1,
  };
}

function computeHotDealPricing(originalPrice, discountPercent) {
  const orig = Number(originalPrice);
  const pct = Number(discountPercent);
  if (!Number.isFinite(orig) || orig <= 0) throw badRequest('Invalid original price.', 'INVALID_PRICE');
  if (!Number.isInteger(pct) || pct < 1 || pct > 95) throw badRequest('Invalid discount percentage.', 'INVALID_DISCOUNT');
  const discountedPrice = Math.max(1, Math.round((orig * (100 - pct)) / 100));
  if (discountedPrice >= orig || discountedPrice <= 0) {
    throw badRequest('Discounted Hot Deal price must be lower than original price and positive.', 'INVALID_PRICE');
  }
  return { originalPrice: orig, discountPercent: pct, discountedPrice, savings: orig - discountedPrice };
}

/**
 * Publishes (or submits for admin approval) a Hot Deal from an eligible cancelled order.
 * Requires explicit restaurant/admin approval + food safety confirmation.
 */
async function publishHotDeal({
  cancelledOrderId, actorType, restaurantId = null, partnerId = null, adminId = null, partnerCode = null,
  discountPercent, durationHours, qty = null, safetyConfirmed, safetyNotes = '',
}) {
  const settings = await getSettings({ fresh: true });
  const ff = settings.flash_feast || {};
  if (!ff.enabled) throw conflict('Flash Feast Hot Deals are currently disabled by Main Admin.', 'FLASH_FEAST_DISABLED');

  const minPct = Number(ff.min_discount_pct ?? 20);
  const maxPct = Number(ff.max_discount_pct ?? 80);
  if (!Number.isInteger(discountPercent) || discountPercent < minPct || discountPercent > maxPct) {
    throw badRequest(`Discount must be between ${minPct}% and ${maxPct}% (Main Admin limit).`, 'DISCOUNT_OUT_OF_RANGE');
  }
  const allowedDurations = Array.isArray(ff.allowed_durations) && ff.allowed_durations.length ? ff.allowed_durations.map(Number) : [1, 2];
  if (!allowedDurations.includes(Number(durationHours))) {
    throw badRequest(`Allowed Hot Deal durations are: ${allowedDurations.map((h) => `${h}h`).join(', ')}.`, 'DURATION_INVALID');
  }
  if (safetyConfirmed !== true) {
    throw badRequest('Please confirm all food safety & hygiene checks before publishing a Hot Deal.', 'SAFETY_REQUIRED');
  }

  return db.tx(async (client) => {
    const co = (await client.query(`SELECT * FROM cancelled_orders WHERE id = $1 FOR UPDATE`, [cancelledOrderId])).rows[0];
    if (!co) throw notFound('Cancelled order record not found');
    if (restaurantId !== null && Number(co.restaurant_id) !== Number(restaurantId)) {
      throw forbidden('This cancelled order belongs to another kitchen.');
    }
    if (!co.is_prepared || !co.is_eligible_hot_deal) {
      throw conflict('Only prepared orders can be converted into a Hot Deal.', 'NOT_ELIGIBLE');
    }
    if (co.owner_decision === 'NOT_INTERESTED') {
      throw conflict('This cancelled order was already marked Not Interested.', 'ALREADY_DECLINED');
    }
    const existing = (await client.query(
      `SELECT id, status FROM hot_deals WHERE cancelled_order_id = $1 AND status IN ('PENDING_APPROVAL','APPROVED','ACTIVE') LIMIT 1`,
      [co.id],
    )).rows[0];
    if (existing) throw conflict('A Hot Deal has already been created for this cancelled order.', 'DEAL_EXISTS');

    const basis = buildFoodBasisFromCancelled(co);
    const chosenQty = qty != null ? Number(qty) : basis.max_qty;
    if (!Number.isInteger(chosenQty) || chosenQty < 1 || chosenQty > basis.max_qty) {
      throw badRequest(`Available quantity must be between 1 and ${basis.max_qty}.`, 'INVALID_QTY');
    }

    const maxHoldingHours = Math.max(1, Number(ff.max_holding_hours ?? 3));
    const cancelledMs = new Date(co.cancelled_at).getTime();
    const holdingDeadline = new Date(cancelledMs + maxHoldingHours * 3600_000);
    if (holdingDeadline.getTime() <= Date.now() + 60_000) {
      throw conflict(`Food safety holding window (${maxHoldingHours}h after preparation/cancellation) has expired.`, 'HOLDING_EXPIRED');
    }

    const pricing = computeHotDealPricing(basis.unit_original_price, discountPercent);
    const needsAdminApproval = Boolean(ff.require_admin_approval) && actorType === 'restaurant_partner';
    const status = needsAdminApproval ? 'PENDING_APPROVAL' : 'ACTIVE';
    const now = new Date();
    const requestedExpiry = new Date(now.getTime() + Number(durationHours) * 3600_000);
    const effectiveExpiry = new Date(Math.min(requestedExpiry.getTime(), holdingDeadline.getTime()));

    let dealCode = null;
    let deal = null;
    for (let i = 0; i < 8 && !deal; i++) {
      dealCode = generateDealCode();
      const ins = await client.query(
        `INSERT INTO hot_deals
           (deal_code, cancelled_order_id, original_order_id, restaurant_id, restaurant_name,
            product_id, variant_id, food_name, food_image, items_snapshot,
            original_price, discount_percent, discounted_price, initial_qty, available_qty,
            duration_hours, safe_holding_until, safety_confirmed, safety_notes, safety_confirmed_by, safety_confirmed_at,
            status, starts_at, expires_at, created_by_partner_id, created_by_admin_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,TRUE,$18,$19,now(),$20,$21,$22,$23,$24)
         ON CONFLICT (deal_code) DO NOTHING
         RETURNING *`,
        [
          dealCode, co.id, co.original_order_id, co.restaurant_id, co.restaurant_name,
          basis.product_id, basis.variant_id, basis.food_name, basis.food_image, JSON.stringify(co.items_snapshot || []),
          pricing.originalPrice, pricing.discountPercent, pricing.discountedPrice, chosenQty, chosenQty,
          Number(durationHours), holdingDeadline.toISOString(), safetyNotes || 'Kitchen confirmed fresh & safely stored.',
          partnerCode || (adminId ? `ADMIN-${adminId}` : actorType),
          status, status === 'ACTIVE' ? now.toISOString() : null, status === 'ACTIVE' ? effectiveExpiry.toISOString() : null,
          partnerId, adminId,
        ],
      );
      if (ins.rows[0]) deal = ins.rows[0];
    }
    if (!deal) throw new HttpError(503, 'Could not generate deal code. Try again.', 'DEAL_CODE_BUSY');

    await client.query(
      `UPDATE cancelled_orders
          SET owner_decision = 'ADDED_TO_HOT_DEAL',
              owner_decided_by = $2,
              owner_decided_at = now()
        WHERE id = $1`,
      [co.id, partnerCode || (adminId ? `ADMIN-${adminId}` : actorType)],
    );

    if (status === 'PENDING_APPROVAL') {
      await emitNotification(client, {
        audience: 'admin',
        restaurantId: co.restaurant_id,
        hotDealId: deal.id,
        orderId: co.original_order_id,
        type: 'HOT_DEAL_PENDING_APPROVAL',
        title: `🟡 Hot Deal Approval Needed · ${co.restaurant_name}`,
        message: `${basis.food_name} at ${pricing.discountPercent}% OFF (₹${pricing.discountedPrice}) awaits your approval.`,
        payload: { deal_id: deal.id, deal_code: deal.deal_code },
      });
    } else {
      await emitNotification(client, {
        audience: 'restaurant_partner',
        restaurantId: co.restaurant_id,
        hotDealId: deal.id,
        type: 'HOT_DEAL_PUBLISHED',
        title: `🔥 Hot Deal Live (${deal.deal_code})`,
        message: `${basis.food_name} is live at ${pricing.discountPercent}% OFF (₹${pricing.discountedPrice}) for ${durationHours}h.`,
        payload: { deal_id: deal.id, deal_code: deal.deal_code, expires_at: deal.expires_at },
      });
      await emitNotification(client, {
        audience: 'admin',
        restaurantId: co.restaurant_id,
        hotDealId: deal.id,
        type: 'HOT_DEAL_PUBLISHED',
        title: `🔥 New Hot Deal Live · ${co.restaurant_name}`,
        message: `${basis.food_name} (${deal.deal_code}) live at ₹${pricing.discountedPrice} (${pricing.discountPercent}% OFF).`,
        payload: { deal_id: deal.id, deal_code: deal.deal_code },
      });
      await emitNotification(client, {
        audience: 'customer',
        restaurantId: co.restaurant_id,
        hotDealId: deal.id,
        type: 'HOT_DEAL_AVAILABLE',
        title: `🔥 Flash Feast Deal: ${basis.food_name}`,
        message: `${pricing.discountPercent}% OFF at ${co.restaurant_name}! Grab it at ₹${pricing.discountedPrice} (was ₹${pricing.originalPrice}) — limited stock!`,
        payload: { deal_id: deal.id, deal_code: deal.deal_code, discount_percent: pricing.discountPercent, expires_at: deal.expires_at },
      });
    }

    return deal;
  });
}

async function declineCancelledOrder({ cancelledOrderId, restaurantId = null, decidedBy = 'owner' }) {
  return db.tx(async (client) => {
    const co = (await client.query('SELECT * FROM cancelled_orders WHERE id = $1 FOR UPDATE', [cancelledOrderId])).rows[0];
    if (!co) throw notFound('Cancelled order not found');
    if (restaurantId !== null && Number(co.restaurant_id) !== Number(restaurantId)) {
      throw forbidden('This cancelled order belongs to another kitchen.');
    }
    if (co.owner_decision !== 'PENDING') {
      throw conflict('Decision has already been recorded for this order.', 'ALREADY_DECIDED');
    }
    await client.query(
      `UPDATE cancelled_orders SET owner_decision = 'NOT_INTERESTED', owner_decided_by = $2, owner_decided_at = now() WHERE id = $1`,
      [co.id, decidedBy],
    );
    return { ok: true, id: co.id, owner_decision: 'NOT_INTERESTED' };
  });
}

async function adminReviewHotDeal({ dealId, action, reason = '', adminId }) {
  return db.tx(async (client) => {
    const d = (await client.query('SELECT * FROM hot_deals WHERE id = $1 FOR UPDATE', [dealId])).rows[0];
    if (!d) throw notFound('Hot Deal not found');

    if (action === 'approve') {
      if (!['PENDING_APPROVAL', 'APPROVED'].includes(d.status)) {
        throw conflict(`Cannot approve deal in status "${d.status}".`, 'BAD_STATUS');
      }
      if (new Date(d.safe_holding_until).getTime() <= Date.now() + 60_000) {
        throw conflict('Food safety holding window has expired for this item.', 'HOLDING_EXPIRED');
      }
      const now = new Date();
      const targetExp = new Date(now.getTime() + Number(d.duration_hours) * 3600_000);
      const effectiveExp = new Date(Math.min(targetExp.getTime(), new Date(d.safe_holding_until).getTime()));
      const upd = (await client.query(
        `UPDATE hot_deals
            SET status = 'ACTIVE', starts_at = $2, expires_at = $3, approved_by = $4, approved_at = now()
          WHERE id = $1 RETURNING *`,
        [d.id, now.toISOString(), effectiveExp.toISOString(), adminId],
      )).rows[0];

      await emitNotification(client, {
        audience: 'restaurant_partner',
        restaurantId: d.restaurant_id,
        hotDealId: d.id,
        type: 'HOT_DEAL_PUBLISHED',
        title: `✅ Hot Deal Approved & Live (${d.deal_code})`,
        message: `${d.food_name} is now live to customers at ₹${d.discounted_price}.`,
      });
      await emitNotification(client, {
        audience: 'customer',
        restaurantId: d.restaurant_id,
        hotDealId: d.id,
        type: 'HOT_DEAL_AVAILABLE',
        title: `🔥 Flash Feast Deal: ${d.food_name}`,
        message: `${d.discount_percent}% OFF at ${d.restaurant_name}! Only ₹${d.discounted_price} — grab before it sells out.`,
        payload: { deal_id: d.id, expires_at: upd.expires_at },
      });
      return upd;
    }

    if (action === 'reject') {
      if (d.status !== 'PENDING_APPROVAL') throw conflict('Only pending deals can be rejected.', 'BAD_STATUS');
      const upd = (await client.query(
        `UPDATE hot_deals SET status = 'REJECTED', rejection_reason = $2, approved_by = $3, approved_at = now() WHERE id = $1 RETURNING *`,
        [d.id, reason || 'Rejected by Main Admin', adminId],
      )).rows[0];
      await emitNotification(client, {
        audience: 'restaurant_partner',
        restaurantId: d.restaurant_id,
        hotDealId: d.id,
        type: 'HOT_DEAL_REJECTED',
        title: `❌ Hot Deal Rejected (${d.deal_code})`,
        message: `${d.food_name} was rejected${reason ? `: ${reason}` : '.'}`,
      });
      return upd;
    }

    if (action === 'deactivate') {
      if (!['ACTIVE', 'PENDING_APPROVAL', 'APPROVED'].includes(d.status)) {
        throw conflict(`Deal is already ${d.status}.`, 'BAD_STATUS');
      }
      return (await client.query(
        `UPDATE hot_deals SET status = 'DEACTIVATED' WHERE id = $1 RETURNING *`,
        [d.id],
      )).rows[0];
    }

    throw badRequest('Invalid action');
  });
}

async function partnerDeactivateHotDeal({ dealId, restaurantId }) {
  return db.tx(async (client) => {
    const d = (await client.query('SELECT * FROM hot_deals WHERE id = $1 FOR UPDATE', [dealId])).rows[0];
    if (!d) throw notFound('Hot Deal not found');
    if (Number(d.restaurant_id) !== Number(restaurantId)) throw forbidden('This deal belongs to another restaurant.');
    if (!['ACTIVE', 'PENDING_APPROVAL', 'APPROVED'].includes(d.status)) {
      throw conflict(`Deal cannot be deactivated while in "${d.status}".`, 'BAD_STATUS');
    }
    return (await client.query(`UPDATE hot_deals SET status = 'DEACTIVATED' WHERE id = $1 RETURNING *`, [d.id])).rows[0];
  });
}

/**
 * Public-safe list of ACTIVE, non-expired, in-stock Hot Deals.
 * Never exposes original cancelled order details, customer info, or cancel reasons.
 */
async function listPublicHotDeals() {
  await syncExpiredHotDeals(db);
  const settings = await getSettings();
  if (!settings.flash_feast?.enabled) return [];

  const { rows } = await db.query(
    `SELECT hd.id, hd.deal_code, hd.restaurant_id, hd.restaurant_name, r.slug AS restaurant_slug,
            r.logo_url AS restaurant_logo, r.area AS restaurant_area, r.food_scope AS restaurant_food_scope,
            hd.product_id, hd.variant_id, hd.food_name, hd.food_image,
            COALESCE(p.food_type, CASE WHEN r.food_scope = 'non_veg' THEN 'non_veg' ELSE 'veg' END) AS food_type,
            hd.original_price, hd.discount_percent, hd.discounted_price,
            hd.initial_qty, hd.available_qty, hd.duration_hours, hd.starts_at, hd.expires_at,
            GREATEST(0, EXTRACT(EPOCH FROM (hd.expires_at - now())))::int AS seconds_left
       FROM hot_deals hd
       JOIN restaurants r ON r.id = hd.restaurant_id AND r.is_active
       LEFT JOIN products p ON p.id = hd.product_id
      WHERE hd.status = 'ACTIVE'
        AND hd.available_qty > 0
        AND hd.expires_at > now()
        AND hd.safe_holding_until > now()
      ORDER BY hd.expires_at ASC, hd.discount_percent DESC, hd.id DESC`,
  );

  return rows.map((d) => ({
    id: d.id,
    deal_code: d.deal_code,
    restaurant_id: d.restaurant_id,
    restaurant_name: d.restaurant_name,
    restaurant_slug: d.restaurant_slug,
    restaurant_logo: d.restaurant_logo,
    restaurant_area: d.restaurant_area,
    restaurant_food_scope: d.restaurant_food_scope || 'veg',
    food_type: d.food_type || 'veg',
    product_id: d.product_id,
    variant_id: d.variant_id,
    food_name: d.food_name,
    food_image: d.food_image || d.restaurant_logo || '/logo.jpg',
    original_price: d.original_price,
    discount_percent: d.discount_percent,
    discounted_price: d.discounted_price,
    savings: Math.max(0, d.original_price - d.discounted_price),
    initial_qty: d.initial_qty,
    available_qty: d.available_qty,
    duration_hours: d.duration_hours,
    starts_at: d.starts_at,
    expires_at: d.expires_at,
    seconds_left: d.seconds_left,
  }));
}

async function hasRedeemedHotDeal(clientOrDb, { dealId, userId = null, phone = null }) {
  if (!phone && !userId) return false;
  const phones = new Set();
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
  if (/^[6-9]\d{9}$/.test(cleanPhone)) phones.add(cleanPhone);
  if (userId) {
    const u = (await clientOrDb.query('SELECT phone FROM users WHERE id = $1', [userId])).rows[0];
    if (u && u.phone) phones.add(u.phone);
  }
  const phoneArr = [...phones];
  const row = userId
    ? (await clientOrDb.query(
        `SELECT 1 FROM orders
          WHERE hot_deal_id = $1 AND status <> 'cancelled'
            AND (user_id = $2 OR (cardinality($3::text[]) > 0 AND customer_phone = ANY($3::text[])))
          LIMIT 1`,
        [dealId, userId, phoneArr],
      )).rows[0]
    : phoneArr.length
      ? (await clientOrDb.query(
          `SELECT 1 FROM orders
            WHERE hot_deal_id = $1 AND status <> 'cancelled' AND customer_phone = ANY($2::text[])
            LIMIT 1`,
          [dealId, phoneArr],
        )).rows[0]
      : null;
  return Boolean(row);
}

async function quoteHotDeal(clientOrDb, { dealId, qty = 1, zoneId = null, phone = null, userId = null }) {
  await syncExpiredHotDeals(clientOrDb);
  const settings = await getSettings();
  if (!settings.flash_feast?.enabled) throw conflict('Flash Feast Hot Deals are currently unavailable.', 'FLASH_FEAST_DISABLED');

  const d = (await clientOrDb.query('SELECT * FROM hot_deals WHERE id = $1', [dealId])).rows[0];
  if (!d) throw notFound('Hot Deal not found');
  if (d.status !== 'ACTIVE' || new Date(d.expires_at).getTime() <= Date.now() || new Date(d.safe_holding_until).getTime() <= Date.now()) {
    throw conflict('This Flash Feast Hot Deal has expired or ended.', 'DEAL_EXPIRED');
  }
  const cleanQty = Math.max(1, Math.min(25, Number(qty) || 1));
  if (d.available_qty < 1) throw conflict('Sorry! This Hot Deal just sold out.', 'DEAL_SOLD_OUT');
  if (cleanQty > d.available_qty) throw conflict(`Only ${d.available_qty} portion${d.available_qty === 1 ? '' : 's'} left in this Hot Deal.`, 'INSUFFICIENT_STOCK');

  const [restaurant] = await loadRestaurants({ ids: [d.restaurant_id] });
  if (!restaurant) throw conflict('Restaurant is currently unavailable.', 'RESTAURANT_UNAVAILABLE');

  let zone;
  if (zoneId) {
    zone = (await clientOrDb.query('SELECT * FROM delivery_zones WHERE id = $1 AND is_active', [zoneId])).rows[0];
    if (!zone) throw badRequest('Please choose a valid delivery area.', 'ZONE_INVALID');
  } else {
    zone = (await clientOrDb.query('SELECT * FROM delivery_zones WHERE is_active ORDER BY is_default DESC, sort_order, id LIMIT 1')).rows[0];
  }

  const svc = settings.service;
  const charge = restaurant.delivery_charge ?? zone?.delivery_charge ?? svc.default_delivery_charge;
  const threshold = restaurant.free_delivery_above ?? zone?.free_delivery_threshold ?? svc.default_free_delivery_threshold;
  const subtotal = d.discounted_price * cleanQty;
  const mrp_total = d.original_price * cleanQty;
  const item_discount = Math.max(0, mrp_total - subtotal);
  const delivery_fee = subtotal >= threshold ? 0 : charge;
  const total = subtotal + delivery_fee;

  const blockers = [];
  if (svc.temporarily_closed) blockers.push({ code: 'STORE_CLOSED', message: svc.closed_message || 'Store is temporarily closed.' });
  else if (!svc.accepting_orders) blockers.push({ code: 'NOT_ACCEPTING', message: 'Store is not accepting orders right now.' });
  else if (!restaurant.orderable.ok) blockers.push({ code: restaurant.orderable.code, message: restaurant.orderable.message });
  if (await hasRedeemedHotDeal(clientOrDb, { dealId: d.id, userId, phone })) {
    blockers.push({
      code: 'HOT_DEAL_ALREADY_USED',
      message: 'You have already grabbed this Hot Deal. Each Hot Deal can only be used once per mobile number / ID.',
    });
  }

  return {
    deal: {
      id: d.id,
      deal_code: d.deal_code,
      food_name: d.food_name,
      food_image: d.food_image,
      original_price: d.original_price,
      discount_percent: d.discount_percent,
      discounted_price: d.discounted_price,
      available_qty: d.available_qty,
      expires_at: d.expires_at,
    },
    restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
    zone: zone ? { id: zone.id, name: zone.name, is_custom_area: zone.is_custom_area } : null,
    qty: cleanQty,
    mrp_total,
    subtotal,
    item_discount,
    delivery_fee,
    delivery_charge: charge,
    free_delivery_threshold: threshold,
    total,
    blockers,
    can_order: blockers.length === 0,
  };
}

/**
 * Atomic checkout for purchasing a Hot Deal:
 * creates a new independent order, links parent_cancelled_order_id internally,
 * deducts stock atomically with row lock, prevents overselling & double purchases.
 */
async function placeHotDealOrder(input, { userId = null } = {}) {
  const settings = await getSettings();
  const { presentCreated } = require('./orders');

  return db.tx(async (client) => {
    const replay = await client.query('SELECT id, user_id FROM orders WHERE idempotency_key = $1', [input.idempotency_key]);
    if (replay.rows[0]) {
      if (replay.rows[0].user_id && userId && replay.rows[0].user_id !== userId) {
        throw conflict('Order reference conflict. Please try again.', 'IDEMPOTENCY_CONFLICT');
      }
      return { ...(await presentCreated(client, replay.rows[0].id, settings)), replay: true };
    }

    await syncExpiredHotDeals(client);

    // Row-level lock on Hot Deal to eliminate race conditions / overselling
    const locked = (await client.query(`SELECT * FROM hot_deals WHERE id = $1 FOR UPDATE`, [input.deal_id])).rows[0];
    if (!locked) throw notFound('Hot Deal not found');
    if (locked.status !== 'ACTIVE' || new Date(locked.expires_at).getTime() <= Date.now() || new Date(locked.safe_holding_until).getTime() <= Date.now()) {
      throw conflict('Sorry! This Hot Deal just expired.', 'DEAL_EXPIRED');
    }

    const qty = Math.max(1, Number(input.qty || 1));
    if (locked.available_qty < qty) {
      throw conflict(
        locked.available_qty === 0 ? 'Sorry! This Hot Deal just sold out.' : `Only ${locked.available_qty} left in this Hot Deal.`,
        locked.available_qty === 0 ? 'DEAL_SOLD_OUT' : 'INSUFFICIENT_STOCK',
      );
    }

    if (await hasRedeemedHotDeal(client, { dealId: locked.id, userId, phone: input.customer.phone })) {
      throw conflict(
        'You have already grabbed this Hot Deal. Same mobile number or account ID cannot order it twice.',
        'HOT_DEAL_ALREADY_USED',
      );
    }

    const q = await quoteHotDeal(client, { dealId: locked.id, qty, zoneId: input.zone_id, phone: input.customer.phone, userId });
    if (!q.can_order) throw conflict(q.blockers[0].message, q.blockers[0].code);
    if (input.expected_total !== undefined && input.expected_total !== null && input.expected_total !== q.total) {
      throw conflict('Hot Deal price or delivery charge changed. Please review before confirming.', 'PRICE_CHANGED');
    }

    const area = q.zone && !q.zone.is_custom_area ? q.zone.name : (input.address.area || '');
    if (area.length < 2) throw badRequest('Please enter your area / locality.', 'VALIDATION', { 'address.area': 'Required' });

    const dupe = await client.query(
      `SELECT id FROM orders
        WHERE customer_phone = $1 AND hot_deal_id = $2 AND status <> 'cancelled'
          AND created_at > now() - interval '2 minutes'
        ORDER BY created_at DESC LIMIT 1`,
      [input.customer.phone, locked.id],
    );
    if (dupe.rows[0]) {
      return { ...(await presentCreated(client, dupe.rows[0].id, settings)), duplicate: true };
    }

    // Atomic stock decrement + automatic SOLD_OUT transition
    const updatedDeal = (await client.query(
      `UPDATE hot_deals
          SET available_qty = available_qty - $2,
              status = CASE WHEN available_qty - $2 <= 0 THEN 'SOLD_OUT' ELSE status END
        WHERE id = $1
          AND status = 'ACTIVE'
          AND expires_at > now()
          AND safe_holding_until > now()
          AND available_qty >= $2
        RETURNING *`,
      [locked.id, qty],
    )).rows[0];
    if (!updatedDeal) throw conflict('This Hot Deal just sold out or expired.', 'DEAL_SOLD_OUT');

    const cust = (await client.query(
      `INSERT INTO customers(user_id, phone, name, last_order_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (phone) DO UPDATE
         SET user_id = COALESCE(customers.user_id, EXCLUDED.user_id),
             name = EXCLUDED.name,
             last_order_at = now()
       RETURNING id`,
      [userId, input.customer.phone, input.customer.name],
    )).rows[0];

    const token = randomToken(24);
    const itemsHash = `hd:${locked.id}:${qty}`;
    let orderId = null; let code = null;
    for (let attempt = 0; attempt < 10 && !orderId; attempt++) {
      code = generateOrderCode();
      const ins = await client.query(
        `INSERT INTO orders (order_code, restaurant_id, restaurant_name, customer_id, user_id, customer_name, customer_phone, address_tag,
            address_house, address_area, address_landmark, delivery_instructions, zone_id, status,
            mrp_total, subtotal, item_discount, coupon_code, coupon_discount, delivery_fee, total, est_ingredient_cost,
            payment_method, idempotency_key, items_hash, tracking_token, customer_lat, customer_lng,
            hot_deal_id, parent_cancelled_order_id, is_hot_deal_order, food_saved_qty)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'new',$14,$15,$16,$17,0,$18,$19,0,$20,$21,$22,$23,$24,$25,$26,$27,TRUE,$28)
         ON CONFLICT (order_code) DO NOTHING RETURNING id`,
        [
          code, q.restaurant.id, q.restaurant.name, cust.id, userId, input.customer.name, input.customer.phone, input.address.tag,
          input.address.house, area, input.address.landmark || null, input.address.instructions || null, q.zone?.id || null,
          q.mrp_total, q.subtotal, q.item_discount, `FLASH-${locked.deal_code}`, q.delivery_fee, q.total,
          input.payment_method, input.idempotency_key, itemsHash, token, input.customer_lat ?? null, input.customer_lng ?? null,
          locked.id, locked.original_order_id, qty,
        ],
      );
      if (ins.rows[0]) orderId = ins.rows[0].id;
    }
    if (!orderId) throw new HttpError(503, 'Could not allocate an order number. Please try again.', 'ORDER_CODE_BUSY');

    await client.query(
      `INSERT INTO order_items (order_id, restaurant_id, product_id, variant_id, product_name, variant_label, spice, addons,
          qty, unit_price, unit_mrp, unit_cost, line_total)
       VALUES ($1,$2,$3,$4,$5,'Flash Deal','','[]'::jsonb,$6,$7,$8,0,$9)`,
      [orderId, q.restaurant.id, locked.product_id, locked.variant_id, `🔥 ${locked.food_name} (${locked.discount_percent}% OFF)`,
        qty, locked.discounted_price, locked.original_price, q.subtotal],
    );

    await client.query(
      `INSERT INTO payments (order_id, method, provider, status, amount_due) VALUES ($1,$2,'manual','pending',$3)`,
      [orderId, input.payment_method, q.total],
    );
    await client.query(
      `INSERT INTO order_status_history (order_id, from_status, to_status, note) VALUES ($1, NULL, 'new', $2)`,
      [orderId, `Flash Feast Hot Deal ${locked.deal_code} (${locked.discount_percent}% OFF)`],
    );

    // Notifications to Restaurant Owner, Main Admin, and Customer
    await emitNotification(client, {
      audience: 'restaurant_partner',
      restaurantId: q.restaurant.id,
      hotDealId: locked.id,
      orderId,
      type: 'HOT_DEAL_PURCHASE',
      title: `💰 Hot Deal Ordered! ${code}`,
      message: `${qty}× ${locked.food_name} grabbed for ₹${q.total}. Remaining stock: ${updatedDeal.available_qty}.`,
      payload: { order_code: code, deal_code: locked.deal_code, qty, total: q.total },
    });
    await emitNotification(client, {
      audience: 'admin',
      restaurantId: q.restaurant.id,
      hotDealId: locked.id,
      orderId,
      type: 'HOT_DEAL_PURCHASE',
      title: `🛒 Hot Deal Purchase · ${q.restaurant.name}`,
      message: `${code}: ${qty}× ${locked.food_name} at ₹${q.total} (Saved food!).`,
      payload: { order_code: code, deal_code: locked.deal_code, qty, total: q.total },
    });
    await emitNotification(client, {
      audience: 'customer',
      restaurantId: q.restaurant.id,
      userId,
      customerPhone: input.customer.phone,
      hotDealId: locked.id,
      orderId,
      type: 'HOT_DEAL_ORDER_CONFIRMED',
      title: `🎉 Flash Deal Grabbed · ${code}`,
      message: `Your order for ${qty}× ${locked.food_name} (${locked.discount_percent}% OFF) has been placed at ₹${q.total}!`,
      payload: { order_code: code, deal_code: locked.deal_code },
    });

    if (updatedDeal.available_qty === 0) {
      await emitNotification(client, {
        audience: 'restaurant_partner',
        restaurantId: q.restaurant.id,
        hotDealId: locked.id,
        type: 'HOT_DEAL_SOLD_OUT',
        title: `🎉 Hot Deal SOLD OUT (${locked.deal_code})`,
        message: `All ${locked.initial_qty} portion(s) of ${locked.food_name} sold out cleanly!`,
      });
    }

    return { ...(await presentCreated(client, orderId, settings)), replay: false, duplicate: false, hot_deal: updatedDeal };
  });
}

module.exports = {
  PREPARED_STATUSES,
  isPreparedStatus,
  syncExpiredHotDeals,
  emitNotification,
  recordCancelledOrder,
  publishHotDeal,
  declineCancelledOrder,
  adminReviewHotDeal,
  partnerDeactivateHotDeal,
  listPublicHotDeals,
  quoteHotDeal,
  placeHotDealOrder,
};
