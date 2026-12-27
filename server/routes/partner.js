'use strict';
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, HttpError, badRequest, notFound, conflict, forbidden, sha256, todayStr } = require('../lib/util');
const { text, optText, phone, normalisePhone, bool } = require('../lib/schemas');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/security');
const { sniff } = require('../lib/media');
const { getSettings } = require('../lib/settings');
const { changeStatus } = require('../lib/orders');
const {
  round2, calculateDeliverySplit, haversineKm, getPartnerWallet,
} = require('../lib/partnerLedger');
const { originCheck } = require('../middleware/auth');
const {
  createPartnerSession, destroyPartnerSession, attachPartner, requirePartner, requireApprovedPartner,
} = require('../middleware/partnerAuth');
const { getSessionToken, setSessionCookie, clearSessionCookie } = require('../lib/sessionCookie');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(originCheck);

const registerLimit = rateLimit({ windowMs: 15 * 60_000, max: 15, name: 'partner_register', message: 'Too many registration attempts. Please wait 15 minutes.' });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 25, name: 'partner_login', message: 'Too many sign-in attempts. Please wait 15 minutes.' });
const MAX_FAILS_PER_ACCOUNT = 5;
const MAX_FAILS_PER_IP = 25;

const kycUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 7 },
});

const DOC_TYPES = ['photo', 'aadhaar', 'pan', 'dl', 'dl_back', 'rc'];
const DELIVERY_STAGES = ['assigned', 'accepted', 'reached_pickup', 'picked_up', 'out_for_delivery', 'delivered'];

function normaliseVehicleInput(rawCategory, rawType, rawEvExempt) {
  const catIn = String(rawCategory || '').trim().toLowerCase();
  const typeIn = String(rawType || '').trim().toLowerCase();

  let vehicleCategory = 'other';
  if (catIn === 'bicycle' || typeIn === 'cycle' || typeIn === 'bicycle') vehicleCategory = 'bicycle';
  else if (catIn === 'e_vehicle' || catIn === 'ev' || typeIn === 'ev' || typeIn === 'e_vehicle' || typeIn === 'ev scooter' || typeIn === 'e-vehicle') vehicleCategory = 'e_vehicle';
  else if (catIn === 'other') vehicleCategory = 'other';

  let vehicleType = 'bike';
  if (vehicleCategory === 'bicycle') vehicleType = 'bicycle';
  else if (vehicleCategory === 'e_vehicle') vehicleType = 'e_vehicle';
  else if (typeIn === 'scooter') vehicleType = 'scooter';
  else if (typeIn === 'car') vehicleType = 'car';
  else if (typeIn === 'other') vehicleType = 'other';
  else vehicleType = 'bike';

  const evExempt = vehicleCategory === 'e_vehicle'
    ? (rawEvExempt === undefined ? true : Boolean(rawEvExempt === true || rawEvExempt === 'true' || rawEvExempt === '1'))
    : false;

  return { vehicleCategory, vehicleType, evExempt };
}

const partnerView = (p, docTypes = []) => ({
  id: p.id,
  partner_code: p.partner_code,
  full_name: p.full_name,
  phone: p.phone,
  email: p.email,
  address: p.address,
  city: p.city || '',
  pin_code: p.pin_code || '',
  emergency_contact: p.emergency_contact,
  vehicle_category: p.vehicle_category || 'other',
  vehicle_type: p.vehicle_type,
  vehicle_ev_exempt: p.vehicle_ev_exempt !== false,
  vehicle_number: p.vehicle_number || null,
  aadhaar_masked: p.aadhaar_masked,
  pan_number: p.pan_number,
  dl_number: p.dl_number || null,
  bank_account_holder: p.bank_account_holder || null,
  bank_account_number: p.bank_account_number || null,
  bank_ifsc: p.bank_ifsc || null,
  bank_verified: !!p.bank_verified,
  upi_id: p.upi_id || null,
  is_online: !!p.is_online,
  last_seen_online_at: p.last_seen_online_at || null,
  current_lat: p.current_lat ?? null,
  current_lng: p.current_lng ?? null,
  location_updated_at: p.location_updated_at || null,
  status: p.status,
  rejection_reason: p.rejection_reason || null,
  correction_note: p.correction_note || null,
  terms_accepted_at: p.terms_accepted_at,
  terms_version: p.terms_version,
  verified_at: p.verified_at,
  last_login_at: p.last_login_at,
  created_at: p.created_at,
  documents: docTypes,
});

const baseRegisterSchema = z.object({
  full_name: text(2, 80),
  phone,
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  password: z.string().max(200),
  address: text(8, 300),
  city: text(2, 80),
  pin_code: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code'),
  emergency_contact: phone,
  vehicle_category: z.string().trim().optional(),
  vehicle_type: z.string().trim().min(2).max(40).optional(),
  vehicle_ev_exempt: z.union([z.boolean(), z.string()]).optional(),
  vehicle_number: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : null)),
  aadhaar_number: z.string().transform((s) => String(s || '').replace(/\D/g, '')).refine((d) => /^\d{12}$/.test(d), 'Enter a valid 12-digit Aadhaar number'),
  pan_number: z.string().trim().toUpperCase().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid 10-character PAN number (e.g. ABCDE1234F)'),
  dl_number: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : null)),
  bank_account_holder: text(2, 80),
  bank_account_number: z.string().transform((s) => String(s || '').replace(/\s+/g, '')).refine((v) => /^\d{9,20}$/.test(v), 'Enter a valid 9-20 digit Bank Account number'),
  bank_ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code'),
  upi_id: z.string().nullish().transform((s) => (s ? s.trim().toLowerCase() : null)).refine((v) => !v || /^[a-z0-9._-]{2,64}@[a-z]{2,32}$/.test(v), 'Enter a valid UPI ID (e.g. name@upi)'),
  terms_accepted: bool.refine((v) => v === true, 'You must accept the Delivery Partner Terms & Conditions'),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or mobile number is required').max(120),
  password: z.string().min(1, 'Password is required').max(200),
});

