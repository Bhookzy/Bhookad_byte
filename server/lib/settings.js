'use strict';
const db = require('../db');

// Defaults reproduce the behaviour/branding of the original Bhookzy site.
const DEFAULTS = {
  business: {
    name: 'Bhookzy',
    tagline: 'Har Bite Mein Swaad, Har Order Mein Bharosa.',
    phone: '9110062453',
    contact_numbers: ['9110062453'],
    email: 'support@bhookzy.com',
    address: 'Kanke Road & Morabadi, Ranchi, Jharkhand',
    maps_url: '',
    service_area_text: 'Kanke Road, Morabadi, Ranchi',
  },
  whatsapp: { order_number: '919110062453', support_number: '919110062453' },
  branding: {
    logo_url: '/logo.jpg',
    favicon_url: '',
    seo_title: 'Bhookzy.com | Veg & Non-Veg Food Delivery in Ranchi',
    seo_description: 'Order hot vegetarian and non-veg food online in Kanke Road & Morabadi, Ranchi. FREE delivery above ₹149.',
    hero_title: 'Delicious Veg Food Delivered to You',
    hero_bullets: ['Fresh & Tasty Food', 'Hygienic Kitchen', 'Free Delivery on ₹149+'],
    hero_image: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=450&q=80',
    nonveg_hero_title: 'Delicious Non-Veg Food Delivered to You',
    nonveg_hero_bullets: ['Fresh & Quality Meat', 'Hygienic & Safe Kitchen', 'Free Delivery on ₹149+'],
    nonveg_hero_image: 'https://images.unsplash.com/photo-1588166524941-3bf61a9c41db?auto=format&fit=crop&w=450&q=80',
    veg_world_badge: '🌿 VEG WORLD',
    nonveg_world_badge: '🍗 NON-VEG WORLD',
    search_placeholder: 'Search for food, restaurant, or dish ("malai chaap", "biryani", "momos")...',
    banner_enabled: false,
    banner_text: '',
    banner_link: '',
  },
  site_controls: {
    default_world: 'veg',
    enable_nonveg_world: true,
    default_language: 'en',
    show_language_switcher: true,
    show_pure_veg_filter: true,
    show_hero_banner: true,
    show_quick_actions: true,
    home_show_dishes: false,
    show_deals_section: false,
    show_upfront_ratings: false,
    show_bestseller_carousel: true,
    carousel_interval_sec: 3,
    show_trust_section: true,
    show_local_food_section: true,
    show_app_install_card: true,
    show_delivery_partner_join: true,
    show_restaurant_partner_join: true,
    show_location_selector: true,
    show_detect_location: true,
    require_login_to_order: true,
    allow_customer_cancel: true,
    allow_reviews_submission: true,
    auto_approve_reviews: false,
    support_require_order_phone: true,
    auto_open_whatsapp_on_order: true,
    why_choose_title: 'Why Choose Bhookzy?',
    why_choose_points: ['Dedicated Veg & Non-Veg Kitchens', 'Great Combos & FREE Delivery ₹149+', 'Direct WhatsApp Order & UPI/COD'],
    app_card_badge: 'HOME SCREEN APP',
    app_card_title: 'Use Bhookzy Like an App',
    app_card_subtitle: 'Tap browser menu (⋮) → "Add to Home Screen"',
  },
  social: { instagram: '', facebook: '', youtube: '', x: '' },
  footer: { text: 'Har Bite Mein Swaad, Har Order Mein Bharosa • Kanke Road & Morabadi, Ranchi' },
  hours: { open: '17:00', close: '22:30', days: [0, 1, 2, 3, 4, 5, 6] },
  service: {
    accepting_orders: true,
    temporarily_closed: false,
    closed_message: 'We are temporarily closed. Please check back soon!',
    enforce_hours: false,
    default_delivery_charge: 20,
    default_free_delivery_threshold: 149,
    min_order_value: 0,
    delivery_info: 'Express delivery within 3 KM of Kanke Road & Morabadi. FREE delivery on orders ₹149+, ₹20 below ₹149.',
  },
  payment: {
    cod_enabled: true,
    upi_whatsapp_enabled: true,
    upi_number: '9110062453',
    upi_id: '9110062453@upi',
    upi_name: 'Bhookzy',
    upi_qr_url: '',
    manual_verification_enabled: true,
    razorpay_enabled: false,
    razorpay_key_id: '',
    razorpay_key_secret: '',
  },
  cloudinary: { cloud_name: '', api_key: '', api_secret: '' },
  partner_program: {
    commission_pct: 75,
    min_withdrawal: 700,
    ev_requires_license_rc: false,
    free_delivery_incentive: 0,
    advance_notice_days: 7,
    policy_version: '1.1',
    policy_updated_at: '2026-12-28T00:00:00.000Z',
    policy_notice: 'Default 75% share of collected delivery charges (25% company share), exact decimal ledger, ₹700 minimum withdrawal threshold. Advance notice is shared before any rate change.',
    terms_text: [
      '1. Commission Policy: Delivery Partner receives the configured percentage (default 75%) of eligible delivery charges collected by the company. The remaining share (default 25%) is retained by the company. Commission is NOT calculated on food or product value, and ₹0 free-delivery orders carry ₹0 delivery fee share unless a separate company incentive applies.',
      '2. Registration & Conditional Compliance: Partners must submit accurate personal details, photo, Aadhaar, PAN, and verified bank details. Motorcycles/scooters/cars require Driving Licence & Vehicle RC; Bicycles and legally exempt E-Vehicles are verified accordingly.',
      '3. Company Rights & Policies: The company may update policies, commission rates, EV compliance rules, or withdrawal thresholds with advance notice to partners (except urgent legal/security actions) and may approve, request corrections, suspend, or terminate accounts for valid operational or policy reasons.',
      '4. Partner Responsibilities: Maintain valid documents, deliver orders professionally across all assigned stages, and never engage in fraud, fake deliveries, or misuse of customer contact data.',
      '5. Payments & ₹700 Withdrawal Rule: Earnings credit into an immutable ledger upon successful delivery. Withdrawals require at least ₹700 available balance (configurable by Admin) and a verified bank/UPI account.',
      '6. Data Privacy: Sensitive documents (Aadhaar, PAN, Licence, RC, Bank numbers) are stored securely and restricted strictly to verification and payouts — never shown to customers or other partners.',
      '7. Acceptance: By registering, the partner confirms they have read, understood, and accepted these Terms & Conditions.',
    ].join('\n\n'),
  },
  restaurant_program: {
    partner_share_pct: 85,
    min_withdrawal: 200,
    advance_notice_days: 7,
    policy_version: '1.0',
    policy_updated_at: '2026-12-19T00:00:00.000Z',
    policy_notice: 'Default 85% Kitchen Share of net food order value (15% Bhookzy platform fee). Advance notice is shared with restaurant partners before policy changes.',
    terms_text: [
      '1. Revenue Share Policy: Restaurant Partner receives the configured share (default 85%) of net food order value (item subtotal minus restaurant/coupon discounts). Bhookzy retains the remaining platform service fee (default 15%). Delivery charges are settled separately with Delivery Partners.',
      '2. Kitchen Verification & FSSAI Compliance: All restaurant partners must submit valid FSSAI registration/licence, PAN, Aadhaar KYC, restaurant & owner photos, genuine menu prices, and accurate address/Google Maps details. Listings go live after Admin approval.',
      '3. Pure-Veg Hygiene & Food Quality: Restaurants listed on Bhookzy Pure-Veg must maintain 100% vegetarian kitchen preparation standards, accurate "No Onion & Garlic" handling where marked, and timely order acceptance.',
      '4. Company Rights & Policy Updates: Bhookzy may update commission rates, operational SLAs, and platform policies with advance notice to partners (except urgent legal/food-safety actions), and may pause, reject, or suspend listings for policy or hygiene violations.',
      '5. Menu & Pricing Control: Approved Restaurant Partners can add dishes, manage stock availability, and update descriptions/prices through their dashboard in real time.',
      '6. Payments & Settlements: Net earnings credit automatically when orders are delivered. Approved payout requests are settled directly to the verified Bank Account or UPI ID.',
      '7. Data Privacy & Acceptance: Sensitive KYC documents (Aadhaar, PAN, FSSAI) remain confidential and are never exposed publicly. By registering, the partner confirms acceptance of these Terms & Conditions.',
    ].join('\n\n'),
  },
  flash_feast: {
    enabled: true,
    auto_popup: true,
    require_admin_approval: false,
    min_discount_pct: 20,
    max_discount_pct: 80,
    allowed_durations: [1, 2],
    max_holding_hours: 3,
  },
};

