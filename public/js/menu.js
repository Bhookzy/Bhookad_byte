/* Bhookzy storefront — Modern Mobile-First Experience: Home, Explore, Offers, Kitchen Page, Carousel, Search, Cart Triggers & Policies. */
'use strict';
const S = BK.S;
const DIET_KEY = 'bkz_diet_v1';
const savedDiet = BK.store.get(DIET_KEY, 'all');
const MENU_CACHE_KEY = 'bkz_menu_cache_v3';
const PAGE_SIZE = 24;
Object.assign(S, {
  view: 'home',            // 'home' | 'explore' | 'offers'
  q: '',
  restaurantId: null,
  restTab: 'dishes',
  category: 'All',
  quickCat: '',            // key from QUICK_CATEGORIES when clicked
  exploreTab: 'all',       // 'all' | 'popular' | 'trending' | 'recent' | 'combos' | 'saved'
  priceBand: 'all',        // 'all' | 'under50' | 'under100' | 'under150' | 'under200' | 'custom'
  exploreSource: 'all',    // 'all' | 'restaurant' | 'local'
  exploreArea: '',         // configurable area short_name/name filter
  exploreCustomBudget: '', // custom ₹ max budget
  restSectionFood: 'all',  // 'all' | 'veg' | 'nonveg' (independent filter on Restaurants section)
  restSectionArea: '',     // area filter on Restaurants section
  localFoodType: 'all',    // 'all' | 'veg' | 'nonveg' (Local Food flow)
  localArea: '',           // Ranchi area filter on Local Food flow
  localBudget: '',         // max budget ₹ (50, 100, 150, 200, or custom)
  offersTab: 'all',        // 'all' | 'discounts' | 'combos' | 'free_delivery' | 'coupons' | 'limited'
  dietary: ['all', 'no_og', 'with_og'].includes(savedDiet) ? savedDiet : 'all',
  bestseller: false,
  under99: false,
  halfFull: false,
  offers: false,
  saved: false,
  sort: 'rec',
  zoneId: null,
  customArea: '',
  limit: PAGE_SIZE,
  cardVariant: {},
});

const isNonVegFood = (p) => p && (p.food_type === 'non_veg' || p.food_type === 'egg');
const isDishInWorld = (p, world = BK.world) => {
  if (!p) return false;
  return world === 'nonveg' ? isNonVegFood(p) : !isNonVegFood(p);
};
BK.isNonVegFood = isNonVegFood;
BK.isDishInWorld = isDishInWorld;

