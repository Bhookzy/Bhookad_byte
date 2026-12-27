'use strict';
const db = require('../db');
const config = require('../config');
const { HttpError, forbidden, randomToken, sha256 } = require('../lib/util');
const { getSessionToken } = require('../lib/sessionCookie');

async function createPartnerSession(partnerId, req) {
  const token = randomToken(32);
  const idleMs = config.customerSessionTtlDays * 86400 * 1000;
  await db.query(
    `INSERT INTO partner_sessions (token_hash, partner_id, expires_at, ip, user_agent)
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval, $4, $5)`,
    [sha256(token), partnerId, String(idleMs), req.ip, String(req.get('user-agent') || '').slice(0, 250)],
  );
  return token;
}

async function destroyPartnerSession(token) {
  if (token) await db.query('DELETE FROM partner_sessions WHERE token_hash = $1', [sha256(token)]);
}

async function attachPartner(req, res, next) {
  try {
    const token = getSessionToken(req, 'partner');
    if (!token || typeof token !== 'string' || token.length > 120) return next();
    const { rows } = await db.query(
      `SELECT s.id AS session_id, s.created_at AS session_created, s.last_seen_at,
              p.id, p.partner_code, p.full_name, p.phone, p.email, p.address, p.city, p.pin_code,
              p.emergency_contact, p.status, p.rejection_reason, p.correction_note, p.is_online, p.last_seen_online_at,
              p.current_lat, p.current_lng, p.location_updated_at,
              p.vehicle_category, p.vehicle_type, p.vehicle_ev_exempt, p.vehicle_number,
              p.aadhaar_masked, p.pan_number, p.dl_number,
              p.bank_account_holder, p.bank_account_number, p.bank_ifsc, p.bank_verified, p.upi_id,
              p.terms_version, p.terms_accepted_at, p.created_at
         FROM partner_sessions s
         JOIN delivery_partners p ON p.id = s.partner_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [sha256(token)],
    );
    const s = rows[0];
    if (!s) return next();
    const absolute = new Date(s.session_created).getTime() + config.customerSessionMaxDays * 86400000;
    if (Date.now() > absolute) { await destroyPartnerSession(token); return next(); }
    if (Date.now() - new Date(s.last_seen_at).getTime() > 60000) {
      await db.query(
        `UPDATE partner_sessions
            SET last_seen_at = now(),
                expires_at = LEAST(now() + ($2 || ' milliseconds')::interval, $3::timestamptz)
          WHERE id = $1`,
        [s.session_id, String(config.customerSessionTtlDays * 86400 * 1000), new Date(absolute).toISOString()],
      );
    }
    req.partner = s;
    next();
  } catch (e) { next(e); }
}

function requirePartner(req, res, next) {
  if (!req.partner) return next(new HttpError(401, 'Please sign in as a Delivery Partner.', 'UNAUTHENTICATED'));
  next();
}

function requireApprovedPartner(req, res, next) {
  if (!req.partner) return next(new HttpError(401, 'Please sign in as a Delivery Partner.', 'UNAUTHENTICATED'));
  if (req.partner.status === 'suspended') return next(forbidden('Your partner account is currently suspended. Contact support for help.'));
  if (req.partner.status !== 'approved') return next(forbidden('Your partner registration is awaiting Admin verification.'));
  next();
}

module.exports = {
  createPartnerSession,
  destroyPartnerSession,
  attachPartner,
  requirePartner,
  requireApprovedPartner,
};
