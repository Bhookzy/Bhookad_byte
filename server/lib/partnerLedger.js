'use strict';

/**
 * Pure & transactional accounting helper for Delivery Partners.
 * Enforces exact 75% / 25% delivery-fee split (paise/2-decimal precision),
 * zero earning on free-delivery orders unless a separate company incentive is configured,
 * immutable ledger entries, ₹700 withdrawal gating, and Haversine distance calculations.
 */

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

/**
 * Compute partner & company shares purely from collected delivery fee (never cart subtotal).
 * Examples at 75%:
 *   ₹30 -> Partner ₹22.50, Company ₹7.50
 *   ₹40 -> Partner ₹30.00, Company ₹10.00
 *   ₹50 -> Partner ₹37.50, Company ₹12.50
 *   ₹0 (Free delivery) -> Partner ₹0.00, Company ₹0.00 (+ optional separate incentive)
 */
function calculateDeliverySplit(deliveryFeeCollected, sharePct = 75, freeDeliveryIncentive = 0) {
  const fee = Math.max(0, round2(deliveryFeeCollected));
  const pct = Math.min(100, Math.max(0, Number(sharePct ?? 75)));
  const incentive = Math.max(0, round2(freeDeliveryIncentive));
  if (fee <= 0) {
    return {
      delivery_charge: 0,
      partner_share_pct: pct,
      partner_earning: 0,
      company_share: 0,
      free_delivery_incentive: incentive,
      total_partner_credit: incentive,
    };
  }
  const partnerEarning = round2((fee * pct) / 100);
  const companyShare = round2(fee - partnerEarning);
  return {
    delivery_charge: fee,
    partner_share_pct: pct,
    partner_earning: partnerEarning,
    company_share: companyShare,
    free_delivery_incentive: 0,
    total_partner_credit: partnerEarning,
  };
}

/** Haversine distance in km (rounded to 2 decimals), or null if coordinates missing. */
function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined || v === '')) return null;
  const a1 = Number(lat1), o1 = Number(lng1), a2 = Number(lat2), o2 = Number(lng2);
  if (![a1, o1, a2, o2].every(Number.isFinite) || (!a1 && !o1) || (!a2 && !o2)) return null;
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(a2 - a1);
  const dLng = toRad(o2 - o1);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * Math.sin(dLng / 2) ** 2;
  return round2(R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
}

/**
 * Compute withdrawable / available wallet breakdown from immutable numbers.
 * Withdrawable balance is strictly gated at minWithdrawal (default ₹700).
 */
function computeWalletSummary({ totalCredits = 0, pendingHolds = 0, paidWithdrawals = 0, minWithdrawal = 700 }) {
  const credits = round2(totalCredits);
  const pending = Math.max(0, round2(pendingHolds));
  const paid = Math.max(0, round2(paidWithdrawals));
  const minWd = Math.max(0, round2(minWithdrawal));
  const available = Math.max(0, round2(credits - paid - pending));
  const eligible = available >= minWd && minWd > 0;
  return {
    total_earnings: credits,
    pending_withdrawal: pending,
    paid_out: paid,
    available_balance: available,
    withdrawable_balance: eligible ? available : 0,
    min_withdrawal: minWd,
    can_withdraw: eligible,
    shortfall_to_withdraw: eligible ? 0 : round2(Math.max(0, minWd - available)),
  };
}

/**
 * Idempotently record delivery earning (and optional free-delivery incentive) in `partner_ledger`.
 * Runs inside an active DB transaction client.
 */