const PUBLIC_KEYS = {
  business: ['name', 'tagline', 'phone', 'contact_numbers', 'email', 'address', 'maps_url', 'service_area_text'],
  whatsapp: ['order_number', 'support_number'],
  branding: null, site_controls: null, social: null, footer: null, hours: null,
  service: ['accepting_orders', 'temporarily_closed', 'closed_message', 'enforce_hours', 'default_delivery_charge', 'default_free_delivery_threshold', 'min_order_value', 'delivery_info'],
  payment: ['cod_enabled', 'upi_whatsapp_enabled', 'upi_number', 'upi_name', 'upi_qr_url', 'manual_verification_enabled', 'razorpay_enabled', 'razorpay_key_id'],   // upi_id and razorpay_key_secret stay off /api/menu; served securely at checkout
  flash_feast: ['enabled', 'auto_popup', 'max_discount_pct', 'allowed_durations'],
};

let cache = null; let cachedAt = 0;
const TTL_MS = 3000;

async function loadAll() {
  const { rows } = await db.query('SELECT key, value FROM store_settings');
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = { ...DEFAULTS[k] };
  let menuVersion = 1;
  for (const r of rows) {
    if (r.key === 'menu_version') { menuVersion = Number(r.value) || 1; continue; }
    if (out[r.key] && typeof r.value === 'object' && !Array.isArray(r.value)) out[r.key] = { ...DEFAULTS[r.key], ...r.value };
  }
  out.menu_version = menuVersion;
  return out;
}