const QUICK_CATEGORIES = [
  { key: 'thali', label: 'Thali', icon: '🍱', rx: /thali|platter|plate\b/i, img: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=240&q=80' },
  { key: 'north_indian', label: 'North Indian', icon: '🍛', rx: /paneer|chaap|kulcha|naan|roti|dal|kadhai|masala|tandoori|tikka|curry|biryani|chicken|mutton/i, img: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=240&q=80' },
  { key: 'south_indian', label: 'South Indian', icon: '🥞', rx: /dosa|uttapam|idli|sambar|vada/i, img: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=240&q=80' },
  { key: 'chinese', label: 'Chinese', icon: '🥟', rx: /chinese|momo|chilli\s*(paneer|potato|chicken|soya|chaap|garlic)|manchurian|chowmein|noodle|fried rice|hakka|spring roll|schezwan/i, img: 'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=240&q=80' },
  { key: 'snacks', label: 'Snacks', icon: '🍟', rx: /fries|snack|burger|sandwich|vada pav|samosa|nugget|cutlet|pakora|roll|frankie|maggie/i, img: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=240&q=80' },
  { key: 'breakfast', label: 'Breakfast', icon: '🥪', rx: /breakfast|paratha|poha|sandwich|dosa|uttapam|vada pav|coffee|tea|omelette|egg/i, img: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=240&q=80' },
  { key: 'beverages', label: 'Beverages', icon: '🥤', rx: /drink|shake|coffee|tea|lassi|juice|mojito|soda|cold|cola|beverage/i, img: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=240&q=80' },
  { key: 'desserts', label: 'Desserts', icon: '🍨', rx: /dessert|sweet|gulab|jamun|cake|brownie|ice cream|kheer|rasmalai|halwa/i, img: 'https://images.unsplash.com/photo-1563805042-7684c019e1cb?auto=format&fit=crop&w=240&q=80' },
  { key: 'street_food', label: 'Street Food', icon: '🌮', rx: /chaat|pav bhaji|tikki|golgappa|papdi|roll|frankie|vada pav|momo/i, img: 'https://images.unsplash.com/photo-1606491956689-2ea866880c84?auto=format&fit=crop&w=240&q=80' },
  { key: 'combos', label: 'Combos', icon: '🎁', rx: /combo|meal|pack|duo|bumper|family|party|box/i, img: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=240&q=80' },
];
const QUICK_CAT_MAP = new Map(QUICK_CATEGORIES.map((c) => [c.key, c]));
const isComboDish = (p) => /combo|meal|pack|duo|bumper|family|party|thali/i.test(`${p.name} ${p.description || ''} ${p.keywords || ''} ${p.cat ? p.cat.name : ''}`);

function applyWorldTheme() {
  const isNV = BK.world === 'nonveg';
  document.body.classList.toggle('world-veg', !isNV);
  document.body.classList.toggle('world-nonveg', isNV);
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', isNV ? '#7A0E12' : '#064B2C');
  const vBtn = $('worldBtnVeg'); const nvBtn = $('worldBtnNonVeg');
  if (vBtn && nvBtn) {
    vBtn.setAttribute('aria-selected', String(!isNV));
    nvBtn.setAttribute('aria-selected', String(isNV));
    vBtn.textContent = isNV ? 'Veg' : '🌿 Veg';
    nvBtn.textContent = '🍗 Non-Veg';
    vBtn.className = `flex items-center justify-center gap-1 px-2 sm:px-3 py-1 rounded-full text-[10.5px] sm:text-xs font-extrabold transition ${!isNV ? 'bg-[#086B3A] text-white shadow-2xs' : 'text-gray-700 hover:bg-gray-100'}`;
    nvBtn.className = `flex items-center justify-center gap-1 px-2 sm:px-3 py-1 rounded-full text-[10.5px] sm:text-xs font-extrabold transition ${isNV ? 'bg-[#B91C22] text-white shadow-2xs' : 'text-gray-700 hover:bg-gray-100'}`;
  }
  const badge = $('worldHeaderBadge');
  if (badge) badge.textContent = isNV ? '🍗 NON-VEG' : '🌿 VEG WORLD';
  const dvBtn = $('dirWorldVeg'); const dnvBtn = $('dirWorldNonVeg');
  if (dvBtn && dnvBtn) {
    dvBtn.setAttribute('aria-pressed', String(!isNV));
    dnvBtn.setAttribute('aria-pressed', String(isNV));
    dvBtn.className = `flex-1 py-1.5 px-2.5 rounded-lg text-xs font-extrabold border transition ${!isNV ? 'bg-[#086B3A] text-white border-[#086B3A]' : 'bg-white text-gray-700 border-bhookzy-border'}`;
    dnvBtn.className = `flex-1 py-1.5 px-2.5 rounded-lg text-xs font-extrabold border transition ${isNV ? 'bg-[#B91C22] text-white border-[#B91C22]' : 'bg-white text-gray-700 border-bhookzy-border'}`;
  }
  const dw = $('dirDietaryWrap');
  if (dw) dw.classList.toggle('hidden', isNV);
}
BK.applyWorldTheme = applyWorldTheme;

BK.setFoodWorld = (mode, opts = {}) => {
  const next = mode === 'nonveg' ? 'nonveg' : 'veg';
  if (BK.world === next) return;
  if (BK.saveCart) BK.saveCart();
  BK.world = next;
  BK.store.set(BK.KEYS.world, next);
  if (!opts.keepRest) {
    S.restaurantId = null;
    S.restTab = 'dishes';
    S.category = 'All';
    if (window.history && history.replaceState) {
      try { const u = new URL(location.href); if (u.searchParams.has('r')) { u.searchParams.delete('r'); history.replaceState({}, '', u.pathname + u.search); } } catch (_) { /* ignore */ }
    }
  }
  S.limit = PAGE_SIZE;
  if (next === 'nonveg') S.dietary = 'all';
  applyWorldTheme();
  if (!BK.menu) return;
  if (BK.loadCart) BK.loadCart();
  if (window.pruneCart) pruneCart();
  renderAll();
  if (BK.renderCart) BK.renderCart();
  if (window.scheduleQuote) scheduleQuote();
  if (!opts.silent) showToast(next === 'nonveg' ? '🍗 Switched to Non-Veg Menu' : '🌿 Switched to Pure Veg Menu');
};

const CAT_ICONS = { Burger: '🍔', Momos: '🥟', Biryani: '🍛', Rolls: '🌯', Beverages: '🥤' };
const FAV_KEY = 'bkz_favs_v1';
let favSet = new Set(Array.isArray(BK.store.get(FAV_KEY, [])) ? BK.store.get(FAV_KEY, []).map(Number) : []);
function saveFavs() { BK.store.set(FAV_KEY, [...favSet]); }
const t = (k) => (BK.t ? BK.t(k) : k);

/* ================= Data Indexing ================= */
function indexMenu(m) {
  const I = BK.idx; Object.values(I).forEach((x) => x.clear());
  m.restaurants.forEach((r) => I.r.set(r.id, r));
  m.categories.forEach((c) => I.c.set(c.id, c));
  m.products.forEach((p) => {
    p.cat = I.c.get(p.category_id); p.rest = I.r.get(p.restaurant_id);
    p.hay = `${p.name} ${p.description || ''} ${p.keywords || ''} ${p.cat ? p.cat.name : ''} ${p.rest ? p.rest.name : ''}`.toLowerCase();
    p.hasOG = /onion|garlic|pya?z|lehsun|lasun/i.test(p.hay);
    p.minPrice = Math.min(...p.variants.map((v) => v.price));
    I.p.set(p.id, p); p.variants.forEach((v) => I.v.set(v.id, { p, v }));
  });
}
const defaultVariant = (p) => p.variants.find((v) => v.is_default) || p.variants[p.variants.length - 1];
const cardVariant = (p) => p.variants.find((v) => v.id === S.cardVariant[p.id]) || defaultVariant(p);
const defaultSpice = (p) => (p.spice_options.includes('Medium') ? 'Medium' : p.spice_options[0] || '');
const pct = (v) => (v.mrp > v.price ? Math.round(((v.mrp - v.price) / v.mrp) * 100) : 0);
const fmt12 = (hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); if (Number.isNaN(h)) return ''; return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
Object.assign(BK, { defaultVariant, defaultSpice, fmt12 });

function applyMenuData(m) {
  BK.menu = m; BK.version = m.version; indexMenu(m);
  const sc = (m.settings && m.settings.site_controls) || {};
  if (sc.enable_nonveg_world === false) {
    BK.world = 'veg';
    BK.store.set(BK.KEYS.world, 'veg');
  } else if (!localStorage.getItem(BK.KEYS.world) && sc.default_world && (sc.default_world === 'veg' || sc.default_world === 'nonveg')) {
    BK.world = sc.default_world;
  }
  if (!localStorage.getItem('bkz_lang_v1') && sc.default_language && (sc.default_language === 'en' || sc.default_language === 'hi') && BK.setLang && BK.lang !== sc.default_language) {
    BK.setLang(sc.default_language, { quiet: true });
  }
  const zone = BK.store.get(BK.KEYS.zone, null);
  const zones = m.zones || [];
  const z = zones.find((x) => x.id === (zone && zone.id)) || zones.find((x) => x.is_default) || zones[0];
  S.zoneId = z ? z.id : null; S.customArea = (zone && zone.customArea) || '';
}
function loadCachedMenu() {
  try {
    const raw = localStorage.getItem(MENU_CACHE_KEY);
    if (!raw) return false;
    const m = JSON.parse(raw);
    if (!m || !Array.isArray(m.products) || !Array.isArray(m.restaurants)) return false;
    applyMenuData(m);
    return true;
  } catch (_) { return false; }
}
async function loadMenu() {
  const m = await BK.api('/menu');
  applyMenuData(m);
  try { localStorage.setItem(MENU_CACHE_KEY, JSON.stringify(m)); } catch (_) { /* quota */ }
}
BK.loadCachedMenu = loadCachedMenu;
BK.refreshMenu = async (force) => {
  try {
    if (!force && BK.menu) { const v = await BK.api('/menu/version'); if (v.version === BK.version) return; }
    await loadMenu(); renderAll(); if (BK.afterMenuRefresh) BK.afterMenuRefresh();
  } catch (_) { /* keep cached */ }
};

const VENDOR_META = {
  restaurant: { label: 'Restaurant', icon: '🏪', cls: 'bg-[#ECF7F0] text-[#086B3A]' },
  local_restaurant: { label: 'Street Eatery / Dhaba', icon: '🍛', cls: 'bg-amber-100 text-amber-950' },
  street_stall: { label: 'Street Food Stall', icon: '🛒', cls: 'bg-amber-100 text-amber-950' },
  food_cart: { label: 'Food Cart', icon: '🚐', cls: 'bg-amber-100 text-amber-950' },
  food_outlet: { label: 'Street Food Outlet', icon: '🥘', cls: 'bg-amber-100 text-amber-950' },
};
const isLocalVendor = (r) => Boolean(r && r.vendor_type && r.vendor_type !== 'restaurant');
const vendorMeta = (r) => VENDOR_META[(r && r.vendor_type) || 'restaurant'] || VENDOR_META.restaurant;
const matchesFoodScope = (r, scope) => {
  if (!r) return false;
  if (scope === 'nonveg') return r.food_scope === 'non_veg' || r.food_scope === 'both';
  if (scope === 'veg') return r.food_scope !== 'non_veg';
  return true;
};
const areaTokens = () => {
  const list = [];
  const seen = new Set();
  const add = (label) => {
    const clean = String(label || '').replace(/,\s*ranchi$/i, '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(clean);
  };
  (BK.menu && Array.isArray(BK.menu.zones) ? BK.menu.zones : []).forEach((z) => {
    if (!z.is_custom_area) add(z.short_name || z.name);
  });
  (BK.menu && Array.isArray(BK.menu.restaurants) ? BK.menu.restaurants : []).forEach((r) => {
    if (r.area && !/&/.test(r.area)) add(r.area);
    (Array.isArray(r.service_areas) ? r.service_areas : []).forEach(add);
  });
  return list;
};
const matchesArea = (r, area) => {
  if (!area) return true;
  if (!r) return false;
  const target = area.toLowerCase().trim();
  const primary = String(r.area || '').toLowerCase();
  const multi = (Array.isArray(r.service_areas) ? r.service_areas : []).map((x) => String(x || '').toLowerCase());
  return primary.includes(target) || multi.some((a) => a.includes(target) || target.includes(a));
};
const activeMaxBudget = (band, customVal) => {
  if (band === 'under50') return 50;
  if (band === 'under100') return 100;
  if (band === 'under150') return 150;
  if (band === 'under200') return 200;
  const n = Number(customVal);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/* ================= Selectors & Filtering ================= */
function filtered() {
  const m = BK.menu; if (!m) return [];
  const wantNV = BK.world === 'nonveg';
  const toks = S.q.toLowerCase().split(/\s+/).filter(Boolean);
  const qCat = S.quickCat ? QUICK_CAT_MAP.get(S.quickCat) : null;
  const maxB = !S.restaurantId && S.view === 'explore' ? activeMaxBudget(S.priceBand, S.exploreCustomBudget) : null;
  const out = m.products.filter((p) => {
    if (!isDishInWorld(p)) return false;
    if (S.restaurantId && p.restaurant_id !== S.restaurantId) return false;
    if (S.restaurantId && S.restTab === 'deals' && !p.is_featured && !p.variants.some((v) => v.mrp > v.price)) return false;
    if (S.category !== 'All' && (!p.cat || p.cat.name !== S.category)) return false;
    if (!S.restaurantId && qCat && !qCat.rx.test(p.hay)) return false;
    if (!wantNV && S.dietary === 'no_og' && p.hasOG) return false;
    if (!wantNV && S.dietary === 'with_og' && !p.hasOG) return false;
    if (S.bestseller && !p.is_bestseller) return false;
    if (S.under99 && p.minPrice > 99) return false;
    if (!S.restaurantId && S.view === 'explore') {
      if (maxB !== null && p.minPrice > maxB) return false;
      if (S.exploreSource === 'restaurant' && isLocalVendor(p.rest)) return false;
      if (S.exploreSource === 'local' && !isLocalVendor(p.rest)) return false;
      if (S.exploreArea && !matchesArea(p.rest, S.exploreArea)) return false;
      if (S.exploreTab === 'popular' && !(p.order_count > 0 || p.is_bestseller)) return false;
      if (S.exploreTab === 'trending' && !(p.is_featured || p.is_bestseller || p.variants.some((v) => v.mrp > v.price))) return false;
      if (S.exploreTab === 'combos' && !isComboDish(p)) return false;
      if (S.exploreTab === 'saved' && !favSet.has(p.id)) return false;
    }
    if (S.halfFull && p.variants.length < 2) return false;
    if (S.offers && !p.variants.some((v) => v.mrp > v.price)) return false;
    if (S.saved && !favSet.has(p.id)) return false;
    return toks.every((tok) => p.hay.includes(tok));
  });
  if (S.sort === 'price_asc') return [...out].sort((a, b) => a.minPrice - b.minPrice);
  if (S.sort === 'price_desc') return [...out].sort((a, b) => b.minPrice - a.minPrice);
  if (S.sort === 'discount') return [...out].sort((a, b) => pct(defaultVariant(b)) - pct(defaultVariant(a)));
  if (S.sort === 'popular' || (!S.restaurantId && S.view === 'explore' && S.exploreTab === 'popular')) {
    return [...out].sort((a, b) => (b.order_count || 0) - (a.order_count || 0) || (b.is_bestseller - a.is_bestseller));
  }
  if (S.sort === 'recent' || (!S.restaurantId && S.view === 'explore' && S.exploreTab === 'recent')) {
    return [...out].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime() || b.id - a.id);
  }
  return out;
}
const cartQtyFor = (pid) => (BK.cart ? BK.cart.lines.filter((l) => l.pid === pid).reduce((n, l) => n + l.qty, 0) : 0);

/* ================= Navigation Views ================= */
function syncNavChrome() {
  const activeKey = S.restaurantId ? 'home' : (S.view || 'home');
  const isNV = BK.world === 'nonveg';
  const mobActiveCls = isNV ? 'text-[#B91C22]' : 'text-[#086B3A]';
  ['home', 'explore', 'offers'].forEach((k) => {
    const db = $(`dnav-${k}`);
    if (db) {
      const on = k === activeKey;
      db.className = on
        ? `px-3 py-1 rounded-full text-xs font-extrabold bg-white ${isNV ? 'text-[#7A0E12]' : 'text-[#064B2C]'} transition`
        : 'px-3 py-1 rounded-full text-xs font-bold text-white/90 hover:bg-white/15 transition';
    }
    const mb = $(`bnav-${k}`);
    if (mb) {
      const on = k === activeKey;
      mb.className = `flex flex-col items-center justify-center ${on ? `${mobActiveCls} font-extrabold` : 'text-[#6B7280] font-bold'} text-[10px]`;
      mb.setAttribute('aria-current', on ? 'page' : 'false');
    }
  });
}

function syncViewVisibility() {
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  const inKitchen = Boolean(r);
  const isHome = !inKitchen && S.view === 'home';
  const isExplore = !inKitchen && S.view === 'explore';
  const isOffers = !inKitchen && S.view === 'offers';
  const sc = (BK.menu && BK.menu.settings && BK.menu.settings.site_controls) || {};

  if ($('homePageView')) $('homePageView').classList.toggle('hidden', !isHome);
  if ($('explorePageView')) $('explorePageView').classList.toggle('hidden', !isExplore);
  if ($('offersPageView')) $('offersPageView').classList.toggle('hidden', !isOffers);
  if ($('restaurantBar')) $('restaurantBar').classList.toggle('hidden', !inKitchen);
  if ($('siteFooter')) $('siteFooter').classList.toggle('hidden', inKitchen);

  if (isHome) {
    if ($('heroBannerCard')) $('heroBannerCard').classList.toggle('hidden', sc.show_hero_banner === false);
    if ($('homeTrustSection')) $('homeTrustSection').classList.toggle('hidden', sc.show_trust_section === false);
    if ($('localFoodSection')) $('localFoodSection').classList.toggle('hidden', sc.show_local_food_section === false);
  }
  syncNavChrome();
}

BK.navigate = (view, opts = {}) => {
  const next = ['home', 'explore', 'offers'].includes(view) ? view : 'home';
  const hadRest = !!S.restaurantId;
  S.restaurantId = null;
  S.view = next;
  if (opts.qCat !== undefined) S.quickCat = opts.qCat;
  else if (next !== 'explore') S.quickCat = '';
  if (opts.tab) S.exploreTab = opts.tab;
  if (opts.sort) S.sort = opts.sort;
  if (opts.source !== undefined) S.exploreSource = opts.source;
  if (opts.area !== undefined) S.exploreArea = opts.area;
  if (opts.priceBand !== undefined) S.priceBand = opts.priceBand;
  if (opts.customBudget !== undefined) S.exploreCustomBudget = opts.customBudget;
  if (opts.offersTab) S.offersTab = opts.offersTab;
  if (next !== 'explore') {
    S.category = 'All';
    S.priceBand = 'all';
    S.exploreSource = 'all';
    S.exploreArea = '';
    S.exploreCustomBudget = '';
    S.saved = false;
  }
  S.limit = PAGE_SIZE;

  if (opts.pushUrl !== false && window.history && history.pushState) {
    try {
      const u = new URL(location.href);
      if (hadRest) u.searchParams.delete('r');
      if (next === 'home') u.searchParams.delete('page');
      else u.searchParams.set('page', next);
      history.pushState({ view: next, restaurantId: null }, '', u.pathname + u.search);
    } catch (_) { /* ignore */ }
  }
  rerender();
  if (opts.scroll !== false) {
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
    $('menuScrollPane')?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }
};

/* ================= Branding, Header & Footer ================= */
function renderBrand() {
  applyWorldTheme();
  if (!BK.menu) return;
  const s = BK.menu.settings;
  const br = s.branding || {};
  const sc = s.site_controls || {};
  const isNV = BK.world === 'nonveg';
  $('brandName').textContent = s.business.name || 'Bhookzy';
  $('brandTagline').textContent = s.business.tagline || '';
  if (br.logo_url) $('brandLogo').src = br.logo_url;
  const fav = br.favicon_url || br.logo_url;
  if (fav) document.querySelectorAll('link[rel*="icon"]').forEach((l) => { if (l.getAttribute('href') !== fav) l.setAttribute('href', fav); });
  if (br.seo_title) document.title = br.seo_title;
  if (br.search_placeholder) {
    ['desktopSearchInput', 'mobileSearchInput'].forEach((id) => { if ($(id)) $(id).placeholder = br.search_placeholder; });
  }
  const worldBadge = $('worldHeaderBadge');
  if (worldBadge) worldBadge.textContent = isNV ? (br.nonveg_world_badge || '🍗 NON-VEG') : (br.veg_world_badge || '🌿 VEG WORLD');

  const nvEnabled = sc.enable_nonveg_world !== false;
  if ($('foodWorldTabs')) $('foodWorldTabs').classList.toggle('hidden', !nvEnabled);
  if ($('worldBtnLocalFood')) $('worldBtnLocalFood').classList.toggle('hidden', sc.show_local_food_section === false);
  if ($('dirWorldRow')) $('dirWorldRow').classList.toggle('hidden', !nvEnabled);
  if ($('headerLocationWrap')) $('headerLocationWrap').classList.toggle('hidden', sc.show_location_selector === false);
  if ($('detectLocationBtn')) $('detectLocationBtn').classList.toggle('hidden', sc.show_detect_location === false);
  if ($('dirLangWrap')) $('dirLangWrap').classList.toggle('hidden', sc.show_language_switcher === false);
  const showPureVegFilter = sc.show_pure_veg_filter !== false && !isNV;
  if ($('dirDietaryWrap')) $('dirDietaryWrap').classList.toggle('hidden', !showPureVegFilter);
  if ($('dirPrefsCard')) $('dirPrefsCard').classList.toggle('hidden', !((sc.show_language_switcher !== false) || nvEnabled || showPureVegFilter));

  const showDelivJoin = sc.show_delivery_partner_join !== false;
  const showRestJoin = sc.show_restaurant_partner_join !== false;
  if ($('dirPartnerDeliveryLink')) $('dirPartnerDeliveryLink').classList.toggle('hidden', !showDelivJoin);
  if ($('dirPartnerRestLink')) $('dirPartnerRestLink').classList.toggle('hidden', !showRestJoin);
  if ($('dirJoinUsCard')) $('dirJoinUsCard').classList.toggle('hidden', !(showDelivJoin || showRestJoin));

  const pb = $('promoBanner');
  if (pb) {
    if (br.banner_enabled && br.banner_text) {
      pb.innerHTML = br.banner_link
        ? `<a href="${esc(br.banner_link)}" target="_blank" rel="noopener noreferrer" class="underline decoration-dotted">${esc(br.banner_text)} ➔</a>`
        : esc(br.banner_text);
      pb.classList.remove('hidden');
    } else {
      pb.textContent = '';
      pb.classList.add('hidden');
    }
  }

  $('footerBrandTitle').textContent = `About ${s.business.name || 'Bhookzy'}`;
  $('footerText').textContent = `${s.business.name || 'Bhookzy'}.com — ${s.footer.text || 'Verified local kitchens delivering freshly prepared veg & non-veg meals.'}`;
  const fc = $('footerContacts');
  if (fc) {
    const nums = Array.isArray(s.business.contact_numbers) && s.business.contact_numbers.length ? s.business.contact_numbers : (s.business.phone ? [s.business.phone] : []);
    const links = nums.map((n) => `<a href="tel:${esc(n)}" class="font-bold text-[#171A1C] hover:underline">📞 ${esc(n)}</a>`);
    if (s.whatsapp && s.whatsapp.support_number) {
      links.push(`<a href="https://wa.me/${esc(s.whatsapp.support_number)}" target="_blank" rel="noopener noreferrer" class="font-bold text-[#086B3A] hover:underline">💬 WhatsApp: +${esc(s.whatsapp.support_number)}</a>`);
    }
    if (s.business.maps_url) links.push(`<a href="${esc(s.business.maps_url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-[#D94A58] hover:underline">📍 View on Google Maps ↗</a>`);
    fc.innerHTML = links.join('');
  }
  document.querySelectorAll('.upi-num-lbl').forEach((el) => { el.textContent = (s.payment && s.payment.upi_number) || '9110062453'; });
  const em = $('footerEmail'); if (em) { em.textContent = s.business.email; em.href = 'mailto:' + s.business.email; }
  const soc = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['youtube', 'YouTube'], ['x', 'X']].filter(([k]) => s.social[k]);
  $('footerSocial').innerHTML = soc.length ? soc.map(([k, label]) => `<a href="${esc(s.social[k])}" target="_blank" rel="noopener noreferrer" class="font-bold text-[#171A1C] hover:text-[#086B3A]">${label}</a>`).join('') : '<span class="text-gray-400">Ranchi, Jharkhand</span>';
  const wa = s.whatsapp.support_number; const wl = $('supportWaLink'); if (wl) { wl.href = `https://wa.me/${wa}`; wl.textContent = `+${wa.slice(0, 2)} ${wa.slice(2)}`; }
  const se = $('supportEmailLink'); if (se) { se.href = 'mailto:' + s.business.email; se.textContent = s.business.email; }
}

/* ================= Section 2: Hero Carousel ================= */
let heroSlideIdx = 0;
let heroTimer = null;
function heroSlides() {
  const s = BK.menu ? BK.menu.settings : { branding: {}, service: {}, restaurants: [] };
  const br = s.branding || {};
  const isNV = BK.world === 'nonveg';
  const customVegImg = br.hero_image && !/1568901346375/.test(br.hero_image) ? BK.img(br.hero_image, 640) : null;
  if (isNV) {
    return [
      {
        tag: '🔥 FRESH NON-VEG',
        title: br.nonveg_hero_title || 'Delicious Non-Veg Food, Delivered Fresh.',
        desc: 'Authentic tandoori chicken, dum biryani & rich gravies prepared hygienically to order.',
        cta: 'Explore Non-Veg Menu ➔',
        act: () => BK.navigate('explore'),
        img: br.nonveg_hero_image ? BK.img(br.nonveg_hero_image, 640) : 'https://images.unsplash.com/photo-1588166524941-3bf61a9c41db?auto=format&fit=crop&w=640&q=80',
      },
      {
        tag: '⚡ QUICK DELIVERY',
        title: 'Your Favourite Food, Just One Tap Away.',
        desc: 'Hot curries, grilled kebabs & combo meals packed fresh from verified kitchens.',
        cta: 'Today’s Specials ➔',
        act: () => { const el = $('homeSpecialsSection'); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
        img: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=640&q=80',
      },
      {
        tag: '🍛 HYGIENIC KITCHENS',
        title: 'Freshly Prepared. Delivered with Care.',
        desc: 'Free delivery above ₹149 in your area with live delivery tracking.',
        cta: 'View Kitchens ➔',
        act: () => { const el = $('restaurantsSection'); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
        img: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=640&q=80',
      },
    ];
  }
  return [
    {
      tag: '🌿 100% PURE VEG',
      title: br.hero_title && !/100%\s*Pure\s*Veg\s*Food/i.test(br.hero_title) ? br.hero_title : 'Delicious Food, Delivered Fresh.',
      desc: 'Hot tandoori chaap, steam momos & North Indian specials cooked fresh to order.',
      cta: 'Explore Menu ➔',
      act: () => BK.navigate('explore'),
      img: customVegImg || 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=640&q=80',
    },
    {
      tag: '✨ CHEF SPECIALS',
      title: 'Your Favourite Food, Just One Tap Away.',
      desc: 'From crispy street snacks to wholesome thalis — ready when hunger strikes.',
      cta: 'Order Specials ➔',
      act: () => { const el = $('homeSpecialsSection'); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
      img: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=640&q=80',
    },
    {
      tag: '🛵 FREE DELIVERY ₹149+',
      title: 'Freshly Prepared. Delivered with Care.',
      desc: 'Pure hygienic kitchens, transparent pricing, and direct UPI or COD checkout.',
      cta: 'View Kitchens ➔',
      act: () => { const el = $('restaurantsSection'); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
      img: 'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=640&q=80',
    },
  ];
}

function renderHeroCarousel() {
  const track = $('heroCarouselTrack');
  const dots = $('heroCarouselDots');
  if (!track || !dots || !BK.menu) return;
  const s = BK.menu.settings;
  const anyOpen = BK.menu.restaurants.some((r) => r.orderable) && !s.service.temporarily_closed && s.service.accepting_orders;
  const slides = heroSlides();
  if (heroSlideIdx >= slides.length) heroSlideIdx = 0;

  track.innerHTML = slides.map((sl, i) => `
    <div class="w-full basis-full shrink-0 snap-center p-4 sm:p-6 grid grid-cols-12 gap-3 sm:gap-5 items-center">
      <div class="col-span-7 sm:col-span-7 space-y-2">
        <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/25 text-[10px] font-extrabold text-[#FFD84D]">
          <span class="w-1.5 h-1.5 rounded-full ${anyOpen ? 'bg-[#FFD84D] live-pulse' : 'bg-rose-400'}"></span>
          <span>${anyOpen ? sl.tag : 'CURRENTLY CLOSED'}</span>
        </span>
        <h2 class="font-display text-base sm:text-2xl font-extrabold leading-tight tracking-tight text-white">${esc(sl.title)}</h2>
        <p class="text-[11px] sm:text-xs text-white/85 leading-relaxed line-clamp-2">${esc(sl.desc)}</p>
        <div class="pt-0.5">
          <button type="button" data-act="herocta" data-i="${i}" class="px-3.5 py-2 rounded-xl bg-[#FFD84D] hover:brightness-105 text-[#171A1C] font-extrabold text-[11px] sm:text-xs shadow-sm transition active:scale-95">${esc(sl.cta)}</button>
        </div>
      </div>
      <div class="col-span-5 sm:col-span-5 flex justify-end">
        <div class="w-28 h-28 sm:w-48 sm:h-40 rounded-2xl overflow-hidden border-2 border-white/25 shadow-lg bg-black/20">
          <img src="${esc(sl.img)}" alt="${esc(sl.title)}" width="320" height="240" loading="${i === 0 ? 'eager' : 'lazy'}" class="w-full h-full object-cover">
        </div>
      </div>
    </div>`).join('');

  dots.innerHTML = slides.map((_, i) => `<button type="button" data-act="herodot" data-i="${i}" aria-label="Slide ${i + 1}" class="h-1.5 rounded-full transition-all ${i === heroSlideIdx ? 'w-5 bg-[#FFD84D]' : 'w-1.5 bg-white/40'}"></button>`).join('');

  clearInterval(heroTimer);
  heroTimer = setInterval(() => {
    if (document.hidden || S.view !== 'home' || S.restaurantId) return;
    BK.stepHeroSlide(1);
  }, 4800);
}

function goHeroSlide(idx) {
  const track = $('heroCarouselTrack');
  const slides = heroSlides();
  if (!track || !slides.length) return;
  heroSlideIdx = ((idx % slides.length) + slides.length) % slides.length;
  track.scrollTo({ left: heroSlideIdx * track.clientWidth, behavior: 'smooth' });
  const dots = $('heroCarouselDots');
  if (dots) {
    [...dots.children].forEach((d, i) => {
      d.className = `h-1.5 rounded-full transition-all ${i === heroSlideIdx ? 'w-5 bg-[#FFD84D]' : 'w-1.5 bg-white/40'}`;
    });
  }
}
BK.stepHeroSlide = (delta) => goHeroSlide(heroSlideIdx + delta);
BK.actions.herodot = (el) => goHeroSlide(Number(el.dataset.i));
BK.actions.herocta = (el) => { const sl = heroSlides()[Number(el.dataset.i)]; if (sl && sl.act) sl.act(); };

/* ================= Delivery Areas ================= */
const curZone = () => (BK.menu && BK.menu.zones.find((z) => z.id === S.zoneId)) || (BK.menu && BK.menu.zones[0]) || null;
BK.curZone = curZone;
function areaLabel() { const z = curZone(); if (!z) return 'Ranchi'; return z.is_custom_area && S.customArea ? `${S.customArea}, Ranchi` : z.short_name; }
function renderZones() {
  const zones = BK.menu.zones; const z = curZone();
  $('selectedAreaText').textContent = areaLabel();
  $('locationOptionsList').innerHTML = zones.map((x) => `<button type="button" role="option" aria-selected="${x.id === S.zoneId}" data-act="zone" data-id="${x.id}" class="w-full text-left px-3.5 py-1.5 text-xs font-bold hover:bg-[#F7FAF7] flex items-center justify-between gap-2 ${x.id === S.zoneId ? 'text-[#086B3A]' : 'text-[#171A1C]'}"><span>📍 ${esc(x.name)}</span>${x.id === S.zoneId ? '<span aria-hidden="true">✓</span>' : ''}</button>`).join('');
  const hasCustom = zones.some((x) => x.is_custom_area);
  const row = $('customZoneInput').closest('.pt-2'); if (row) row.classList.toggle('hidden', !hasCustom);
  const thr = z ? z.free_delivery_threshold : 149; const chg = z ? z.delivery_charge : 20;
  $('zoneInfoLine').textContent = `FREE delivery on orders ${inr(thr)}+ • ${inr(chg)} below ${inr(thr)}`;
  const opts = zones.map((x) => `<option value="${x.id}">📍 ${esc(x.name)}</option>`).join('');
  ['deskCustArea', 'mobCustArea'].forEach((id) => { const el = $(id); if (el) { el.innerHTML = opts; el.value = String(S.zoneId); } });
  ['deskCustAreaText', 'mobCustAreaText'].forEach((id) => { const el = $(id); if (el) { el.classList.toggle('hidden', !(z && z.is_custom_area)); if (document.activeElement !== el) el.value = S.customArea || ''; } });
  if ($('deskEmptyHint')) $('deskEmptyHint').innerHTML = `Orders <strong class="text-[#086B3A]">${inr(thr)}+ get FREE Delivery</strong> in your area!`;
  const areaOpts = `<option value="">📍 All Ranchi Areas</option>${areaTokens().map((a) => `<option value="${esc(a)}">📍 ${esc(a)}</option>`).join('')}`;
  [['restAreaFilterSelect', S.restSectionArea], ['localAreaSelect', S.localArea], ['exploreAreaSelect', S.exploreArea]].forEach(([id, cur]) => {
    const sel = $(id);
    if (sel) { sel.innerHTML = areaOpts; sel.value = cur || ''; }
  });
}
function selectZone(id, { silent } = {}) {
  S.zoneId = Number(id); BK.store.set(BK.KEYS.zone, { id: S.zoneId, customArea: S.customArea });
  renderZones();
  renderHomeOffers();
  if (!silent) { $('locationDropdown').classList.add('hidden'); $('locationBtn').setAttribute('aria-expanded', 'false'); }
  if (BK.onZoneChange) BK.onZoneChange();
}
BK.actions.zone = (el) => selectZone(el.dataset.id);
function toggleLocationDropdown() { const d = $('locationDropdown'); d.classList.toggle('hidden'); $('locationBtn').setAttribute('aria-expanded', String(!d.classList.contains('hidden'))); }
function saveCustomRanchiZone() {
  const t0 = $('customZoneInput').value.trim().slice(0, 80);
  if (t0.length < 3) return showToast('Please type your area name');
  const z = BK.menu.zones.find((x) => x.is_custom_area); if (!z) return showToast('Custom areas are not available right now');
  S.customArea = t0; selectZone(z.id); showToast('Area saved: ' + t0);
}
function detectCurrentLocation() {
  if (!navigator.geolocation) return showToast('Location is not available on this device. Please pick your area.');
  showToast('Detecting your location…');
  navigator.geolocation.getCurrentPosition((pos) => {
    BK.customerCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const R = 6371; const toRad = (x) => (x * Math.PI) / 180; const dLat = toRad(pos.coords.latitude - 23.37); const dLon = toRad(pos.coords.longitude - 85.325);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(23.37)) * Math.cos(toRad(pos.coords.latitude)) * Math.sin(dLon / 2) ** 2;
    const km = 2 * R * Math.asin(Math.sqrt(a));
    if (km > 12) showToast('Outside Ranchi delivery zone. Select a nearby Ranchi area.', 4500);
    else showToast('Please confirm your delivery area from the list.');
    $('locationDropdown').classList.remove('hidden'); $('locationBtn').setAttribute('aria-expanded', 'true');
  }, () => showToast('Could not detect location. Please pick your area.'), { timeout: 8000, maximumAge: 300000 });
}

/* ================= Section 3: Quick Categories ================= */
function renderQuickCategories() {
  const rails = [$('quickCategoriesRail'), $('exploreCategoriesRail')].filter(Boolean);
  if (!rails.length || !BK.menu) return;
  const worldProds = BK.menu.products.filter((p) => isDishInWorld(p));
  const wantNV = BK.world === 'nonveg';
  rails.forEach((box, idx) => {
    const isExplore = idx === 1;
    const pills = QUICK_CATEGORIES.map((c) => {
      const cnt = worldProds.filter((p) => c.rx.test(p.hay)).length;
      const active = S.quickCat === c.key && S.view === 'explore';
      if (isExplore) {
        return `<button type="button" data-act="quickcat" data-key="${c.key}" class="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold border transition ${active ? (wantNV ? 'bg-[#B91C22] text-white border-[#B91C22]' : 'bg-[#086B3A] text-white border-[#086B3A]') : 'bg-[#F7FAF7] text-[#171A1C] border-bhookzy-border hover:border-[#086B3A]'}"><span>${c.icon}</span><span>${esc(c.label)}</span><span class="text-[10px] opacity-75">(${cnt})</span></button>`;
      }
      return `<button type="button" data-act="quickcat" data-key="${c.key}" class="shrink-0 w-[78px] sm:w-auto flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-white border border-bhookzy-border hover:shadow-lux-card transition active:scale-95">
        <span class="w-12 h-12 rounded-2xl overflow-hidden bg-[#F7FAF7] border border-bhookzy-border relative">
          <img src="${esc(c.img)}" alt="${esc(c.label)}" width="80" height="80" loading="lazy" class="w-full h-full object-cover">
        </span>
        <span class="text-[11px] font-extrabold text-[#171A1C] leading-tight text-center truncate w-full">${esc(c.label)}</span>
      </button>`;
    }).join('');
    box.innerHTML = isExplore
      ? `<button type="button" data-act="quickcat" data-key="" class="shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold border transition ${!S.quickCat ? (wantNV ? 'bg-[#B91C22] text-white border-[#B91C22]' : 'bg-[#086B3A] text-white border-[#086B3A]') : 'bg-[#F7FAF7] text-[#171A1C] border-bhookzy-border'}">All Categories</button>${pills}`
      : pills;
  });
}
BK.actions.quickcat = (el) => {
  const key = el.dataset.key || '';
  if (S.view === 'explore') {
    S.quickCat = S.quickCat === key ? '' : key;
    S.limit = PAGE_SIZE;
    rerender();
  } else {
    BK.navigate('explore', { qCat: key, tab: 'all' });
  }
};

/* ================= Shared Food Icons & Dish Card ================= */
const vegDot = '<span class="w-4 h-4 rounded-[4px] border-2 border-[#086B3A] flex items-center justify-center shrink-0" aria-label="Pure veg"><span class="w-1.5 h-1.5 rounded-full bg-[#086B3A]"></span></span>';
const nonVegDot = '<span class="w-4 h-4 rounded-[4px] border-2 border-[#D94A58] flex items-center justify-center shrink-0" aria-label="Non-veg"><span class="w-0 h-0 border-l-[4px] border-r-[4px] border-b-[7px] border-l-transparent border-r-transparent border-b-[#D94A58]"></span></span>';
function dishFoodBadge(p) {
  const isNV = isNonVegFood(p);
  if (isNV) return nonVegDot;
  if (BK.world === 'nonveg') return '<span class="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-400 text-amber-950 text-[8.5px] font-extrabold shrink-0">VEG</span>';
  return vegDot;
}

function dishCard(p, opts = {}) {
  const v = cardVariant(p); const d = pct(v); const qty = cartQtyFor(p.id); const out = !p.available;
  const isFav = favSet.has(p.id); const wantNV = BK.world === 'nonveg'; const useCrimson = wantNV || isNonVegFood(p);
  const btnBg = useCrimson ? 'bg-[#B91C22] hover:bg-[#991B1B]' : 'bg-[#086B3A] hover:bg-[#064B2C]';
  const badgeText = opts.badge || (p.is_featured ? "Chef's Special" : p.is_bestseller ? 'Bestseller' : '');
  const ratingBtn = (p.review_count > 0 && p.rating_avg)
    ? `<button type="button" data-act="dishrev" data-id="${p.id}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[#171A1C] text-[10px] font-extrabold">★ ${Number(p.rating_avg).toFixed(1)} (${p.review_count})</button>`
    : `<button type="button" data-act="dishrev" data-id="${p.id}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#F7FAF7] hover:bg-amber-50 border border-bhookzy-border text-[#6B7280] hover:text-[#171A1C] text-[10px] font-bold">⭐ Reviews</button>`;
  const portion = !opts.compact && p.variants.length > 1
    ? `<div class="flex items-center gap-1.5 mt-1.5" role="radiogroup" aria-label="Portion">${p.variants.map((x) => `<button type="button" role="radio" aria-checked="${x.id === v.id}" data-act="cardvar" data-id="${p.id}" data-vid="${x.id}" class="px-2 py-0.5 rounded-md text-[10px] font-extrabold border transition ${x.id === v.id ? 'bg-[#171A1C] text-[#FFD84D] border-[#171A1C]' : 'bg-[#F7FAF7] text-gray-600 border-bhookzy-border'}">${esc(x.label.replace(/^(Half|Full)\s+/, '$1 '))}</button>`).join('')}</div>` : '';
  const addCtrl = out
    ? `<span class="px-2.5 py-1 rounded-xl bg-gray-100 text-gray-500 font-extrabold text-[10px]">${t('sold_out')}</span>`
    : (qty === 0
      ? `<button type="button" data-act="quickadd" data-id="${p.id}" aria-label="Add ${esc(p.name)}" class="px-3 py-1.5 rounded-xl ${btnBg} text-white font-extrabold text-[11px] shadow-2xs transition active:scale-95 whitespace-nowrap">${t('add_btn')}</button>`
      : `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl ${btnBg} text-white font-extrabold text-[11px] shadow-2xs"><button type="button" data-act="dec" data-id="${p.id}" class="px-1">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${p.id}" class="px-1">+</button></div>`);

  const cardWidth = opts.rail ? 'w-[225px] shrink-0 snap-start sm:w-auto flex-col' : 'flex-row sm:flex-col';
  const imgBox = opts.rail ? 'w-full h-32' : 'w-28 sm:w-full min-h-[116px] sm:min-h-0 sm:h-36 shrink-0';

  return `<article data-card="${p.id}" class="dish-card group bg-white rounded-2xl border border-bhookzy-border shadow-lux-card hover:shadow-lux-hover overflow-hidden flex ${cardWidth} justify-between transition ${out ? 'opacity-60' : ''}">
    <button type="button" ${out ? 'disabled' : ''} data-act="custom" data-id="${p.id}" tabindex="-1" aria-hidden="true" class="relative ${imgBox} overflow-hidden bg-[#F7FAF7] block">
      <img src="${esc(BK.img(p.image_url, 400))}" alt="" width="400" height="300" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300">
      ${badgeText ? `<span class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#FFD84D] text-[#171A1C] text-[9.5px] font-extrabold shadow-2xs">${esc(badgeText)}</span>` : ''}
      ${d > 0 ? `<span class="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#D94A58] text-white text-[9.5px] font-extrabold shadow-2xs">${d}% OFF</span>` : ''}
    </button>
    <div class="flex-1 p-3 flex flex-col justify-between min-w-0">
      <div class="space-y-1">
        <div class="flex items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5 min-w-0">${dishFoodBadge(p)}<span class="text-[10px] font-bold text-[#6B7280] truncate">${esc(p.rest ? p.rest.name : (p.cat ? p.cat.name : ''))}</span></div>
          ${ratingBtn}
        </div>
        <h3 class="font-display text-[13.5px] font-extrabold text-[#171A1C] leading-snug line-clamp-2"><button type="button" ${out ? 'disabled' : ''} data-act="custom" data-id="${p.id}" class="text-left group-hover:text-[#086B3A] transition-colors">${esc(p.name)}</button></h3>
        <p class="text-[11px] text-[#6B7280] line-clamp-1 leading-snug">${esc(p.description || '')}</p>
        ${portion}
      </div>
      <div class="pt-2.5 mt-2 border-t border-bhookzy-border flex items-center justify-between gap-1.5">
        <div class="flex items-baseline gap-1.5">
          <span class="font-display text-sm sm:text-[15px] font-extrabold text-[#171A1C]">${inr(v.price)}</span>
          ${d > 0 ? `<span class="text-[10.5px] text-gray-400 line-through font-semibold">${inr(v.mrp)}</span>` : ''}
        </div>
        <div class="flex items-center gap-1">
          ${!opts.compact ? `<button type="button" data-act="fav" data-id="${p.id}" title="${isFav ? 'Remove from Saved' : 'Save dish'}" aria-pressed="${isFav}" class="w-7 h-7 rounded-lg ${isFav ? 'bg-rose-50 text-[#D94A58] border-rose-200' : 'bg-[#F7FAF7] text-gray-400 border-bhookzy-border'} border flex items-center justify-center text-xs"><span aria-hidden="true">${isFav ? '❤️' : '🤍'}</span></button>` : ''}
          ${addCtrl}
        </div>
      </div>
    </div>
  </article>`;
}

/* ================= Section 4, 5, 6, 8: Homepage Sections ================= */
function renderHomeSpecials() {
  const box = $('homeSpecialsList');
  const sec = $('homeSpecialsSection');
  if (!box || !sec || !BK.menu) return;
  const worldProds = BK.menu.products.filter((p) => isDishInWorld(p) && p.available);
  let picks = worldProds.filter((p) => p.is_featured || p.variants.some((v) => v.mrp > v.price));
  if (picks.length < 4) {
    const ids = new Set(picks.map((x) => x.id));
    picks = [...picks, ...worldProds.filter((x) => !ids.has(x.id))].slice(0, 8);
  } else {
    picks = picks.slice(0, 8);
  }
  box.innerHTML = picks.length
    ? picks.map((p) => dishCard(p, { rail: true, badge: p.is_featured ? "Chef's Special" : '' })).join('')
    : '<div class="sm:col-span-4 bg-white rounded-2xl border border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No special dishes available right now.</div>';
}

const couponLabel = (c) => (c.discount_type === 'flat' ? `${inr(c.discount_value)} OFF` : `${c.discount_value}% OFF`);
function offerCardHtml(c, compact = false) {
  const expiry = c.expires_at ? `Valid till ${new Date(c.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'Valid now';
  const minTxt = c.min_order > 1 ? `Min order ${inr(c.min_order)}` : 'No min order';
  const maxTxt = c.max_discount ? `Max off ${inr(c.max_discount)}` : '';
  return `<div class="bg-white rounded-2xl border border-bhookzy-border p-3.5 shadow-2xs flex flex-col justify-between gap-2.5">
    <div class="space-y-1">
      <div class="flex items-center justify-between gap-2">
        <span class="px-2.5 py-0.5 rounded-lg bg-[#FFD84D] text-[#171A1C] font-display text-xs font-extrabold tracking-wide">${esc(c.code)}</span>
        <span class="text-xs font-extrabold text-[#086B3A]">${couponLabel(c)}</span>
      </div>
      <p class="text-xs font-semibold text-[#171A1C] leading-snug">${esc(c.description || 'Instant savings on your food order')}</p>
      <div class="text-[10.5px] text-[#6B7280]">${[minTxt, maxTxt, expiry].filter(Boolean).join(' • ')}</div>
    </div>
    <div class="flex gap-1.5 pt-1 border-t border-bhookzy-border">
      <button type="button" data-act="copycoupon" data-code="${esc(c.code)}" class="px-3 py-1.5 rounded-xl bg-[#F7FAF7] border border-bhookzy-border text-[11px] font-extrabold text-[#171A1C]">Copy</button>
      <button type="button" data-act="coupon" data-code="${esc(c.code)}" ${compact ? '' : 'data-close="1"'} class="flex-1 py-1.5 rounded-xl ff-btn-primary text-[11px] font-extrabold">Apply Coupon</button>
    </div>
  </div>`;
}

function renderHomeOffers() {
  const box = $('homeOffersGrid');
  if (!box || !BK.menu) return;
  const cs = BK.menu.coupons || [];
  const z = curZone(); const thr = z ? z.free_delivery_threshold : 149; const chg = z ? z.delivery_charge : 20;
  const freeCard = `<div class="bg-white rounded-2xl border border-bhookzy-border p-3.5 shadow-2xs flex flex-col justify-between gap-2">
    <div class="space-y-1">
      <div class="flex items-center justify-between gap-2">
        <span class="px-2.5 py-0.5 rounded-lg bg-[#ECF7F0] text-[#086B3A] font-display text-xs font-extrabold">🛵 FREE DELIVERY</span>
        <span class="text-xs font-extrabold text-[#086B3A]">Orders ${inr(thr)}+</span>
      </div>
      <p class="text-xs font-semibold text-[#171A1C]">Enjoy ₹0 delivery fee (save ${inr(chg)}) automatically on eligible bags in ${esc(areaLabel())}.</p>
      <span class="block text-[10.5px] text-[#6B7280]">Applied automatically at checkout</span>
    </div>
    <button type="button" onclick="BK.navigate('explore')" class="w-full py-1.5 rounded-xl bg-[#171A1C] text-[#FFD84D] text-[11px] font-extrabold">Browse Dishes ➔</button>
  </div>`;
  box.innerHTML = cs.slice(0, 2).map((c) => offerCardHtml(c, true)).join('') + freeCard;
}

function renderHomeBestsellers() {
  const box = $('homeBestsellersList');
  if (!box || !BK.menu) return;
  const worldProds = BK.menu.products.filter((p) => isDishInWorld(p) && p.available);
  const sorted = [...worldProds]
    .filter((p) => p.is_bestseller || p.order_count > 0)
    .sort((a, b) => (b.order_count || 0) - (a.order_count || 0) || (b.is_bestseller - a.is_bestseller));
  const picks = (sorted.length ? sorted : worldProds).slice(0, 8);
  box.innerHTML = picks.length
    ? picks.map((p) => dishCard(p, { rail: true, compact: true, badge: p.order_count > 0 ? `${p.order_count}+ Ordered` : 'Bestseller' })).join('')
    : '<div class="sm:col-span-4 bg-white rounded-2xl border border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No bestselling dishes yet in this category.</div>';
}

function renderHomeCombos() {
  const box = $('homeCombosGrid');
  if (!box || !BK.menu) return;
  const wantNV = BK.world === 'nonveg';
  const combos = BK.menu.products.filter((p) => isDishInWorld(p) && p.available && isComboDish(p)).slice(0, 4);
  if (!combos.length) {
    box.innerHTML = `<div class="sm:col-span-2 bg-white rounded-2xl border border-bhookzy-border p-5 text-center space-y-2">
      <div class="text-2xl">🍱</div>
      <div class="font-display text-sm font-extrabold text-[#171A1C]">No Combo &amp; Family Meals in ${wantNV ? 'Non-Veg' : 'Veg'} Right Now</div>
      <p class="text-xs text-[#6B7280]">Explore individual specials or switch kitchens to build your meal.</p>
    </div>`;
    return;
  }
  const tags = ['Family Combo', 'Budget Meal', 'Dinner Special', 'Party Pack'];
  box.innerHTML = combos.map((p, i) => {
    const v = defaultVariant(p); const d = pct(v); const qty = cartQtyFor(p.id);
    const btnCls = wantNV ? 'bg-[#B91C22] hover:bg-[#991B1B]' : 'bg-[#086B3A] hover:bg-[#064B2C]';
    return `<article data-card="${p.id}" class="w-[295px] shrink-0 snap-start sm:w-auto rounded-3xl border border-bhookzy-border bg-white shadow-lux-card p-3 flex items-center gap-3">
      <button type="button" data-act="custom" data-id="${p.id}" class="w-24 h-24 rounded-2xl overflow-hidden bg-[#F7FAF7] shrink-0 block">
        <img src="${esc(BK.img(p.image_url, 320))}" alt="${esc(p.name)}" width="96" height="96" loading="lazy" class="w-full h-full object-cover">
      </button>
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="px-2 py-0.5 rounded-full bg-[#FFD84D] text-[#171A1C] text-[9.5px] font-extrabold">${tags[i % tags.length]}</span>
          ${d > 0 ? `<span class="text-[10px] font-extrabold text-[#D94A58]">${d}% OFF</span>` : ''}
        </div>
        <h3 class="font-display text-sm font-extrabold text-[#171A1C] line-clamp-1">${esc(p.name)}</h3>
        <p class="text-[11px] text-[#6B7280] line-clamp-1">${esc(p.description || (p.rest ? p.rest.name : ''))}</p>
        <div class="flex items-center justify-between gap-2 pt-1">
          <div class="flex items-baseline gap-1.5">
            <span class="font-display text-base font-extrabold text-[#171A1C]">${inr(v.price)}</span>
            ${v.mrp > v.price ? `<span class="text-[11px] text-gray-400 line-through">${inr(v.mrp)}</span>` : ''}
          </div>
          ${qty === 0
            ? `<button type="button" data-act="quickadd" data-id="${p.id}" class="px-3 py-1.5 rounded-xl ${btnCls} text-white text-[11px] font-extrabold">${t('add_btn')}</button>`
            : `<span class="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl ${btnCls} text-white text-[11px] font-extrabold"><button type="button" data-act="dec" data-id="${p.id}">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${p.id}">+</button></span>`}
        </div>
      </div>
    </article>`;
  }).join('');
}

function renderWhyChoose() {
  const box = $('whyChooseCardsGrid');
  if (!box || !BK.menu) return;
  const sc = (BK.menu.settings && BK.menu.settings.site_controls) || {};
  if ($('whyChooseTitle')) $('whyChooseTitle').textContent = sc.why_choose_title || 'Why Choose Bhookzy?';
  const items = [
    ['🏪', 'Verified Kitchens', 'Every kitchen partner is reviewed for FSSAI & service standards.'],
    ['🍳', 'Freshly Prepared Food', 'Dishes are cooked fresh to order right after confirmation.'],
    ['🛡️', 'Hygienic Kitchens', 'Clean packaging and safe food-handling practices.'],
    ['🥗', 'Quality Ingredients', 'Carefully sourced spices, dairy, oil, and fresh produce.'],
    ['🌿', 'Veg & Non-Veg Worlds', 'Separate pure-veg and non-veg browsing & carts.'],
    ['⚡', 'Easy Ordering', 'Clean menu, clear prices & transparent billing.'],
    ['💳', 'Multiple Payments', 'Pay smoothly with UPI QR, apps, or Cash on Delivery.'],
  ];
  box.innerHTML = items.map(([ico, ttl, sub]) => `
    <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5 shadow-2xs flex items-start gap-3">
      <span class="w-9 h-9 rounded-xl bg-[#ECF7F0] text-[#086B3A] flex items-center justify-center text-lg shrink-0">${ico}</span>
      <div class="min-w-0">
        <h3 class="font-display text-xs font-extrabold text-[#171A1C]">${esc(ttl)}</h3>
        <p class="text-[11px] text-[#6B7280] leading-snug mt-0.5">${esc(sub)}</p>
      </div>
    </div>`).join('');
}

/* ================= Section 7 & 7B: Restaurants & Local Food Vendors ================= */
function kitchenCardHtml(r, opts = {}) {
  const scopeFilter = opts.foodScope || (BK.world === 'nonveg' ? 'nonveg' : 'veg');
  const nvCard = scopeFilter === 'nonveg' || r.food_scope === 'non_veg';
  const open = r.orderable;
  const vm = vendorMeta(r);
  const worldProds = BK.menu.products.filter((p) => p.restaurant_id === r.id && (
    scopeFilter === 'all' ? true : isDishInWorld(p, scopeFilter)
  ));
  const maxB = opts.maxBudget != null ? Number(opts.maxBudget) : null;
  const budgetProds = maxB ? worldProds.filter((p) => p.minPrice <= maxB) : worldProds;
  const minDishPrice = worldProds.length ? Math.min(...worldProds.map((p) => p.minPrice)) : null;
  const worldCats = BK.menu.categories.filter((c) => c.restaurant_id === r.id && worldProds.some((p) => p.category_id === c.id)).map((c) => c.name);
  const heroDish = (budgetProds[0] && budgetProds[0].image_url ? budgetProds[0] : null) || worldProds.find((p) => p.is_featured && p.image_url) || worldProds[0];
  const coverImg = r.cover_url || (heroDish && heroDish.image_url) || r.logo_url;
  const z = curZone(); const thr = z ? z.free_delivery_threshold : 149;
  const etaTxt = r.est_delivery_min ? `${r.est_delivery_min}–${r.est_delivery_max || r.est_delivery_min + 5} mins` : '20–30 mins';
  const delivTxt = r.delivery_charge === 0 ? 'Free delivery' : `Free delivery ₹${r.free_delivery_above || thr}+`;
  const btnCls = nvCard ? 'bg-[#B91C22] hover:bg-[#991B1B]' : 'bg-[#086B3A] hover:bg-[#064B2C]';
  const areasLine = [r.area, ...(Array.isArray(r.service_areas) ? r.service_areas : [])].filter(Boolean);
  const areaPill = areasLine.length ? [...new Set(areasLine)].slice(0, 2).join(', ') : '';
  const scopeBadge = r.food_scope === 'non_veg' ? '🍗 Non-Veg' : r.food_scope === 'both' ? '🌿🍗 Veg & Non-Veg' : '🌿 Pure Veg';
  return `<article class="bg-white rounded-3xl border border-bhookzy-border overflow-hidden shadow-lux-card hover:shadow-lux-hover transition flex flex-col justify-between">
    <button type="button" data-act="rest" data-id="${r.id}" class="relative block w-full h-40 overflow-hidden bg-[#F7FAF7] text-left group">
      <img src="${esc(BK.img(coverImg, 700))}" alt="${esc(r.name)}" width="700" height="320" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
      <span class="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/25"></span>
      ${areaPill ? `<span class="absolute top-2.5 left-2.5 max-w-[62%] truncate px-2.5 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-extrabold">📍 ${esc(areaPill)}</span>` : ''}
      <span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full ${open ? btnCls : 'bg-gray-600'} text-white text-[10px] font-extrabold">${open ? t('open_badge') : t('closed_badge')}</span>
      <span class="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white text-[11px] font-extrabold">
        <span>🕒 ${esc(etaTxt)}${minDishPrice !== null ? ` • From ${inr(minDishPrice)}` : ''}</span>
        <span class="px-2 py-0.5 rounded-full bg-white/90 text-[#171A1C] text-[10px]">${maxB ? `${budgetProds.length} ≤ ${inr(maxB)}` : `${worldProds.length} dishes`}</span>
      </span>
    </button>
    <div class="p-3.5 space-y-2.5">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap mb-1">
            <span class="px-2 py-0.5 rounded-full ${vm.cls} text-[9.5px] font-extrabold">${vm.icon} ${esc(vm.label)}</span>
            <span class="px-2 py-0.5 rounded-full bg-[#F7FAF7] border border-bhookzy-border text-[9.5px] font-bold text-[#6B7280]">${scopeBadge}</span>
          </div>
          <h3 class="font-display text-base font-extrabold text-[#171A1C] truncate">${esc(r.name)}</h3>
          <p class="text-[11px] text-[#6B7280] truncate">${esc(worldCats.slice(0, 4).join(' • ') || r.cuisine_text || 'Fresh Kitchen')}</p>
        </div>
        <button type="button" data-act="restrev" data-id="${r.id}" class="shrink-0 px-2.5 py-1 rounded-xl bg-[#F7FAF7] hover:bg-amber-50 border border-bhookzy-border text-[10.5px] font-extrabold text-[#171A1C]">⭐ Reviews</button>
      </div>
      <div class="text-[11px] font-semibold text-[#6B7280]">🛵 ${esc(delivTxt)}${r.min_order_value ? ` • Min ${inr(r.min_order_value)}` : ''}</div>
      <div class="grid grid-cols-2 gap-2 pt-1">
        <button type="button" data-act="rest" data-id="${r.id}" class="py-2 rounded-xl ${btnCls} text-white text-xs font-extrabold">Menu</button>
        <button type="button" data-act="restview" data-id="${r.id}" class="py-2 rounded-xl bg-[#F7FAF7] hover:bg-gray-100 border border-bhookzy-border text-[#171A1C] text-xs font-extrabold">${isLocalVendor(r) ? 'View Stall' : 'View Kitchen'}</button>
      </div>
    </div>
  </article>`;
}

BK.setRestSectionFood = (scope) => { S.restSectionFood = ['all', 'veg', 'nonveg'].includes(scope) ? scope : 'all'; renderRestaurants(); };
BK.setRestSectionArea = (area) => { S.restSectionArea = area || ''; renderRestaurants(); };

function renderRestaurants() {
  if (!BK.menu) return;
  const wantNV = BK.world === 'nonveg';
  const activeBg = wantNV ? 'bg-[#B91C22] text-white' : 'bg-[#086B3A] text-white';
  document.querySelectorAll('[data-rfood]').forEach((b) => {
    const on = b.dataset.rfood === S.restSectionFood;
    b.className = `px-2.5 py-1 rounded-full text-[11px] font-extrabold transition ${on ? activeBg : 'text-[#171A1C] hover:bg-gray-100'}`;
  });
  if ($('restAreaFilterSelect') && $('restAreaFilterSelect').value !== S.restSectionArea) {
    $('restAreaFilterSelect').value = S.restSectionArea;
  }

  const restaurantsOnly = BK.menu.restaurants.filter((r) => !isLocalVendor(r));
  const list = restaurantsOnly.filter((r) => matchesFoodScope(r, S.restSectionFood) && matchesArea(r, S.restSectionArea));
  $('restaurantCards').innerHTML = list.length
    ? list.map((r) => kitchenCardHtml(r, { foodScope: S.restSectionFood })).join('')
    : `<div class="sm:col-span-2 bg-white rounded-2xl border border-bhookzy-border p-6 text-center space-y-2">
        <p class="text-xs font-bold text-[#6B7280]">No restaurants match this Veg/Non-Veg or area filter.</p>
        <button type="button" onclick="BK.setRestSectionFood('all'); BK.setRestSectionArea('');" class="px-4 py-1.5 rounded-full bg-[#171A1C] text-[#FFD84D] text-[11px] font-extrabold">Show All Restaurants</button>
      </div>`;
  renderLocalFoodSection();
}

/* ================= Section 7B: Local Food & Street Stalls ================= */
BK.setLocalFoodType = (scope) => { S.localFoodType = ['all', 'veg', 'nonveg'].includes(scope) ? scope : 'all'; renderLocalFoodSection(); };
BK.setLocalArea = (area) => { S.localArea = area || ''; renderLocalFoodSection(); };
BK.setLocalBudget = (val, fromInput) => {
  const numVal = val === '' || val === null ? '' : Math.max(10, Math.min(5000, Math.round(Number(val) || 0)));
  S.localBudget = numVal || '';
  const inp = $('localCustomBudgetInput');
  if (inp && !fromInput) inp.value = S.localBudget ? String(S.localBudget) : '';
  renderLocalFoodSection();
};
BK.openLocalFoodStore = () => {
  if (S.restaurantId) selectRestaurant(null, { scroll: false });
  if (S.view !== 'home') BK.navigate('home', { scroll: false });
  requestAnimationFrame(() => {
    const sec = $('localFoodSection');
    if (!sec) return;
    sec.classList.remove('hidden');
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sec.classList.add('ring-2', 'ring-[#FFD84D]', 'rounded-3xl');
    clearTimeout(BK._lfPulseT);
    BK._lfPulseT = setTimeout(() => sec.classList.remove('ring-2', 'ring-[#FFD84D]', 'rounded-3xl'), 1800);
  });
};
BK.openLocalExplore = () => {
  const b = Number(S.localBudget);
  let band = 'all';
  let custom = '';
  if (b === 50) band = 'under50';
  else if (b === 100) band = 'under100';
  else if (b === 150) band = 'under150';
  else if (b === 200) band = 'under200';
  else if (b > 0) { band = 'custom'; custom = String(b); }
  BK.navigate('explore', { source: 'local', area: S.localArea, priceBand: band, customBudget: custom, tab: 'all' });
};

function renderLocalFoodSection() {
  const cardsBox = $('localFoodVendorCards');
  if (!cardsBox || !BK.menu) return;
  const wantNV = BK.world === 'nonveg';
  const activeBg = wantNV ? 'bg-[#B91C22] text-white' : 'bg-[#086B3A] text-white';

  document.querySelectorAll('[data-lfood]').forEach((b) => {
    const on = b.dataset.lfood === S.localFoodType;
    b.className = `py-1.5 rounded-lg text-[11px] transition ${on ? `${activeBg} font-extrabold` : 'text-[#171A1C] font-bold'}`;
  });
  if ($('localAreaSelect') && $('localAreaSelect').value !== S.localArea) $('localAreaSelect').value = S.localArea;

  const areas = areaTokens();
  const areaPillsBox = $('localAreaPills');
  if (areaPillsBox) {
    areaPillsBox.innerHTML = [`<button type="button" onclick="BK.setLocalArea('')" class="shrink-0 px-3 py-1 rounded-full text-[11px] font-extrabold border transition ${!S.localArea ? `${activeBg} border-transparent` : 'bg-[#F7FAF7] border-bhookzy-border text-[#171A1C]'}">All Ranchi</button>`,
      ...areas.map((a) => `<button type="button" onclick="BK.setLocalArea('${esc(a)}')" class="shrink-0 px-3 py-1 rounded-full text-[11px] font-extrabold border transition ${S.localArea === a ? `${activeBg} border-transparent` : 'bg-[#F7FAF7] border-bhookzy-border text-[#171A1C]'}">📍 ${esc(a)}</button>`),
    ].join('');
  }

  const budgetVal = S.localBudget ? Number(S.localBudget) : null;
  document.querySelectorAll('[data-lbudget]').forEach((b) => {
    const bv = b.dataset.lbudget ? Number(b.dataset.lbudget) : null;
    const on = budgetVal === bv;
    b.className = `shrink-0 px-3 py-1 rounded-full text-[11px] transition ${on ? 'bg-[#171A1C] text-[#FFD84D] font-extrabold' : 'bg-[#F7FAF7] border border-bhookzy-border text-[#171A1C] font-bold'}`;
  });
  $('localBudgetClearBtn')?.classList.toggle('hidden', !budgetVal);

  const localVendors = BK.menu.restaurants.filter((r) => isLocalVendor(r));
  const matchingVendors = localVendors.filter((r) => {
    if (!matchesFoodScope(r, S.localFoodType)) return false;
    if (!matchesArea(r, S.localArea)) return false;
    if (budgetVal) {
      const hasWithinBudget = BK.menu.products.some((p) => p.restaurant_id === r.id && p.available && p.minPrice <= budgetVal && (
        S.localFoodType === 'all' ? true : isDishInWorld(p, S.localFoodType)
      ));
      if (!hasWithinBudget) return false;
    }
    return true;
  });

  if (matchingVendors.length) {
    cardsBox.innerHTML = matchingVendors.map((r) => kitchenCardHtml(r, { foodScope: S.localFoodType, maxBudget: budgetVal })).join('');
  } else {
    const filtersMsg = [
      S.localFoodType === 'veg' ? 'Veg' : S.localFoodType === 'nonveg' ? 'Non-Veg' : '',
      S.localArea ? `in ${S.localArea}` : '',
      budgetVal ? `within ₹${budgetVal}` : '',
    ].filter(Boolean).join(' ');
    cardsBox.innerHTML = `<div class="sm:col-span-2 bg-white rounded-3xl border border-bhookzy-border p-5 sm:p-6 text-center space-y-2.5">
      <div class="w-12 h-12 mx-auto rounded-2xl bg-[#F7FAF7] border border-bhookzy-border flex items-center justify-center text-2xl">🛒</div>
      <div class="font-display text-sm font-extrabold text-[#171A1C]">No Street Food Stalls Found${filtersMsg ? ` (${esc(filtersMsg)})` : ''}</div>
      <p class="text-xs text-[#6B7280] max-w-md mx-auto">Street food stalls, food carts, and street eateries approved by Admin will appear here automatically by Ranchi area &amp; budget.</p>
      <div class="flex flex-wrap justify-center gap-2 pt-1">
        ${(S.localArea || budgetVal || S.localFoodType !== 'all') ? `<button type="button" onclick="S.localFoodType='all'; S.localArea=''; BK.setLocalBudget('', false);" class="px-4 py-2 rounded-full bg-[#F7FAF7] border border-bhookzy-border text-xs font-extrabold text-[#171A1C]">Clear Street Filters</button>` : ''}
        <a href="/restaurant-partner?view=register&amp;vendor_type=street_stall" class="px-4 py-2 rounded-full ff-btn-primary text-xs font-extrabold">Register Street Stall / Food Cart ➔</a>
      </div>
    </div>`;
  }

  // Matching street budget dishes preview
  const dishWrap = $('localFoodDishPreview');
  const dishGrid = $('localFoodDishGrid');
  if (dishWrap && dishGrid) {
    const vendorIds = new Set(matchingVendors.map((v) => v.id));
    const localDishes = BK.menu.products.filter((p) => vendorIds.has(p.restaurant_id) && p.available && (
      S.localFoodType === 'all' ? true : isDishInWorld(p, S.localFoodType)
    ) && (!budgetVal || p.minPrice <= budgetVal)).slice(0, 8);
    dishWrap.classList.toggle('hidden', !localDishes.length);
    dishGrid.innerHTML = localDishes.map((p) => dishCard(p, { rail: true, compact: true, badge: budgetVal ? `≤ ${inr(budgetVal)}` : 'Street Pick' })).join('');
  }
}

/* ================= Dedicated Offers Page & Modal Coupons ================= */
function renderCoupons() {
  const cs = BK.menu.coupons || [];
  const mini = (cls) => cs.slice(0, 3).map((c) => `<button type="button" data-act="coupon" data-code="${esc(c.code)}" class="px-1.5 py-0.5 rounded bg-amber-100 text-[#171A1C] hover:bg-amber-200 ${cls} font-extrabold">${esc(c.code)}</button>`).join('');
  if ($('deskCouponChips')) $('deskCouponChips').innerHTML = mini('text-[9.5px]');
  if ($('mobCouponChips')) $('mobCouponChips').innerHTML = mini('text-[10px]');
  const z = curZone(); const thr = z ? z.free_delivery_threshold : 149;
  if ($('offersList')) {
    $('offersList').innerHTML = (cs.length ? cs.map((c) => offerCardHtml(c, false)).join('') : '<p class="text-xs text-[#6B7280] text-center py-4">No active promo coupons right now.</p>')
      + `<div class="p-3 rounded-2xl bg-[#ECF7F0] border border-bhookzy-border"><span class="font-extrabold text-[#086B3A] block">🛵 FREE Delivery on ${inr(thr)}+</span><span class="text-[11px] text-[#6B7280]">${esc(BK.menu.settings.service.delivery_info || 'Automatically applied at checkout.')}</span></div>`;
  }
}

BK.setOffersTab = (tab) => { S.offersTab = tab || 'all'; renderOffersPage(); };
function renderOffersPage() {
  const body = $('offersPageBody');
  if (!body || !BK.menu || S.view !== 'offers' || S.restaurantId) return;
  const wantNV = BK.world === 'nonveg';
  const activeBtnCls = wantNV ? 'bg-[#B91C22] text-white' : 'bg-[#086B3A] text-white';
  document.querySelectorAll('[data-offer-tab]').forEach((b) => {
    const on = b.dataset.offerTab === S.offersTab;
    b.className = `shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold border transition ${on ? `${activeBtnCls} border-transparent` : 'bg-[#F7FAF7] border-bhookzy-border text-[#171A1C]'}`;
  });

  const cs = BK.menu.coupons || [];
  const discountedDishes = BK.menu.products.filter((p) => isDishInWorld(p) && p.available && p.variants.some((v) => v.mrp > v.price));
  const comboDeals = discountedDishes.filter(isComboDish);
  const zones = BK.menu.zones || [];
  const hotDeals = (BK.menu.hot_deals || []).filter((d) => d.available_qty > 0 && new Date(d.expires_at).getTime() > Date.now());

  const parts = [];
  if (S.offersTab === 'all' || S.offersTab === 'coupons') {
    parts.push(`<div class="space-y-2.5"><h2 class="font-display text-sm font-extrabold text-[#171A1C]">🎟️ Special Promo Coupons</h2>${cs.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${cs.map((c) => offerCardHtml(c, false)).join('')}</div>` : '<div class="bg-white rounded-2xl border border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No active coupon codes available right now.</div>'}</div>`);
  }
  if (S.offersTab === 'all' || S.offersTab === 'free_delivery') {
    parts.push(`<div class="space-y-2.5"><h2 class="font-display text-sm font-extrabold text-[#171A1C]">🛵 Free Delivery Zones</h2><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${zones.map((z) => `<div class="bg-white rounded-2xl border border-bhookzy-border p-3.5 shadow-2xs flex items-center justify-between gap-3"><div><div class="font-display text-xs font-extrabold text-[#171A1C]">${esc(z.name)}</div><div class="text-[11px] text-[#6B7280]">FREE delivery on orders <strong>${inr(z.free_delivery_threshold)}+</strong> • ${inr(z.delivery_charge)} below threshold</div></div><button type="button" onclick="BK.navigate('explore')" class="px-3 py-1.5 rounded-xl bg-[#ECF7F0] text-[#086B3A] text-[11px] font-extrabold shrink-0">Order ➔</button></div>`).join('')}</div></div>`);
  }
  if (S.offersTab === 'all' || S.offersTab === 'discounts') {
    parts.push(`<div class="space-y-2.5"><h2 class="font-display text-sm font-extrabold text-[#171A1C]">🏷️ Food Discounts</h2>${discountedDishes.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">${discountedDishes.slice(0, 12).map((p) => dishCard(p, { compact: true })).join('')}</div>` : '<div class="bg-white rounded-2xl border border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No discounted dishes active right now.</div>'}</div>`);
  }
  if (S.offersTab === 'all' || S.offersTab === 'combos') {
    parts.push(`<div class="space-y-2.5"><h2 class="font-display text-sm font-extrabold text-[#171A1C]">🍱 Combo Offers</h2>${comboDeals.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">${comboDeals.slice(0, 8).map((p) => dishCard(p, { compact: true })).join('')}</div>` : '<div class="bg-white rounded-2xl border border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No discounted combo offers active right now.</div>'}</div>`);
  }
  if (S.offersTab === 'all' || S.offersTab === 'limited') {
    parts.push(`<div class="space-y-2.5"><h2 class="font-display text-sm font-extrabold text-[#171A1C]">⚡ Limited Time Flash Feast Deals</h2>${hotDeals.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${hotDeals.map((d) => `<div class="bg-white rounded-2xl border border-orange-300 p-3.5 shadow-2xs flex items-center justify-between gap-3"><div class="min-w-0"><span class="px-2 py-0.5 rounded-full bg-[#D94A58] text-white text-[10px] font-extrabold">${d.discount_percent}% OFF • ${d.available_qty} left</span><h3 class="font-display text-sm font-extrabold text-[#171A1C] mt-1 truncate">${esc(d.food_name)}</h3><p class="text-[11px] text-[#6B7280]">${esc(d.restaurant_name)} • <span class="line-through">${inr(d.original_price)}</span> <strong class="text-[#D94A58]">${inr(d.discounted_price)}</strong></p></div><button type="button" onclick="BK.openFlashCheckout(${d.id})" class="px-3.5 py-2 rounded-xl ff-btn-primary text-xs font-extrabold shrink-0">Grab ➔</button></div>`).join('')}</div>` : '<div class="bg-white rounded-2xl border border-dashed border-bhookzy-border p-6 text-center text-xs text-[#6B7280]">No active limited-time rescue deals right now.</div>'}</div>`);
  }
  body.innerHTML = parts.join('');
}

BK.actions.copycoupon = (el) => {
  const code = el.dataset.code || '';
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).catch(() => {});
  showToast(`Copied ${code}`);
};
BK.actions.coupon = (el) => { if (window.applyPromoCode) applyPromoCode(el.dataset.code); if (el.dataset.close) closeOffersModal(); };
function openOffersModal() { BK.navigate('offers'); }
function closeOffersModal() { closeModal('offersModal'); }

/* ================= Dedicated Explore Page ================= */
BK.setExploreTab = (tab) => { S.exploreTab = tab || 'all'; S.limit = PAGE_SIZE; renderExplorePage(); renderGrid(); };
BK.setPriceBand = (band) => {
  S.priceBand = band || 'all';
  if (band !== 'custom') {
    S.exploreCustomBudget = '';
    if ($('exploreCustomBudgetInput')) $('exploreCustomBudgetInput').value = '';
  }
  S.limit = PAGE_SIZE;
  renderExplorePage();
  renderGrid();
};
BK.setCustomExploreBudget = (val) => {
  const numVal = val === '' || val === null ? '' : Math.max(10, Math.min(5000, Math.round(Number(val) || 0)));
  S.exploreCustomBudget = numVal ? String(numVal) : '';
  S.priceBand = S.exploreCustomBudget ? 'custom' : 'all';
  S.limit = PAGE_SIZE;
  renderExplorePage();
  renderGrid();
};
BK.setExploreSource = (src) => { S.exploreSource = src || 'all'; S.limit = PAGE_SIZE; renderExplorePage(); renderGrid(); };
BK.setExploreArea = (area) => { S.exploreArea = area || ''; S.limit = PAGE_SIZE; renderExplorePage(); renderGrid(); };
function renderExplorePage() {
  if (!BK.menu || S.view !== 'explore' || S.restaurantId) return;
  const wantNV = BK.world === 'nonveg';
  const activeTabCls = wantNV ? 'bg-[#B91C22] text-white border-transparent' : 'bg-[#086B3A] text-white border-transparent';
  document.querySelectorAll('[data-exp-tab]').forEach((b) => {
    const on = b.dataset.expTab === S.exploreTab;
    b.className = `shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold border transition ${on ? activeTabCls : 'bg-[#F7FAF7] text-[#171A1C] border-bhookzy-border'}`;
  });
  document.querySelectorAll('[data-priceband]').forEach((b) => {
    const on = b.dataset.priceband === S.priceBand;
    b.className = `shrink-0 px-2.5 py-1 rounded-xl text-[11px] font-extrabold border transition ${on ? 'bg-[#171A1C] text-[#FFD84D] border-[#171A1C]' : 'bg-[#F7FAF7] border-bhookzy-border text-[#171A1C]'}`;
  });
  if ($('exploreCustomBudgetInput') && $('exploreCustomBudgetInput') !== document.activeElement) {
    $('exploreCustomBudgetInput').value = S.exploreCustomBudget || '';
  }
  if ($('exploreSourceSelect') && $('exploreSourceSelect').value !== S.exploreSource) $('exploreSourceSelect').value = S.exploreSource;
  if ($('exploreAreaSelect') && $('exploreAreaSelect').value !== S.exploreArea) $('exploreAreaSelect').value = S.exploreArea;
  if ($('chip-no_og')) {
    const on = S.dietary === 'no_og';
    $('chip-no_og').className = `shrink-0 px-2.5 py-1 rounded-xl text-[11px] font-bold border transition ${on ? 'bg-[#086B3A] text-white border-[#086B3A]' : 'bg-white border-bhookzy-border text-gray-700'}`;
    $('chip-no_og').classList.toggle('hidden', wantNV);
  }
  if ($('menuSortSelect') && $('menuSortSelect').value !== S.sort) $('menuSortSelect').value = S.sort;
  $('resetFiltersBtn')?.classList.toggle('hidden', !(S.q || S.quickCat || S.exploreTab !== 'all' || S.priceBand !== 'all' || S.exploreSource !== 'all' || S.exploreArea || S.dietary !== 'all' || S.sort !== 'rec'));

  const worldRests = BK.menu.restaurants.filter((r) => {
    if (!matchesFoodScope(r, wantNV ? 'nonveg' : 'veg')) return false;
    if (S.exploreSource === 'restaurant' && isLocalVendor(r)) return false;
    if (S.exploreSource === 'local' && !isLocalVendor(r)) return false;
    if (S.exploreArea && !matchesArea(r, S.exploreArea)) return false;
    return true;
  });
  const matchingRests = (S.q || S.exploreSource !== 'all' || S.exploreArea)
    ? worldRests.filter((r) => !S.q || `${r.name} ${r.cuisine_text || ''} ${r.area || ''}`.toLowerCase().includes(S.q.toLowerCase()))
    : [];
  const rkWrap = $('exploreKitchensWrap');
  const rkGrid = $('exploreKitchensGrid');
  if (rkWrap && rkGrid) {
    rkWrap.classList.toggle('hidden', !matchingRests.length);
    rkGrid.innerHTML = matchingRests.map((r) => kitchenCardHtml(r, { maxBudget: activeMaxBudget(S.priceBand, S.exploreCustomBudget) })).join('');
  }
}

/* ================= Kitchen Page (Reviews, Carousel, Extras, Menu) ================= */
function restReviewsFor(rid) {
  return (BK.menu && Array.isArray(BK.menu.reviews) ? BK.menu.reviews : []).filter((rv) => Number(rv.restaurant_id) === Number(rid));
}
function renderRestaurantReviewsPanel(r) {
  const panel = $('restaurantReviewsPanel');
  if (!panel) return;
  const show = Boolean(r && S.restTab === 'reviews');
  panel.classList.toggle('hidden', !show);
  if (!show) { panel.innerHTML = ''; return; }
  const revs = restReviewsFor(r.id);
  const wantNV = BK.world === 'nonveg';
  const accentBg = wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]';
  const avg = revs.length ? (revs.reduce((s, x) => s + Number(x.rating || 0), 0) / revs.length).toFixed(1) : (r.rating ? Number(r.rating).toFixed(1) : 'New');
  const dist = [5, 4, 3, 2, 1].map((star) => {
    const n = revs.filter((x) => Number(x.rating) === star).length;
    const w = revs.length ? Math.round((n / revs.length) * 100) : 0;
    return `<div class="flex items-center gap-2 text-[10.5px]">
      <span class="w-7 font-bold text-gray-600">${star} ★</span>
      <div class="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full ${accentBg}" style="width:${w}%"></div></div>
      <span class="w-6 text-right font-bold text-gray-500">${n}</span>
    </div>`;
  }).join('');
  panel.innerHTML = `
    <div class="bg-white rounded-2xl border border-bhookzy-border p-4 shadow-2xs grid sm:grid-cols-12 gap-4 items-center">
      <div class="sm:col-span-4 text-center sm:text-left space-y-1">
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl ${accentBg} text-white font-display text-xl font-extrabold">★ ${avg}</div>
        <div class="text-xs font-extrabold text-[#171A1C]">${revs.length} Verified Review${revs.length === 1 ? '' : 's'}</div>
        <div class="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
          <button type="button" onclick="openReviewsSupportModal(${r.id})" class="px-3 py-1.5 rounded-xl bg-[#171A1C] text-[#FFD84D] text-[11px] font-extrabold">✍️ Write Review</button>
          <button type="button" onclick="openCustomerAccountModal('orders')" class="px-3 py-1.5 rounded-xl bg-[#F7FAF7] border border-bhookzy-border text-[11px] font-extrabold text-[#171A1C]">📦 Rate Order</button>
        </div>
      </div>
      <div class="sm:col-span-8 space-y-1.5">${dist}</div>
    </div>
    ${revs.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${revs.map((rv) => `
      <article class="bg-white rounded-2xl border border-bhookzy-border p-3.5 space-y-1.5 shadow-2xs">
        <div class="flex items-center justify-between gap-2">
          <strong class="text-xs font-extrabold text-[#171A1C] truncate">${esc(rv.customer_name)}</strong>
          <span class="px-2 py-0.5 rounded-md ${accentBg} text-white text-[10.5px] font-extrabold shrink-0">★ ${rv.rating}</span>
        </div>
        <p class="text-xs text-gray-700 leading-relaxed">${esc(rv.comment)}</p>
        ${rv.partner_reply ? `<div class="rounded-xl bg-[#F7FAF7] border border-bhookzy-border p-2 text-[11px] text-gray-700"><strong>🏬 ${esc(r.name)} replied:</strong> ${esc(rv.partner_reply)}</div>` : ''}
      </article>`).join('')}</div>`
    : `<div class="bg-white rounded-2xl border border-bhookzy-border p-6 text-center space-y-1">
        <div class="text-2xl">⭐</div>
        <div class="text-xs font-extrabold text-[#171A1C]">No reviews for ${esc(r.name)} yet</div>
        <p class="text-[11px] text-[#6B7280]">Be the first to share a review after enjoying your meal.</p>
      </div>`}`;
}

let restCarouselTimer = null; let restCarouselIdx = 0; let restCarouselCount = 0; let restCarouselPaused = false;
function stopRestCarouselAuto() { if (restCarouselTimer) { clearInterval(restCarouselTimer); restCarouselTimer = null; } }
function updateRestCarouselDots() {
  const dots = $('restCarouselDots'); if (!dots) return;
  const wantNV = BK.world === 'nonveg';
  [...dots.children].forEach((b, i) => {
    b.className = `h-1.5 rounded-full transition-all ${i === restCarouselIdx ? (wantNV ? 'w-5 bg-[#B91C22]' : 'w-5 bg-[#086B3A]') : 'w-1.5 bg-gray-300'}`;
  });
}
function scrollRestCarouselTo(idx) {
  const track = $('restCarouselTrack'); if (!track || !restCarouselCount) return;
  restCarouselIdx = ((idx % restCarouselCount) + restCarouselCount) % restCarouselCount;
  track.scrollTo({ left: restCarouselIdx * track.clientWidth, behavior: 'smooth' });
  updateRestCarouselDots();
}
BK.stepRestCarousel = (delta) => scrollRestCarouselTo(restCarouselIdx + delta);
BK.goRestCarousel = (idx) => scrollRestCarouselTo(idx);

function startRestCarouselAuto() {
  stopRestCarouselAuto(); if (restCarouselCount <= 1) return;
  const sec = Number(BK.menu?.settings?.site_controls?.carousel_interval_sec) || 3;
  restCarouselTimer = setInterval(() => {
    if (document.hidden || restCarouselPaused || !S.restaurantId || S.restTab === 'reviews') return;
    scrollRestCarouselTo(restCarouselIdx + 1);
  }, Math.max(2000, Math.min(15000, sec * 1000)));
}

function renderRestaurantCarousel(r, worldProds) {
  const sec = $('restaurantBestsellerCarousel'); const track = $('restCarouselTrack'); const dots = $('restCarouselDots');
  if (!sec || !track || !dots) return;
  const showCar = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.show_bestseller_carousel !== false;
  if (!r || S.restTab === 'reviews' || !showCar) { sec.classList.add('hidden'); stopRestCarouselAuto(); return; }
  let best = worldProds.filter((p) => p.is_bestseller && p.available).slice(0, 8);
  if (best.length < 3) best = worldProds.filter((p) => p.available).slice(0, 6);
  restCarouselCount = best.length; sec.classList.toggle('hidden', !best.length);
  if (!best.length) { stopRestCarouselAuto(); return; }
  if (restCarouselIdx >= best.length) restCarouselIdx = 0;
  const wantNV = BK.world === 'nonveg';
  $('restCarouselTitle').textContent = `🔥 Bestselling Specials at ${r.name}`;
  $('restCarouselAutoBadge').className = `px-2 py-0.5 rounded-full text-[9.5px] font-extrabold shrink-0 ${wantNV ? 'bg-rose-100 text-[#B91C22]' : 'bg-[#ECF7F0] text-[#086B3A]'}`;
  track.innerHTML = best.map((p) => {
    const v = defaultVariant(p); const d = pct(v); const qty = cartQtyFor(p.id);
    const btnCls = (wantNV || isNonVegFood(p)) ? 'bg-[#B91C22]' : 'bg-[#086B3A]';
    return `<div class="w-full basis-full shrink-0 snap-center rounded-2xl border border-bhookzy-border bg-[#F7FAF7] overflow-hidden grid grid-cols-1 sm:grid-cols-12">
      <button type="button" data-act="custom" data-id="${p.id}" class="relative h-44 sm:col-span-6 w-full overflow-hidden bg-gray-100 text-left block">
        <img src="${esc(BK.img(p.image_url, 800))}" alt="${esc(p.name)}" width="640" height="360" loading="lazy" class="w-full h-full object-cover">
        ${d > 0 ? `<span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-[#D94A58] text-white text-[10px] font-extrabold">${d}% OFF</span>` : ''}
      </button>
      <div class="p-3.5 sm:p-4 sm:col-span-6 flex flex-col justify-between gap-2 bg-white">
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-1.5 text-[11px] font-bold text-[#6B7280]">${dishFoodBadge(p)}${esc(p.cat ? p.cat.name : '')}</span>
            <button type="button" data-act="dishrev" data-id="${p.id}" class="px-2 py-0.5 rounded-md bg-[#F7FAF7] border border-bhookzy-border text-[10px] font-bold">⭐ Reviews</button>
          </div>
          <button type="button" data-act="custom" data-id="${p.id}" class="text-left font-display text-base sm:text-lg font-extrabold text-[#171A1C] line-clamp-2">${esc(p.name)}</button>
          ${p.description ? `<p class="text-[11px] text-[#6B7280] line-clamp-2">${esc(p.description)}</p>` : ''}
        </div>
        <div class="flex items-center justify-between gap-3 pt-2 border-t border-bhookzy-border">
          <div class="flex items-baseline gap-1.5"><span class="font-display text-lg font-extrabold text-[#171A1C]">${inr(v.price)}</span>${d > 0 ? `<span class="text-xs text-gray-400 line-through">${inr(v.mrp)}</span>` : ''}</div>
          <span data-carousel-ctrl="${p.id}">${qty === 0 ? `<button type="button" data-act="quickadd" data-id="${p.id}" class="px-4 py-2 rounded-xl ${btnCls} text-white text-xs font-extrabold">${t('add_btn')}</button>` : `<span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl ${btnCls} text-white text-xs font-extrabold"><button type="button" data-act="dec" data-id="${p.id}">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${p.id}">+</button></span>`}</span>
        </div>
      </div>
    </div>`;
  }).join('');
  dots.innerHTML = best.map((_, i) => `<button type="button" onclick="BK.goRestCarousel(${i})" aria-label="Slide ${i + 1}" class="h-1.5 rounded-full w-1.5 bg-gray-300"></button>`).join('');
  updateRestCarouselDots();
  startRestCarouselAuto();
}

BK.refreshRestCarousel = () => {
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId); if (!r || S.restTab === 'reviews') return;
  const wantNV = BK.world === 'nonveg';
  document.querySelectorAll('[data-carousel-ctrl]').forEach((el) => {
    const pid = Number(el.dataset.carouselCtrl); const p = BK.idx.p.get(pid); if (!p) return;
    const qty = cartQtyFor(pid); const btnCls = (wantNV || isNonVegFood(p)) ? 'bg-[#B91C22]' : 'bg-[#086B3A]';
    el.innerHTML = qty === 0
      ? `<button type="button" data-act="quickadd" data-id="${pid}" class="px-4 py-2 rounded-xl ${btnCls} text-white text-xs font-extrabold">${t('add_btn')}</button>`
      : `<span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl ${btnCls} text-white text-xs font-extrabold"><button type="button" data-act="dec" data-id="${pid}">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${pid}">+</button></span>`;
  });
};

function renderRestaurantExtras(r, worldProds) {
  const extras = $('restaurantPageExtras'); const foot = $('restaurantPageFooterCard'); const wantNV = BK.world === 'nonveg';
  if (extras) extras.classList.toggle('hidden', !r || S.restTab === 'reviews');
  if (foot) {
    foot.classList.toggle('hidden', !r);
    if (r) {
      foot.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-2"><div><h3 class="font-display text-sm font-extrabold text-[#171A1C]">🏪 About ${esc(r.name)}</h3><p class="text-[11px] text-[#6B7280]">${esc(r.description || r.cuisine_text || '')}</p></div><button type="button" onclick="BK.setRestTab('reviews')" class="px-3 py-1.5 rounded-xl ${wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]'} text-white text-[11px] font-extrabold">⭐ Kitchen Reviews</button></div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[#6B7280] pt-1 border-t border-bhookzy-border">${r.address ? `<span>📍 ${esc(r.address)}</span>` : ''}${r.hours_text ? `<span>🕒 ${esc(r.hours_text)}</span>` : ''}${(r.contact_numbers || []).map((n) => `<a href="tel:${esc(n)}" class="font-bold text-[#171A1C]">📞 ${esc(n)}</a>`).join('')}${r.maps_url ? `<a href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer" class="font-extrabold text-[#D94A58] ml-auto">🗺️ Map ↗</a>` : ''}</div>`;
    }
  }
  if (!r || S.restTab === 'reviews') { stopRestCarouselAuto(); return; }
  const inp = $('restInlineSearchInput'); if (inp) { inp.placeholder = `Search dishes in ${r.name}...`; if (inp.value !== S.q) inp.value = S.q; }
  $('restInlineClearBtn')?.classList.toggle('hidden', !S.q);
  if ($('restInlineSort') && $('restInlineSort').value !== S.sort) $('restInlineSort').value = S.sort;
  document.querySelectorAll('[data-restchip]').forEach((b) => {
    const k = b.dataset.restchip; const on = k === 'no_og' ? S.dietary === 'no_og' : !!S[k];
    b.className = `shrink-0 px-2.5 py-1 rounded-xl border text-[11px] transition ${on ? 'bg-[#171A1C] text-[#FFD84D] border-[#171A1C] font-extrabold' : 'border-bhookzy-border bg-white text-gray-700 font-bold'}`;
    if (k === 'no_og') b.classList.toggle('hidden', wantNV);
  });
  renderRestaurantCarousel(r, worldProds);
}

function renderRestaurantBar() {
  const bar = $('restaurantBar'); const r = S.restaurantId && BK.idx.r.get(S.restaurantId); const wantNV = BK.world === 'nonveg';
  syncViewVisibility();
  if (!r) { renderRestaurantExtras(null, []); renderRestaurantReviewsPanel(null); return; }
  const worldProds = BK.menu.products.filter((p) => p.restaurant_id === r.id && isDishInWorld(p));
  const counts = new Map(); worldProds.forEach((p) => counts.set(p.category_id, (counts.get(p.category_id) || 0) + 1));
  const totalInRest = worldProds.length;
  const dealCount = worldProds.filter((p) => p.is_featured || p.variants.some((v) => v.mrp > v.price)).length;
  const heroDish = worldProds.find((p) => p.is_featured && p.image_url) || worldProds[0];
  if ($('restHeroCoverImg')) $('restHeroCoverImg').src = BK.img(r.cover_url || (heroDish && heroDish.image_url) || r.logo_url, 900);
  if ($('restHeroLogoImg')) $('restHeroLogoImg').src = BK.img(r.logo_url, 160);
  $('restHeroDesc').textContent = r.description || r.cuisine_text || (wantNV ? 'Fresh Non-Veg Kitchen' : '100% Pure Veg Kitchen');
  $('restaurantBarTitle').textContent = r.name;
  $('restaurantBarBadge').textContent = r.food_scope === 'non_veg' ? '🍗 NON-VEG KITCHEN' : r.food_scope === 'both' ? '🌿🍗 VEG & NON-VEG' : '🌿 PURE VEG';
  $('restaurantBarBadge').className = `px-2.5 py-0.5 rounded-full text-white text-[10px] font-extrabold ${wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]'}`;
  $('restaurantBarStatusPill').textContent = r.orderable ? t('open_badge') : t('closed_badge');
  $('restaurantBarStatusPill').className = `px-2.5 py-0.5 rounded-full text-[10px] font-extrabold text-white shrink-0 ${r.orderable ? (wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]') : 'bg-gray-600'}`;
  const revs = restReviewsFor(r.id);
  $('restaurantBarRatingPill').textContent = revs.length ? `★ ${(revs.reduce((s, x) => s + Number(x.rating || 0), 0) / revs.length).toFixed(1)}` : '⭐ Reviews';
  $('restaurantBarRatingPill').className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-white font-extrabold text-xs shadow-md ${wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]'}`;
  $('restaurantBarRevCount').textContent = revs.length ? `${revs.length} reviews` : 'Tap to view';
  $('restaurantBarMeta').textContent = [r.area || r.address, r.est_delivery_min ? `🕒 ${r.est_delivery_min}–${r.est_delivery_max || r.est_delivery_min + 5} mins` : '', r.min_order_value ? `Min order ${inr(r.min_order_value)}` : '', r.delivery_charge != null ? `Delivery ${r.delivery_charge ? inr(r.delivery_charge) : 'FREE'}` : ''].filter(Boolean).join(' • ');
  $('restHeroQuickLinks').innerHTML = [r.maps_url ? `<a href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer" class="text-[#D94A58] hover:underline">🗺️ Map</a>` : '', r.phone ? `<a href="tel:${esc(r.phone)}" class="text-[#171A1C]">📞 Call</a>` : ''].filter(Boolean).join('');
  const notice = $('restaurantBarNotice'); notice.textContent = !r.orderable && r.blocked_reason ? `⚠️ ${r.blocked_reason}` : ''; notice.classList.toggle('hidden', !(!r.orderable && r.blocked_reason));
  const activeBorder = wantNV ? 'border-[#B91C22] text-[#B91C22]' : 'border-[#086B3A] text-[#086B3A]';
  $('restaurantModeTabs').innerHTML = [['dishes', `🍽️ Menu (${totalInRest})`], ['deals', `🏷️ Specials (${dealCount})`], ['reviews', '⭐ Reviews']].map(([k, lbl]) => `<button type="button" data-act="resttab" data-tab="${k}" class="pb-2 border-b-2 whitespace-nowrap ${S.restTab === k ? activeBorder : 'border-transparent text-gray-500'}">${lbl}</button>`).join('');
  const cats = BK.menu.categories.filter((c) => c.restaurant_id === r.id);
  const pills = [{ name: 'All', n: totalInRest }, ...cats.filter((c) => counts.get(c.id)).map((c) => ({ name: c.name, n: counts.get(c.id) }))];
  $('restaurantSubPills').classList.toggle('hidden', S.restTab === 'reviews');
  $('restaurantSubPills').innerHTML = pills.map((p) => `<button type="button" data-act="cat" data-name="${esc(p.name)}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold ${S.category === p.name ? `${wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]'} text-white` : 'bg-[#F7FAF7] text-[#171A1C] border border-bhookzy-border'}">${p.name === 'All' ? 'All' : esc(p.name)} (${p.n})</button>`).join('');
  renderRestaurantExtras(r, worldProds);
  renderRestaurantReviewsPanel(r);
}

/* ================= Dish Grid (Explore & Kitchen Page) ================= */
function refreshCard(pid) {
  const old = document.querySelector(`[data-card="${pid}"]`); const p = BK.idx.p.get(Number(pid));
  if (!old || !p) return;
  document.querySelectorAll(`[data-card="${pid}"]`).forEach((card) => {
    const isRail = card.classList.contains('w-[225px]');
    const isCombo = card.classList.contains('w-[295px]');
    if (isCombo) renderHomeCombos();
    else card.outerHTML = dishCard(p, { rail: isRail });
  });
}
BK.refreshCard = refreshCard;
BK.refreshAllCards = () => { renderHomeSpecials(); renderHomeBestsellers(); renderHomeCombos(); renderGrid(); };

function renderGrid() {
  const grid = $('websiteMenuGrid'); const empty = $('emptyMenuState');
  if (!BK.menu || !grid) return;
  const wantNV = BK.world === 'nonveg';
  const showGrid = (S.restaurantId && S.restTab !== 'reviews') || (!S.restaurantId && S.view === 'explore');
  if (!showGrid) {
    grid.innerHTML = '';
    empty.classList.add('hidden');
    return;
  }
  const items = filtered();
  if (!items.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  let blocks;
  const groupBy = (keyFn, headFn) => { const map = new Map(); items.forEach((p) => { const k = keyFn(p); if (!map.has(k)) map.set(k, []); map.get(k).push(p); }); return [...map.entries()].map(([k, arr]) => ({ head: headFn(k, arr), items: arr })); };
  if (r && S.category === 'All' && !S.q) blocks = groupBy((p) => p.category_id, (k, arr) => `${CAT_ICONS[arr[0].cat && arr[0].cat.name] || '🍽️'} ${arr[0].cat ? arr[0].cat.name : ''} (${arr.length})`);
  else blocks = [{ head: null, items }];

  let budget = r ? 9999 : S.limit; let html = '';
  for (const b of blocks) {
    if (budget <= 0) break;
    const slice = b.items.slice(0, budget); budget -= slice.length;
    html += `<div class="space-y-2.5">${b.head ? `<div class="flex items-center justify-between px-3.5 py-2 rounded-xl ${wantNV ? 'bg-[#B91C22]' : 'bg-[#086B3A]'} text-white"><h2 class="text-xs font-extrabold">${esc(b.head)}</h2></div>` : ''}<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">${slice.map((p) => dishCard(p)).join('')}</div></div>`;
  }
  if (!r && items.length > S.limit) html += `<div class="text-center pt-2"><button type="button" data-act="more" class="px-6 py-2.5 rounded-full bg-white border border-bhookzy-border text-xs font-extrabold text-[#171A1C] shadow-2xs">Show ${Math.min(PAGE_SIZE, items.length - S.limit)} more dishes (${items.length - S.limit} left)</button></div>`;
  grid.innerHTML = html;
}
BK.actions.more = () => { S.limit += PAGE_SIZE; renderGrid(); };

/* ================= Policy Modal ================= */
BK.openPolicyModal = (type) => {
  const s = (BK.menu && BK.menu.settings && BK.menu.settings.business) || {};
  const name = s.name || 'Bhookzy';
  const email = s.email || 'support@bhookzy.com';
  const phone = s.phone || '9110062453';
  const map = {
    terms: ['Terms & Conditions', `<p>Welcome to <strong>${esc(name)}</strong>. By ordering through our platform, you agree to provide accurate delivery details and verify order information before confirmation.</p><p>Menu prices, availability, and delivery charges depend on participating kitchens and delivery areas in Ranchi. Coupons and promotional offers are subject to eligibility (1 redemption per customer account/phone where stated).</p><p>For questions, reach us at <strong>${esc(email)}</strong> or <strong>${esc(phone)}</strong>.</p>`],
    privacy: ['Privacy Policy', `<p><strong>${esc(name)}</strong> respects your privacy. Your name, mobile number, email, and saved delivery addresses are used solely to fulfill orders, verify customer support requests, and send real-time order updates.</p><p>Passwords are stored using strong one-way cryptographic hashes. Payment verification screenshots and UTR details are reviewed only by authorized staff for order confirmation.</p>`],
    refund: ['Refund & Cancellation Policy', `<p>Pending orders can be cancelled prior to kitchen preparation. Once food preparation begins, cancellations may not qualify for a full refund unless approved by the kitchen/admin.</p><p>For verified UPI/online payments on rejected or cancelled-before-prep orders, refunds are processed back to the original source within 3–5 business days. Contact Customer Support with your Order ID (${esc(phone)} / ${esc(email)}) for quick resolution.</p>`],
  };
  const [title, html] = map[type] || map.terms;
  $('policyModalTitle').textContent = title;
  $('policyModalBody').innerHTML = html;
  openModal('policyModal');
};

/* ================= Render Orchestration & Navigation Actions ================= */
function renderAll() {
  renderBrand();
  renderZones();
  renderHeroCarousel();
  renderQuickCategories();
  renderHomeSpecials();
  renderHomeOffers();
  renderHomeBestsellers();
  renderRestaurants();
  renderHomeCombos();
  renderWhyChoose();
  renderCoupons();
  renderExplorePage();
  renderOffersPage();
  renderRestaurantBar();
  renderGrid();
  BK.renderFlashFeast && BK.renderFlashFeast();
}
BK.renderAll = renderAll;
const rerender = () => {
  S.limit = PAGE_SIZE;
  renderQuickCategories();
  renderExplorePage();
  renderOffersPage();
  renderRestaurantBar();
  renderGrid();
};

function selectRestaurant(id, { scroll = true, tab = 'dishes', pushUrl = true, toFooter = false } = {}) {
  const prevId = S.restaurantId;
  S.restaurantId = id ? Number(id) : null;
  S.restTab = tab;
  S.category = 'All';
  S.q = '';
  syncSearchBoxes();
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  if (r) {
    if (r.food_scope === 'non_veg' && BK.world !== 'nonveg') {
      BK.setFoodWorld('nonveg', { keepRest: true, silent: true });
    } else if (r.food_scope === 'veg' && BK.world !== 'veg') {
      BK.setFoodWorld('veg', { keepRest: true, silent: true });
    }
  }
  if (pushUrl && window.history && history.pushState) {
    try {
      const u = new URL(location.href);
      u.searchParams.delete('page');
      if (r) u.searchParams.set('r', r.slug);
      else u.searchParams.delete('r');
      const nextHref = u.pathname + u.search;
      if (nextHref !== location.pathname + location.search && prevId !== S.restaurantId) history.pushState({ restaurantId: S.restaurantId, view: S.view }, '', nextHref);
    } catch (_) { /* ignore */ }
  }
  rerender();
  if (toFooter && $('restaurantPageFooterCard')) {
    $('restaurantPageFooterCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (scroll) {
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
    $('menuScrollPane')?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }
}

window.addEventListener('popstate', () => {
  if (!BK.menu) return;
  const sp = new URLSearchParams(location.search);
  const slug = sp.get('r');
  const page = sp.get('page') || 'home';
  const r = slug ? BK.menu.restaurants.find((x) => x.slug === slug) : null;
  if (r) selectRestaurant(r.id, { scroll: true, pushUrl: false });
  else BK.navigate(['explore', 'offers'].includes(page) ? page : 'home', { pushUrl: false });
});

BK.setRestTab = (tab) => { S.restTab = ['dishes', 'deals', 'reviews'].includes(tab) ? tab : 'dishes'; S.limit = PAGE_SIZE; renderRestaurantBar(); renderGrid(); };
BK.actions.resttab = (el) => BK.setRestTab(el.dataset.tab);
BK.actions.rest = (el) => selectRestaurant(el.dataset.id);
BK.actions.restview = (el) => selectRestaurant(el.dataset.id, { tab: 'dishes', toFooter: true });
BK.actions.restrev = (el) => selectRestaurant(el.dataset.id, { tab: 'reviews' });
BK.actions.dishrev = (el) => BK.openDishReviews && BK.openDishReviews(el.dataset.id);
function selectCategory(name) { S.category = name || 'All'; rerender(); }
function scrollToRestaurants() { if (S.restaurantId) selectRestaurant(null, { scroll: false }); if (S.view !== 'home') BK.navigate('home', { scroll: false }); $('restaurantsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function openSavedFromMenu() { BK.navigate('explore', { tab: 'saved' }); }
function openAreaFromMenu() { window.scrollTo({ top: 0, behavior: 'smooth' }); const d = $('locationDropdown'); if (d && d.classList.contains('hidden')) toggleLocationDropdown(); }

function paintDietaryMode() {
  [['all', 'border-bhookzy-veg bg-emerald-50 text-bhookzy-veg font-extrabold'],
   ['no_og', 'border-emerald-600 bg-emerald-600 text-white font-extrabold'],
   ['with_og', 'border-amber-500 bg-amber-50 text-amber-900 font-extrabold']].forEach(([k, activeCls]) => {
    const b = $(`diet-${k}`); if (!b) return;
    const on = S.dietary === k; b.setAttribute('aria-checked', String(on));
    b.className = `py-1.5 px-1.5 rounded-lg text-[10px] leading-tight border text-center transition ${on ? activeCls : 'border-bhookzy-border bg-white text-gray-700 font-bold'}`;
  });
}
const NO_OG_NOTE = 'No Onion & Garlic (Bina Lehsun-Pyaz)';
function setDietaryMode(mode) {
  S.dietary = ['all', 'no_og', 'with_og'].includes(mode) ? mode : 'all';
  BK.store.set(DIET_KEY, S.dietary);
  if (window.syncCustomerForm && BK.form) {
    if (S.dietary === 'no_og' && !BK.form.instructions) syncCustomerForm('instructions', NO_OG_NOTE);
    else if (S.dietary !== 'no_og' && BK.form.instructions === NO_OG_NOTE) syncCustomerForm('instructions', '');
  }
  S.limit = PAGE_SIZE;
  paintDietaryMode();
  renderAll();
}
function resetAllFilters() {
  Object.assign(S, { q: '', quickCat: '', exploreTab: 'all', priceBand: 'all', exploreSource: 'all', exploreArea: '', exploreCustomBudget: '', category: 'All', dietary: 'all', bestseller: false, under99: false, halfFull: false, offers: false, saved: false, sort: 'rec' });
  BK.store.set(DIET_KEY, 'all');
  syncSearchBoxes();
  rerender();
}
function toggleQuickFilter(k) { S[k] = !S[k]; S.limit = PAGE_SIZE; renderRestaurantBar(); renderGrid(); }
function setMenuSort(v) { S.sort = v || 'rec'; S.limit = PAGE_SIZE; renderRestaurantBar(); renderExplorePage(); renderGrid(); }
function goHome(e) { if (e) e.preventDefault(); resetAllFilters(); BK.navigate('home'); return false; }

BK.actions.cat = (el) => { selectCategory(el.dataset.name); };
BK.actions.cardvar = (el) => { S.cardVariant[el.dataset.id] = Number(el.dataset.vid); refreshCard(el.dataset.id); };
BK.actions.fav = (el) => {
  const pid = Number(el.dataset.id);
  if (favSet.has(pid)) { favSet.delete(pid); showToast('Removed from Saved'); }
  else { favSet.add(pid); showToast('Saved to Saved Dishes ❤️'); }
  saveFavs();
  BK.refreshAllCards();
  if (S.view === 'explore' && S.exploreTab === 'saved') renderGrid();
};
BK.actions.retry = () => { BK.boot && BK.boot(); };

/* ================= Search ================= */
function syncSearchBoxes() { ['desktopSearchInput', 'mobileSearchInput', 'restInlineSearchInput'].forEach((id) => { const el = $(id); if (el && el.value !== S.q) el.value = S.q; }); ['desktopClearBtn', 'mobileClearBtn', 'restInlineClearBtn'].forEach((id) => { $(id)?.classList.toggle('hidden', !S.q); }); }
const runSearch = BK.debounce(() => {
  S.limit = PAGE_SIZE;
  if (!S.restaurantId && S.q && S.view !== 'explore') {
    S.view = 'explore';
    S.exploreTab = 'all';
    syncViewVisibility();
  }
  renderExplorePage();
  renderGrid();
}, 140);
function syncSearchInputs(v) { S.q = String(v || '').slice(0, 60).trimStart(); syncSearchBoxes(); runSearch(); }
function clearSearchInputs() { S.q = ''; syncSearchBoxes(); S.limit = PAGE_SIZE; renderExplorePage(); renderGrid(); }
function handleSearchSubmit(e) {
  e.preventDefault();
  if (!S.restaurantId && S.view !== 'explore') BK.navigate('explore');
  else { S.limit = PAGE_SIZE; renderExplorePage(); renderGrid(); }
  const a = document.activeElement; if (a && a.blur) a.blur();
}

/* ================= Sidebar Drawer Toggle ================= */
function renderQuickJump() { /* Sidebar items are clean static account/preferences actions */ }
function closeQuick() { closeModal('quickJumpMenuModal'); }
function toggleQuickJumpMenu() { const open = !$('quickJumpMenuModal').classList.contains('hidden'); open ? closeQuick() : openModal('quickJumpMenuModal'); }