async function processDocImage(file, field) {
  if (!file || !file.buffer) throw badRequest(`Please upload ${field}.`, 'MISSING_DOCUMENT');
  if (!sniff(file.buffer)) throw badRequest(`${field} must be a JPG, PNG, WebP, or GIF image.`, 'BAD_IMAGE');
  try {
    const out = await sharp(file.buffer, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { mime: 'image/jpeg', bytes: out };
  } catch {
    throw badRequest(`Could not read ${field}. Please upload a valid photo.`, 'BAD_IMAGE');
  }
}

async function partnerDocTypes(partnerId) {
  return (await db.query('SELECT doc_type FROM partner_documents WHERE partner_id = $1 ORDER BY doc_type', [partnerId])).rows.map((r) => r.doc_type);
}

function maskCustomerPhone(phoneVal, deliveryStage, orderStatus) {
  if (!phoneVal) return null;
  const active = !['delivered', 'cancelled'].includes(orderStatus) && deliveryStage !== 'delivered';
  if (active) return phoneVal;
  const d = String(phoneVal).replace(/\D/g, '');
  return d.length >= 4 ? `XXXXXX${d.slice(-4)}` : 'XXXXXX';
}

function enrichPartnerOrderRow(row, settings) {
  const rate = row.partner_commission_rate != null
    ? Number(row.partner_commission_rate)
    : Number(settings?.partner_program?.commission_pct ?? 75);
  const incentive = Number(settings?.partner_program?.free_delivery_incentive ?? 0);
  const split = calculateDeliverySplit(row.delivery_fee || 0, rate, incentive);
  const partnerEarning = row.partner_earning != null && Number(row.partner_earning) > 0
    ? round2(row.partner_earning)
    : split.total_partner_credit;
  const companyShare = row.delivery_fee > 0
    ? round2(Math.max(0, Number(row.delivery_fee || 0) - split.partner_earning))
    : 0;
  const distanceKm = row.delivery_distance_km != null
    ? Number(row.delivery_distance_km)
    : haversineKm(row.restaurant_lat, row.restaurant_lng, row.customer_lat, row.customer_lng);

  return {
    ...row,
    delivery_stage: row.delivery_stage || (row.status === 'delivered' ? 'delivered' : row.status === 'cancelled' ? 'cancelled' : row.delivery_partner_id ? 'assigned' : 'unassigned'),
    delivery_fee: round2(row.delivery_fee || 0),
    partner_commission_rate: rate,
    partner_earning: partnerEarning,
    company_share: companyShare,
    free_delivery_incentive: split.free_delivery_incentive,
    distance_km: distanceKm,
    customer_phone: maskCustomerPhone(row.customer_phone, row.delivery_stage, row.status),
  };
}

async function loadAvailableOrdersForPartner(partnerId, settings, partnerLat = null, partnerLng = null) {
  const rows = (await db.query(
    `SELECT o.id, o.order_code, o.restaurant_id, o.restaurant_name, o.status, o.delivery_stage,
            o.customer_name, o.customer_phone, o.address_house, o.address_area, o.address_landmark,
            o.delivery_instructions, o.total, o.delivery_fee, o.payment_method,
            o.customer_lat, o.customer_lng, o.delivery_distance_km, o.delivery_partner_id,
            o.partner_assigned_at, o.created_at,
            r.address AS pickup_address, r.area AS pickup_area, r.phone AS restaurant_phone,
            r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.maps_url AS pickup_maps_url,
            COALESCE(r.vendor_type, 'restaurant') AS vendor_type,
            (SELECT json_agg(json_build_object('name', oi.product_name, 'qty', oi.qty, 'variant', oi.variant_label) ORDER BY oi.id)
               FROM order_items oi WHERE oi.order_id = o.id) AS items,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id)
               FROM order_items oi WHERE oi.order_id = o.id) AS items_summary,
            (SELECT COALESCE(SUM(oi.qty), 0)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.status IN ('confirmed', 'preparing', 'ready_for_pickup')
        AND (
          (o.delivery_partner_id IS NULL)
          OR (o.delivery_partner_id = $1 AND COALESCE(o.delivery_stage, 'assigned') = 'assigned')
        )
        AND NOT EXISTS (
          SELECT 1 FROM partner_order_rejections rej
           WHERE rej.order_id = o.id AND rej.partner_id = $1
        )
      ORDER BY (CASE WHEN o.delivery_partner_id = $1 THEN 0 ELSE 1 END),
               CASE o.status WHEN 'ready_for_pickup' THEN 0 WHEN 'preparing' THEN 1 ELSE 2 END,
               o.created_at ASC
      LIMIT 25`,
    [partnerId],
  )).rows;

  return rows.map((o) => {
    const base = enrichPartnerOrderRow(o, settings);
    const riderToPickupKm = haversineKm(partnerLat, partnerLng, o.restaurant_lat, o.restaurant_lng);
    return {
      ...base,
      is_direct_assignment: o.delivery_partner_id === partnerId,
      pickup_name: o.restaurant_name,
      pickup_address: o.pickup_address || o.pickup_area || '',
      rider_to_pickup_km: riderToPickupKm,
      items: Array.isArray(o.items) ? o.items : [],
    };
  });
}

async function buildPartnerDashboardPayload(partner, settings) {
  const wallet = await getPartnerWallet(db, partner.id, settings);
  const today = todayStr();

  const statsRow = (await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE o.status = 'delivered')::int AS completed_deliveries,
       COUNT(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelled_deliveries,
       COUNT(*) FILTER (WHERE o.status NOT IN ('delivered', 'cancelled'))::int AS active_deliveries
       FROM orders o
      WHERE o.delivery_partner_id = $1`,
    [partner.id],
  )).rows[0] || {};

  const todayRow = (await db.query(
    `SELECT
       COALESCE(SUM(partner_amount) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive')), 0)::numeric(10,2) AS today_earnings,
       COUNT(*) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive'))::int AS today_deliveries
       FROM partner_ledger
      WHERE partner_id = $1
        AND (created_at AT TIME ZONE $2)::date = $3::date`,
    [partner.id, config.timezone, today],
  )).rows[0] || {};

  const orders = (await db.query(
    `SELECT o.id, o.order_code, o.restaurant_name, o.customer_name, o.customer_phone,
            o.address_house, o.address_area, o.address_landmark, o.delivery_instructions,
            o.status, o.delivery_stage, o.payment_method, o.total, o.delivery_fee,
            o.partner_commission_rate, o.partner_earning, o.delivery_distance_km,
            o.partner_assigned_at, o.partner_accepted_at, o.partner_reached_pickup_at,
            o.partner_picked_up_at, o.out_for_delivery_at, o.delivered_at, o.cancelled_at, o.cancel_reason, o.created_at,
            o.customer_lat, o.customer_lng,
            r.address AS restaurant_address, r.area AS restaurant_area, r.phone AS restaurant_phone,
            r.maps_url AS restaurant_maps_url, r.latitude AS restaurant_lat, r.longitude AS restaurant_lng,
            COALESCE(r.vendor_type, 'restaurant') AS vendor_type,
            p.status AS payment_status,
            (SELECT json_agg(json_build_object('name', oi.product_name, 'qty', oi.qty, 'variant', oi.variant_label) ORDER BY oi.id)
               FROM order_items oi WHERE oi.order_id = o.id) AS items,
            (SELECT string_agg(oi.product_name || ' ×' || oi.qty, ', ' ORDER BY oi.id)
               FROM order_items oi WHERE oi.order_id = o.id) AS items_summary
       FROM orders o
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.delivery_partner_id = $1
      ORDER BY CASE WHEN o.status IN ('delivered', 'cancelled') THEN 1 ELSE 0 END, o.created_at DESC
      LIMIT 60`,
    [partner.id],
  )).rows.map((row) => ({
    ...enrichPartnerOrderRow(row, settings),
    items: Array.isArray(row.items) ? row.items : [],
  }));

  const dailyEarnings = (await db.query(
    `SELECT (created_at AT TIME ZONE $2)::date::text AS date,
            COUNT(*) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive'))::int AS deliveries,
            COALESCE(SUM(delivery_charge) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS delivery_fees,
            COALESCE(SUM(partner_amount) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive', 'reversal')), 0)::numeric(10,2) AS partner_earnings,
            COALESCE(SUM(company_amount) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS company_share
       FROM partner_ledger
      WHERE partner_id = $1
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 14`,
    [partner.id, config.timezone],
  )).rows.map((r) => ({
    ...r,
    delivery_fees: round2(r.delivery_fees),
    partner_earnings: round2(r.partner_earnings),
    company_share: round2(r.company_share),
  }));

  const monthlyEarnings = (await db.query(
    `SELECT TO_CHAR((created_at AT TIME ZONE $2), 'YYYY-MM') AS month,
            COUNT(*) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive'))::int AS deliveries,
            COALESCE(SUM(delivery_charge) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS delivery_fees,
            COALESCE(SUM(partner_amount) FILTER (WHERE entry_type IN ('delivery_earning', 'free_delivery_incentive', 'reversal')), 0)::numeric(10,2) AS partner_earnings,
            COALESCE(SUM(company_amount) FILTER (WHERE entry_type = 'delivery_earning'), 0)::numeric(10,2) AS company_share
       FROM partner_ledger
      WHERE partner_id = $1
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 12`,
    [partner.id, config.timezone],
  )).rows.map((r) => ({
    ...r,
    delivery_fees: round2(r.delivery_fees),
    partner_earnings: round2(r.partner_earnings),
    company_share: round2(r.company_share),
  }));

  const ledger = (await db.query(
    `SELECT l.id, l.order_id, o.order_code, l.entry_type, l.delivery_charge, l.partner_share_pct,
            l.partner_amount, l.company_amount, l.note, l.created_at
       FROM partner_ledger l
       LEFT JOIN orders o ON o.id = l.order_id
      WHERE l.partner_id = $1
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 50`,
    [partner.id],
  )).rows.map((r) => ({
    ...r,
    delivery_charge: round2(r.delivery_charge),
    partner_share_pct: Number(r.partner_share_pct || 0),
    partner_amount: round2(r.partner_amount),
    company_amount: round2(r.company_amount),
  }));

  const withdrawals = (await db.query(
    `SELECT id, amount, payout_method, payout_details, status, transaction_ref, admin_note, created_at, processed_at
       FROM partner_withdrawals WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [partner.id],
  )).rows.map((w) => ({ ...w, amount: round2(w.amount) }));

  const tickets = (await db.query(
    `SELECT id, subject, message, status, admin_reply, created_at, updated_at
       FROM partner_tickets WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [partner.id],
  )).rows;

  const docs = await partnerDocTypes(partner.id);
  const availableOrders = partner.is_online
    ? await loadAvailableOrdersForPartner(partner.id, settings, partner.current_lat, partner.current_lng)
    : [];

  return {
    partner: partnerView(partner, docs),
    program: settings.partner_program,
    wallet,
    stats: {
      total_earnings: wallet.total_earnings,
      today_earnings: round2(todayRow.today_earnings || 0),
      today_deliveries: todayRow.today_deliveries || 0,
      available_balance: wallet.available_balance,
      withdrawable_balance: wallet.withdrawable_balance,
      pending_withdrawal: wallet.pending_withdrawal,
      paid_out: wallet.paid_out,
      min_withdrawal: wallet.min_withdrawal,
      can_withdraw: wallet.can_withdraw,
      shortfall_to_withdraw: wallet.shortfall_to_withdraw,
      completed_deliveries: statsRow.completed_deliveries || 0,
      cancelled_deliveries: statsRow.cancelled_deliveries || 0,
      active_deliveries: statsRow.active_deliveries || 0,
    },
    orders,
    available_orders: availableOrders,
    daily_earnings: dailyEarnings,
    monthly_earnings: monthlyEarnings,
    ledger,
    withdrawals,
    tickets,
  };
}

// Public program details (commission %, min withdrawal, EV compliance flag & current Terms & Conditions)
router.get('/program-info', asyncH(async (req, res) => {
  const s = await getSettings();
  res.json({
    program: s.partner_program,
    vehicle_categories: [
      { id: 'bicycle', label: 'Bicycle', requires_dl_rc: false },
      { id: 'e_vehicle', label: 'E-Vehicle (EV)', requires_dl_rc: Boolean(s.partner_program?.ev_requires_license_rc) },
      { id: 'other', label: 'Other Vehicles (Motorcycle, Scooter, Car)', requires_dl_rc: true },
    ],
  });
}));

// Register as a new Delivery Partner (3-step conditional document workflow)
router.post('/register', registerLimit, kycUpload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'aadhaar', maxCount: 1 },
  { name: 'pan', maxCount: 1 },
  { name: 'dl', maxCount: 1 },
  { name: 'dl_back', maxCount: 1 },
  { name: 'rc', maxCount: 1 },
]), asyncH(async (req, res) => {
  const b = parse(baseRegisterSchema, req.body);
  const pwErr = passwordProblem(b.password);
  if (pwErr) throw badRequest(pwErr, 'WEAK_PASSWORD');

  const settings = await getSettings();
  const { vehicleCategory, vehicleType, evExempt } = normaliseVehicleInput(b.vehicle_category, b.vehicle_type, b.vehicle_ev_exempt);
  const evRequiresDocs = Boolean(settings.partner_program?.ev_requires_license_rc);
  const requiresVehicleAndDl = vehicleCategory === 'other' || (vehicleCategory === 'e_vehicle' && (!evExempt || evRequiresDocs));

  if (requiresVehicleAndDl) {
    if (!b.vehicle_number || !/^[A-Z0-9 -]{4,20}$/.test(b.vehicle_number)) {
      throw badRequest('Enter a valid Vehicle Registration Number for this vehicle category.', 'BAD_VEHICLE_NUMBER');
    }
    if (!b.dl_number || !/^[A-Z0-9 -]{6,25}$/.test(b.dl_number)) {
      throw badRequest('Enter a valid Driving Licence number for this vehicle category.', 'BAD_DL_NUMBER');
    }
  }

  const files = req.files || {};
  const processedDocs = {
    photo: await processDocImage(files.photo?.[0], 'Profile Photograph'),
    aadhaar: await processDocImage(files.aadhaar?.[0], 'Aadhaar Card photo'),
    pan: await processDocImage(files.pan?.[0], 'PAN Card photo'),
  };

  if (requiresVehicleAndDl) {
    processedDocs.dl = await processDocImage(files.dl?.[0], 'Driving Licence Front photo');
    processedDocs.rc = await processDocImage(files.rc?.[0], 'Vehicle RC photo');
    if (files.dl_back?.[0]) {
      processedDocs.dl_back = await processDocImage(files.dl_back[0], 'Driving Licence Back photo');
    }
  } else {
    if (files.dl?.[0]) processedDocs.dl = await processDocImage(files.dl[0], 'Driving Licence photo');
    if (files.dl_back?.[0]) processedDocs.dl_back = await processDocImage(files.dl_back[0], 'Driving Licence Back photo');
    if (files.rc?.[0]) processedDocs.rc = await processDocImage(files.rc[0], 'Vehicle RC photo');
  }

  const aadhaarHash = sha256(`bhookzy-aadhaar:${b.aadhaar_number}`);
  const aadhaarMasked = `XXXX-XXXX-${b.aadhaar_number.slice(-4)}`;
  const passHash = await hashPassword(b.password);

  const dupChecks = [
    db.query('SELECT id FROM delivery_partners WHERE phone = $1', [b.phone]),
    db.query('SELECT id FROM delivery_partners WHERE LOWER(email) = LOWER($1)', [b.email]),
    db.query('SELECT id FROM delivery_partners WHERE aadhaar_hash = $1', [aadhaarHash]),
    db.query('SELECT id FROM delivery_partners WHERE pan_number = $1', [b.pan_number]),
  ];
  const [dupPhone, dupEmail, dupAadhaar, dupPan] = await Promise.all(dupChecks);
  if (dupPhone.rows.length) throw conflict('A delivery partner account with this mobile number already exists.', 'PHONE_EXISTS');
  if (dupEmail.rows.length) throw conflict('A delivery partner account with this email already exists.', 'EMAIL_EXISTS');
  if (dupAadhaar.rows.length) throw conflict('This Aadhaar number is already registered with another partner.', 'AADHAAR_EXISTS');
  if (dupPan.rows.length) throw conflict('This PAN number is already registered with another partner.', 'PAN_EXISTS');

  if (requiresVehicleAndDl && b.dl_number) {
    const dupDl = await db.query('SELECT id FROM delivery_partners WHERE dl_number = $1', [b.dl_number]);
    if (dupDl.rows.length) throw conflict('This Driving Licence number is already registered.', 'DL_EXISTS');
  }

  const partnerCode = `BKZDP-${crypto.randomInt(10000, 99999)}`;
  const created = await db.tx(async (client) => {
    const ins = await client.query(
      `INSERT INTO delivery_partners (
         partner_code, full_name, phone, email, password_hash, address, city, pin_code, emergency_contact,
         vehicle_category, vehicle_type, vehicle_ev_exempt, vehicle_number, aadhaar_masked, aadhaar_hash,
         pan_number, dl_number, bank_account_holder, bank_account_number, bank_ifsc, upi_id,
         terms_version, terms_accepted_at, status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now(),'pending')
       RETURNING *`,
      [
        partnerCode, b.full_name, b.phone, b.email, passHash, b.address, b.city, b.pin_code, b.emergency_contact,
        vehicleCategory, vehicleType, evExempt,
        requiresVehicleAndDl ? b.vehicle_number : null,
        aadhaarMasked, aadhaarHash, b.pan_number,
        requiresVehicleAndDl ? b.dl_number : null,
        b.bank_account_holder, b.bank_account_number, b.bank_ifsc, b.upi_id || null,
        settings.partner_program.policy_version || '1.1',
      ],
    );
    const row = ins.rows[0];
    for (const [docType, fileData] of Object.entries(processedDocs)) {
      await client.query(
        `INSERT INTO partner_documents (partner_id, doc_type, mime_type, file_data) VALUES ($1,$2,$3,$4)`,
        [row.id, docType, fileData.mime, fileData.bytes],
      );
    }
    return row;
  });

  const token = await createPartnerSession(created.id, req);
  setSessionCookie(res, token, req, 'partner');
  res.status(201).json({
    partner: partnerView(created, Object.keys(processedDocs)),
    message: 'Application submitted successfully! Admin will verify your documents and activate your account shortly.',
  });
}));

// Resubmit documents or bank/vehicle corrections requested by Admin
router.post('/resubmit-docs', attachPartner, requirePartner, kycUpload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'aadhaar', maxCount: 1 },
  { name: 'pan', maxCount: 1 },
  { name: 'dl', maxCount: 1 },
  { name: 'dl_back', maxCount: 1 },
  { name: 'rc', maxCount: 1 },
]), asyncH(async (req, res) => {
  if (!['pending', 'correction_requested'].includes(req.partner.status)) {
    throw conflict('Document corrections can only be submitted while your application is pending or flagged for correction.', 'NOT_EDITABLE');
  }
  const files = req.files || {};
  const updates = {};
  for (const dt of DOC_TYPES) {
    if (files[dt]?.[0]) {
      updates[dt] = await processDocImage(files[dt][0], dt.toUpperCase());
    }
  }
  const b = parse(z.object({
    vehicle_number: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : undefined)),
    dl_number: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : undefined)),
    bank_account_holder: optText(80).optional(),
    bank_account_number: z.string().nullish().transform((s) => (s ? s.replace(/\s+/g, '') : undefined)).refine((v) => v === undefined || /^\d{9,20}$/.test(v), 'Enter a valid 9-20 digit Bank Account number'),
    bank_ifsc: z.string().nullish().transform((s) => (s ? s.trim().toUpperCase() : undefined)).refine((v) => v === undefined || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), 'Enter a valid 11-character IFSC code'),
    upi_id: z.string().nullish().transform((s) => (s ? s.trim().toLowerCase() : undefined)),
  }), req.body || {});

  if (!Object.keys(updates).length && !Object.values(b).some((v) => v !== undefined)) {
    throw badRequest('Upload at least one updated document or update a bank/vehicle detail.', 'NO_CHANGES');
  }

  await db.tx(async (client) => {
    for (const [docType, fileData] of Object.entries(updates)) {
      await client.query(
        `INSERT INTO partner_documents (partner_id, doc_type, mime_type, file_data)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (partner_id, doc_type)
         DO UPDATE SET mime_type = EXCLUDED.mime_type, file_data = EXCLUDED.file_data, uploaded_at = now()`,
        [req.partner.id, docType, fileData.mime, fileData.bytes],
      );
    }
    const sets = [`status = 'pending'`, 'correction_note = NULL', 'rejection_reason = NULL'];
    const params = [req.partner.id];
    const addSet = (col, val) => {
      if (val !== undefined) {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      }
    };
    addSet('vehicle_number', b.vehicle_number);
    addSet('dl_number', b.dl_number);
    addSet('bank_account_holder', b.bank_account_holder);
    addSet('bank_account_number', b.bank_account_number);
    addSet('bank_ifsc', b.bank_ifsc);
    addSet('upi_id', b.upi_id);
    if (b.bank_account_number || b.bank_ifsc || b.bank_account_holder) {
      sets.push('bank_verified = false');
    }
    await client.query(`UPDATE delivery_partners SET ${sets.join(', ')} WHERE id = $1`, params);
  });

  const refreshed = (await db.query('SELECT * FROM delivery_partners WHERE id = $1', [req.partner.id])).rows[0];
  const docs = await partnerDocTypes(req.partner.id);
  res.json({ partner: partnerView(refreshed, docs), message: 'Updated documents submitted for Admin re-verification.' });
}));

// Partner Login (by mobile number or email + password)
router.post('/login', loginLimit, asyncH(async (req, res) => {
  const b = parse(loginSchema, req.body);
  const ident = b.identifier.trim();
  const isEmail = ident.includes('@');
  const normPhone = isEmail ? null : normalisePhone(ident);

  const ipFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE ip = $1 AND success = false AND created_at > now() - interval '15 minutes'`,
    [req.ip],
  )).rows[0].n;
  if (ipFails >= MAX_FAILS_PER_IP) throw new HttpError(429, 'Too many failed sign-in attempts from this network. Try again in 15 minutes.', 'RATE_LIMITED');

  let partner = null;
  if (isEmail) {
    partner = (await db.query('SELECT * FROM delivery_partners WHERE LOWER(email) = LOWER($1)', [ident])).rows[0];
  } else if (normPhone) {
    partner = (await db.query('SELECT * FROM delivery_partners WHERE phone = $1', [normPhone])).rows[0];
  }

  const key = `partner:${isEmail ? ident.toLowerCase() : (normPhone || ident)}`;
  const acctFails = (await db.query(
    `SELECT count(*)::int AS n FROM login_attempts WHERE email = $1 AND success = false AND created_at > now() - interval '15 minutes'`,
    [key],
  )).rows[0].n;
  if (acctFails >= MAX_FAILS_PER_ACCOUNT) throw new HttpError(429, 'Too many wrong passwords. Please wait 15 minutes before trying again.', 'LOCKED');

  const ok = partner ? await verifyPassword(b.password, partner.password_hash) : await dummyVerify(b.password);
  await db.query('INSERT INTO login_attempts(email, ip, success) VALUES ($1,$2,$3)', [key, req.ip, !!(partner && ok)]);

  if (!partner || !ok) throw new HttpError(401, 'Incorrect mobile number/email or password.', 'BAD_CREDENTIALS');
  if (partner.status === 'suspended') throw forbidden('Your partner account has been suspended. Please contact Admin.');

  const token = await createPartnerSession(partner.id, req);
  await db.query('UPDATE delivery_partners SET last_login_at = now() WHERE id = $1', [partner.id]);
  setSessionCookie(res, token, req, 'partner');

  const docs = await partnerDocTypes(partner.id);
  res.json({ partner: partnerView(partner, docs) });
}));

router.post('/logout', asyncH(async (req, res) => {
  await destroyPartnerSession(getSessionToken(req, 'partner'));
  clearSessionCookie(res, req, 'partner');
  res.json({ ok: true });
}));

// Authenticated profile + program T&C (works even while pending/correction_requested)
router.get('/me', attachPartner, requirePartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const docs = await partnerDocTypes(req.partner.id);
  res.json({ partner: partnerView(req.partner, docs), program: s.partner_program });
}));

// Authenticated Partner reads only their OWN uploaded KYC document
router.get('/documents/:docType', attachPartner, requirePartner, asyncH(async (req, res) => {
  const docType = String(req.params.docType || '').toLowerCase();
  if (!DOC_TYPES.includes(docType)) throw notFound('Document not found');
  const row = (await db.query(
    'SELECT mime_type, file_data FROM partner_documents WHERE partner_id = $1 AND doc_type = $2',
    [req.partner.id, docType],
  )).rows[0];
  if (!row) throw notFound('Document not uploaded');
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(row.file_data);
}));

// Toggle partner availability (Online / Offline)
router.post('/online', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const online = Boolean(req.body && req.body.is_online);
  await db.query(
    `UPDATE delivery_partners
        SET is_online = $2,
            last_seen_online_at = CASE WHEN $2 THEN now() ELSE last_seen_online_at END
      WHERE id = $1`,
    [req.partner.id, online],
  );
  res.json({ is_online: online });
}));