async function creditOrderDelivery(client, order, settings, changedBy = null) {
  if (!order || !order.delivery_partner_id) return calculateDeliverySplit(0, 75, 0);
  const pct = order.partner_commission_rate != null
    ? Number(order.partner_commission_rate)
    : Number(settings?.partner_program?.commission_pct ?? 75);
  const incentiveCfg = Number(settings?.partner_program?.free_delivery_incentive ?? 0);
  const split = calculateDeliverySplit(order.delivery_fee || 0, pct, incentiveCfg);

  if (split.partner_earning > 0) {
    await client.query(
      `INSERT INTO partner_ledger (
         partner_id, order_id, entry_type, delivery_charge, partner_share_pct,
         partner_amount, company_amount, note, created_by
       )
       VALUES ($1, $2, 'delivery_earning', $3, $4, $5, $6, $7, $8)
       ON CONFLICT (order_id) WHERE entry_type = 'delivery_earning' AND order_id IS NOT NULL DO NOTHING`,
      [
        order.delivery_partner_id,
        order.id,
        split.delivery_charge,
        split.partner_share_pct,
        split.partner_earning,
        split.company_share,
        `Order ${order.order_code} (${split.partner_share_pct}% of ₹${split.delivery_charge} delivery charge)`,
        changedBy,
      ],
    );
  } else if (split.delivery_charge === 0 && split.free_delivery_incentive > 0) {
    await client.query(
      `INSERT INTO partner_ledger (
         partner_id, order_id, entry_type, delivery_charge, partner_share_pct,
         partner_amount, company_amount, note, created_by
       )
       VALUES ($1, $2, 'free_delivery_incentive', 0, 0, $3, 0, $4, $5)
       ON CONFLICT (order_id) WHERE entry_type = 'free_delivery_incentive' AND order_id IS NOT NULL DO NOTHING`,
      [
        order.delivery_partner_id,
        order.id,
        split.free_delivery_incentive,
        `Free-delivery company incentive for order ${order.order_code}`,
        changedBy,
      ],
    );
  }
  return split;
}

/**
 * Idempotently reverse any credited delivery earning/incentive if a completed order is later cancelled/refunded.
 */
async function reverseOrderDelivery(client, orderId, note = 'Order cancelled/refunded reversal', changedBy = null) {
  if (!orderId) return 0;
  const credited = (await client.query(
    `SELECT partner_id, COALESCE(SUM(partner_amount), 0)::numeric(10,2) AS amt
       FROM partner_ledger
      WHERE order_id = $1 AND entry_type IN ('delivery_earning', 'free_delivery_incentive')
      GROUP BY partner_id`,
    [orderId],
  )).rows;
  let totalReversed = 0;
  for (const row of credited) {
    const amt = round2(row.amt);
    if (amt <= 0) continue;
    await client.query(
      `INSERT INTO partner_ledger (
         partner_id, order_id, entry_type, delivery_charge, partner_share_pct,
         partner_amount, company_amount, note, created_by
       )
       VALUES ($1, $2, 'reversal', 0, 0, $3, 0, $4, $5)
       ON CONFLICT (order_id) WHERE entry_type = 'reversal' AND order_id IS NOT NULL DO NOTHING`,
      [row.partner_id, orderId, -amt, note, changedBy],
    );
    totalReversed = round2(totalReversed + amt);
  }
  return totalReversed;
}

/**
 * Query wallet numbers for a partner from `partner_ledger` + `partner_withdrawals` (for update/read).
 */
async function getPartnerWallet(queryable, partnerId, settings, { forUpdate = false } = {}) {
  const minWd = Number(settings?.partner_program?.min_withdrawal ?? 700);
  if (forUpdate) {
    await queryable.query('SELECT id FROM delivery_partners WHERE id = $1 FOR UPDATE', [partnerId]);
  }
  const ledgerRow = (await queryable.query(
    `SELECT
       COALESCE(SUM(partner_amount) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive', 'adjustment', 'reversal')), 0)::numeric(10,2) AS total_credits,
       COALESCE(SUM(partner_amount) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS delivery_credits,
       COALESCE(SUM(partner_amount) FILTER (WHERE entry_type = 'free_delivery_incentive'), 0)::numeric(10,2) AS incentive_credits,
       COALESCE(SUM(company_amount) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS company_share_generated
       FROM partner_ledger
      WHERE partner_id = $1`,
    [partnerId],
  )).rows[0] || {};

  const wdRow = (await queryable.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE status IN ('pending', 'approved', 'processing')), 0)::numeric(10,2) AS pending_holds,
       COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::numeric(10,2) AS paid_out
       FROM partner_withdrawals
      WHERE partner_id = $1`,
    [partnerId],
  )).rows[0] || {};

  return {
    ...computeWalletSummary({
      totalCredits: Number(ledgerRow.total_credits || 0),
      pendingHolds: Number(wdRow.pending_holds || 0),
      paidWithdrawals: Number(wdRow.paid_out || 0),
      minWithdrawal: minWd,
    }),
    delivery_earnings_only: round2(ledgerRow.delivery_credits || 0),
    incentive_earnings: round2(ledgerRow.incentive_credits || 0),
    company_share_generated: round2(ledgerRow.company_share_generated || 0),
  };
}

module.exports = {
  round2,
  calculateDeliverySplit,
  haversineKm,
  computeWalletSummary,
  creditOrderDelivery,
  reverseOrderDelivery,
  getPartnerWallet,
};