async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cachedAt < TTL_MS) return cache;
  cache = await loadAll(); cachedAt = Date.now();
  return cache;
}

function publicSettings(all) {
  const out = {};
  for (const [group, keys] of Object.entries(PUBLIC_KEYS)) {
    out[group] = keys ? Object.fromEntries(keys.map((k) => [k, all[group][k]])) : all[group];
  }
  return out;
}

async function saveGroup(group, value, userId, client = db) {
  if (!DEFAULTS[group]) throw new Error(`Unknown settings group ${group}`);
  await client.query(
    `INSERT INTO store_settings(key, value, updated_by) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [group, JSON.stringify(value), userId || null]);
  invalidate();
}

/** Bump the version customers poll to know the catalogue changed. */
async function bumpMenuVersion(client = db) {
  await client.query(
    `INSERT INTO store_settings(key, value) VALUES ('menu_version', '1'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = to_jsonb((store_settings.value #>> '{}')::int + 1), updated_at = now()`);
  invalidate();
}

function invalidate() { cache = null; }

function storeStatus(all) {
  const svc = all.service || DEFAULTS.service;
  return {
    open: !svc.temporarily_closed && !!svc.accepting_orders,
    temporarily_closed: !!svc.temporarily_closed,
    accepting_orders: !!svc.accepting_orders,
    enforce_hours: !!svc.enforce_hours,
    closed_message: svc.closed_message || DEFAULTS.service.closed_message,
  };
}

module.exports = { DEFAULTS, getSettings, publicSettings, storeStatus, saveGroup, bumpMenuVersion, invalidate };