// Update Delivery Partner Live GPS coordinates
router.post('/location', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const b = parse(z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  }), req.body);

  await db.tx(async (client) => {
    await client.query(
      `UPDATE delivery_partners
          SET current_lat = $2, current_lng = $3, location_updated_at = now()
        WHERE id = $1`,
      [req.partner.id, b.lat, b.lng],
    );
    await client.query(
      `UPDATE orders
          SET rider_lat = $2, rider_lng = $3, rider_location_at = now()
        WHERE delivery_partner_id = $1
          AND status IN ('confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery')`,
      [req.partner.id, b.lat, b.lng],
    );
  });

  res.json({ ok: true, lat: b.lat, lng: b.lng });
}));

// Live incoming/unassigned delivery orders for online riders (first-accept claims it)
router.get('/available', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const available_orders = req.partner.is_online
    ? await loadAvailableOrdersForPartner(req.partner.id, s, req.partner.current_lat, req.partner.current_lng)
    : [];
  res.json({ available_orders, is_online: !!req.partner.is_online });
}));

// Partner accepts a broadcast or directly assigned order
router.post('/orders/:id/accept', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order ID.');
  const s = await getSettings();
  const rate = Number(s.partner_program?.commission_pct ?? 75);
  const incentive = Number(s.partner_program?.free_delivery_incentive ?? 0);

  const accepted = await db.tx(async (client) => {
    const cur = (await client.query(
      `SELECT o.*, r.latitude AS restaurant_lat, r.longitude AS restaurant_lng
         FROM orders o
         LEFT JOIN restaurants r ON r.id = o.restaurant_id
        WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId],
    )).rows[0];
    if (!cur) throw notFound('Order not found.');
    if (cur.status === 'cancelled' || cur.status === 'delivered') {
      throw conflict('This order is already finished or cancelled.', 'ORDER_CLOSED');
    }
    if (!['confirmed', 'preparing', 'ready_for_pickup'].includes(cur.status)) {
      throw conflict('This order is not ready for delivery dispatch yet.', 'NOT_DISPATCHABLE');
    }
    const alreadyTakenByOther = cur.delivery_partner_id && cur.delivery_partner_id !== req.partner.id;
    if (alreadyTakenByOther) {
      throw conflict('Another Delivery Partner already accepted this order!', 'ALREADY_CLAIMED');
    }
    if (cur.delivery_partner_id === req.partner.id && cur.delivery_stage && cur.delivery_stage !== 'assigned') {
      throw conflict('You already accepted this order.', 'ALREADY_ACCEPTED');
    }

    const split = calculateDeliverySplit(cur.delivery_fee || 0, rate, incentive);
    const distKm = haversineKm(cur.restaurant_lat, cur.restaurant_lng, cur.customer_lat, cur.customer_lng);

    await client.query(
      `UPDATE orders
          SET delivery_partner_id = $2,
              delivery_stage = 'accepted',
              partner_assigned_at = COALESCE(partner_assigned_at, now()),
              partner_accepted_at = now(),
              partner_commission_rate = $3,
              partner_earning = $4,
              delivery_distance_km = COALESCE(delivery_distance_km, $5)
        WHERE id = $1`,
      [orderId, req.partner.id, split.partner_share_pct, split.partner_earning, distKm],
    );
    await client.query('DELETE FROM partner_order_rejections WHERE order_id = $1 AND partner_id = $2', [orderId, req.partner.id]);
    await client.query(
      `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note)
       VALUES ($1, $2, $2, NULL, $3)`,
      [orderId, cur.status, `Accepted by Delivery Partner ${req.partner.full_name} (${req.partner.partner_code})`],
    );
    return { order_id: orderId, order_code: cur.order_code, partner_earning: split.partner_earning };
  });

  res.json(accepted);
}));

// Partner rejects or skips an incoming delivery offer (stops sound/popup for that order)
router.post('/orders/:id/reject', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order ID.');
  const reason = req.body?.reason ? String(req.body.reason).trim().slice(0, 200) : 'Partner declined';

  await db.tx(async (client) => {
    const cur = (await client.query('SELECT id, delivery_partner_id, delivery_stage, status FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
    if (!cur) throw notFound('Order not found.');
    await client.query(
      `INSERT INTO partner_order_rejections(order_id, partner_id, reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (order_id, partner_id) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()`,
      [orderId, req.partner.id, reason],
    );
    // If directly pre-assigned to this partner before acceptance, return to dispatch pool
    if (cur.delivery_partner_id === req.partner.id && (!cur.delivery_stage || cur.delivery_stage === 'assigned')) {
      await client.query(
        `UPDATE orders
            SET delivery_partner_id = NULL,
                delivery_stage = 'unassigned',
                partner_assigned_at = NULL,
                partner_commission_rate = NULL,
                partner_earning = 0
          WHERE id = $1`,
        [orderId],
      );
      await client.query(
        `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note)
         VALUES ($1, $2, $2, NULL, $3)`,
        [orderId, cur.status, `Assignment declined by ${req.partner.partner_code}: ${reason}`],
      );
    }
  });

  res.json({ rejected: true, order_id: orderId });
}));

// Full dashboard data: overview, orders, daily/monthly earnings, ledger, available requests, withdrawals, support
router.get('/dashboard', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const payload = await buildPartnerDashboardPayload(req.partner, s);
  res.json(payload);
}));

// 6-stage Delivery Workflow: Accepted -> Reached Pickup -> Order Picked Up -> Out for Delivery -> Delivered
async function handleDeliveryStageUpdate(req, res) {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw badRequest('Invalid order ID.');

  const b = parse(z.object({
    stage: z.enum(['accepted', 'reached_pickup', 'picked_up', 'out_for_delivery', 'delivered']).optional(),
    to: z.enum(['accepted', 'reached_pickup', 'picked_up', 'out_for_delivery', 'delivered']).optional(),
    collect_cod: bool.optional().default(true),
    note: optText(240),
  }), req.body || {});
  const targetStage = b.stage || b.to;
  if (!targetStage) throw badRequest('Target delivery stage is required.', 'STAGE_REQUIRED');

  const cur = (await db.query('SELECT * FROM orders WHERE id = $1 AND delivery_partner_id = $2', [orderId, req.partner.id])).rows[0];
  if (!cur) throw notFound('Assigned order not found.');
  if (cur.status === 'delivered' || cur.status === 'cancelled') {
    throw conflict('This order is already closed.', 'ORDER_CLOSED');
  }

  const currentStage = cur.delivery_stage && DELIVERY_STAGES.includes(cur.delivery_stage)
    ? cur.delivery_stage
    : (cur.status === 'out_for_delivery' ? 'out_for_delivery' : 'assigned');
  const fromIdx = DELIVERY_STAGES.indexOf(currentStage);
  const toIdx = DELIVERY_STAGES.indexOf(targetStage);
  if (toIdx <= fromIdx) {
    throw conflict(`Order is already at "${currentStage}". You can only advance forward.`, 'BAD_STAGE_TRANSITION');
  }

  if (targetStage === 'accepted' || targetStage === 'reached_pickup' || targetStage === 'picked_up') {
    const colMap = {
      accepted: 'partner_accepted_at',
      reached_pickup: 'partner_reached_pickup_at',
      picked_up: 'partner_picked_up_at',
    };
    const stageLabels = {
      accepted: 'Order accepted by delivery partner',
      reached_pickup: 'Delivery partner reached pickup location',
      picked_up: 'Order picked up from kitchen/vendor',
    };
    await db.tx(async (client) => {
      const sets = [`delivery_stage = $2`, `${colMap[targetStage]} = COALESCE(${colMap[targetStage]}, now())`];
      if (targetStage === 'reached_pickup') sets.push('partner_accepted_at = COALESCE(partner_accepted_at, now())');
      if (targetStage === 'picked_up') {
        sets.push('partner_accepted_at = COALESCE(partner_accepted_at, now())');
        sets.push('partner_reached_pickup_at = COALESCE(partner_reached_pickup_at, now())');
      }
      await client.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = $1`, [orderId, targetStage]);
      await client.query(
        `INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, note) VALUES ($1, $2, $2, NULL, $3)`,
        [orderId, cur.status, `${stageLabels[targetStage]} (${req.partner.partner_code})${b.note ? ` — ${b.note}` : ''}`],
      );
    });
    return res.json({ id: orderId, stage: targetStage, status: cur.status });
  }

  if (targetStage === 'delivered' && cur.status !== 'out_for_delivery') {
    await changeStatus(
      orderId,
      { to: 'out_for_delivery', note: `Picked up & out for delivery by ${req.partner.partner_code}` },
      { id: null, role: 'owner' },
      { all: true },
    );
  }

  if (targetStage === 'picked_up' || targetStage === 'out_for_delivery') {
    await db.query(
      `UPDATE orders
          SET partner_accepted_at = COALESCE(partner_accepted_at, now()),
              partner_reached_pickup_at = COALESCE(partner_reached_pickup_at, now()),
              partner_picked_up_at = COALESCE(partner_picked_up_at, now())
        WHERE id = $1`,
      [orderId],
    );
  }

  const out = await changeStatus(
    orderId,
    {
      to: targetStage,
      note: b.note || `Updated by Delivery Partner ${req.partner.full_name} (${req.partner.partner_code})`,
      collect_cod: b.collect_cod,
    },
    { id: null, role: 'owner' },
    { all: true },
  );
  res.json({ ...out, stage: targetStage });
}

router.post('/deliveries/:id/stage', attachPartner, requireApprovedPartner, handleDeliveryStageUpdate);
router.post('/deliveries/:id/status', attachPartner, requireApprovedPartner, handleDeliveryStageUpdate);

// Request Wallet Withdrawal (enforces ₹700 minimum & verified/registered bank/UPI details)
router.post('/withdrawals', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const s = await getSettings();
  const minWd = Number(s.partner_program?.min_withdrawal ?? 700);
  const b = parse(z.object({
    amount: z.coerce.number().positive('Enter a valid withdrawal amount').max(100000),
    payout_method: z.enum(['bank', 'upi']),
  }), req.body);

  const reqAmount = round2(b.amount);
  if (reqAmount < minWd) {
    throw badRequest(`Minimum withdrawal amount is ₹${minWd}.`, 'BELOW_MINIMUM');
  }

  if (b.payout_method === 'upi' && !req.partner.upi_id) {
    throw badRequest('No UPI ID saved on your profile. Please choose Bank Transfer or contact Admin.', 'MISSING_UPI');
  }
  if (b.payout_method === 'bank' && (!req.partner.bank_account_number || !req.partner.bank_ifsc || !req.partner.bank_account_holder)) {
    throw badRequest('Complete bank account holder, number, and IFSC code are required for Bank withdrawals.', 'MISSING_BANK');
  }

  const details = b.payout_method === 'upi'
    ? `UPI: ${req.partner.upi_id}`
    : `${req.partner.bank_account_holder} · ${req.partner.bank_account_number} (${req.partner.bank_ifsc})`;

  const row = await db.tx(async (client) => {
    const wallet = await getPartnerWallet(client, req.partner.id, s, { forUpdate: true });
    if (wallet.available_balance < minWd) {
      throw conflict(`Minimum ₹${minWd} wallet balance required to withdraw. Available: ₹${wallet.available_balance.toFixed(2)}.`, 'BELOW_MINIMUM');
    }
    if (reqAmount > wallet.available_balance) {
      throw conflict(`Insufficient available balance. Withdrawable right now: ₹${wallet.available_balance.toFixed(2)}.`, 'INSUFFICIENT_BALANCE');
    }
    const ins = await client.query(
      `INSERT INTO partner_withdrawals (partner_id, amount, payout_method, payout_details, status)
       VALUES ($1, $2, $3, $4, 'pending') RETURNING *`,
      [req.partner.id, reqAmount, b.payout_method, details],
    );
    return { ...ins.rows[0], amount: round2(ins.rows[0].amount) };
  });

  res.status(201).json({ withdrawal: row });
}));

// Support Complaint / Query
router.post('/tickets', attachPartner, requireApprovedPartner, asyncH(async (req, res) => {
  const b = parse(z.object({
    subject: text(3, 120),
    message: text(10, 1500),
  }), req.body);

  const row = (await db.query(
    `INSERT INTO partner_tickets (partner_id, subject, message) VALUES ($1, $2, $3) RETURNING *`,
    [req.partner.id, b.subject, b.message],
  )).rows[0];
  res.status(201).json({ ticket: row });
}));

module.exports = router;
