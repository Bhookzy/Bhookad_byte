/* Bhookzy storefront — menu, restaurants, filters, rendering. */
'use strict';
const S = BK.S;
const DIET_KEY = 'bkz_diet_v1';
const savedDiet = BK.store.get(DIET_KEY, 'all');
const PAGE_SIZE = 24;
const MENU_CACHE_KEY = 'bkz_menu_cache_v1';
Object.assign(S, { q: '', restaurantId: null, restTab: 'dishes', homeRevRestId: null, restFilter: BK.world === 'nonveg' ? 'non_veg' : 'veg', category: 'All', dietary: ['all', 'no_og', 'with_og'].includes(savedDiet) ? savedDiet : 'all', bestseller: false, under99: false, halfFull: false, offers: false, saved: false, sort: 'rec', zoneId: null, customArea: '', limit: PAGE_SIZE, cardVariant: {} });
const NONVEG_HERO_IMG = 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=450&q=80';
const isNonVegFood = (p) => ['non_veg', 'egg'].includes(p.food_type);
const isDishInWorld = (p, world = BK.world) => {
  const scope = (p.rest && p.rest.food_scope) || 'veg';
  if (world === 'nonveg') return isNonVegFood(p) || scope === 'non_veg' || scope === 'both';
  return !isNonVegFood(p) && scope !== 'non_veg';
};
BK.isNonVegFood = isNonVegFood;
BK.isDishInWorld = isDishInWorld;

function applyWorldTheme() {
  const isNV = BK.world === 'nonveg';
  document.body.classList.toggle('world-veg', !isNV);
  document.body.classList.toggle('world-nonveg', isNV);
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', isNV ? '#8B1115' : '#084C24');
  const vBtn = $('worldBtnVeg'); const nvBtn = $('worldBtnNonVeg');
  if (vBtn && nvBtn) {
    vBtn.setAttribute('aria-selected', String(!isNV));
    nvBtn.setAttribute('aria-selected', String(isNV));
    vBtn.textContent = isNV ? 'Veg' : '🌿 Veg';
    nvBtn.textContent = '🍗 Non-Veg';
    vBtn.className = `flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold transition-all ${!isNV ? 'bg-[#0B6631] text-white shadow-sm' : 'text-gray-700 hover:bg-gray-100'}`;
    nvBtn.className = `flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold transition-all ${isNV ? 'bg-[#B91C22] text-white shadow-sm' : 'text-gray-700 hover:bg-gray-100'}`;
  }
  const badge = $('worldHeaderBadge');
  if (badge) badge.textContent = isNV ? '🍗 NON-VEG WORLD' : '🌿 VEG WORLD';
  const dvBtn = $('dirWorldVeg'); const dnvBtn = $('dirWorldNonVeg');
  if (dvBtn && dnvBtn) {
    dvBtn.setAttribute('aria-pressed', String(!isNV));
    dnvBtn.setAttribute('aria-pressed', String(isNV));
    dvBtn.textContent = isNV ? 'Veg' : '🌿 Veg';
    dnvBtn.textContent = '🍗 Non-Veg';
    dvBtn.className = `flex-1 py-1.5 px-2.5 rounded-lg text-xs font-extrabold border transition-all ${!isNV ? 'bg-[#0B6631] text-white border-[#0B6631] shadow-2xs' : 'bg-white text-gray-700 border-bhookzy-border hover:bg-gray-50'}`;
    dnvBtn.className = `flex-1 py-1.5 px-2.5 rounded-lg text-xs font-extrabold border transition-all ${isNV ? 'bg-[#B91C22] text-white border-[#B91C22] shadow-2xs' : 'bg-white text-gray-700 border-bhookzy-border hover:bg-gray-50'}`;
  }
  const dw = $('dirDietaryWrap');
  if (dw) dw.classList.toggle('hidden', isNV);
  const bnav = $('bnav-home');
  if (bnav) {
    bnav.classList.toggle('text-emerald-700', !isNV);
    bnav.classList.toggle('text-[#B91C22]', isNV);
    bnav.classList.remove('text-bhookzy-crimson');
  }
}
BK.applyWorldTheme = applyWorldTheme;

BK.setFoodWorld = (mode) => {
  const next = mode === 'nonveg' ? 'nonveg' : 'veg';
  if (BK.world === next) return;
  if (BK.saveCart) BK.saveCart();
  BK.world = next;
  BK.store.set(BK.KEYS.world, next);
  S.restaurantId = null;
  S.restTab = 'dishes';
  S.restFilter = next === 'nonveg' ? 'non_veg' : 'veg';
  S.category = 'All';
  S.limit = PAGE_SIZE;
  if (window.history && history.replaceState) {
    try { const u = new URL(location.href); if (u.searchParams.has('r')) { u.searchParams.delete('r'); history.replaceState({ restaurantId: null }, '', u.pathname + u.search); } } catch (_) { /* ignore */ }
  }
  if (next === 'nonveg') S.dietary = 'all';
  applyWorldTheme();
  if (!BK.menu) return;
  if (BK.loadCart) BK.loadCart();
  if (window.pruneCart) pruneCart();
  renderAll();
  if (BK.renderCart) BK.renderCart();
  if (window.scheduleQuote) scheduleQuote();
  showToast(next === 'nonveg' ? '🍗 Switched to Non-Veg Food World' : '🌿 Switched to Pure Veg Food World');
};

BK.setRestFilter = (f) => {
  const mode = f === 'non_veg' ? 'nonveg' : 'veg';
  if (BK.world !== mode) BK.setFoodWorld(mode);
  else {
    S.restFilter = mode === 'nonveg' ? 'non_veg' : 'veg';
    renderRestaurants();
  }
};
const CAT_ICONS = { Burger: '🍔', Momos: '🥟', Biryani: '🍛', Rolls: '🌯', Beverages: '🥤' };
const FAV_KEY = 'bkz_favs_v1';
let favSet = new Set(Array.isArray(BK.store.get(FAV_KEY, [])) ? BK.store.get(FAV_KEY, []).map(Number) : []);
function saveFavs() { BK.store.set(FAV_KEY, [...favSet]); }
const t = (k) => (BK.t ? BK.t(k) : k);

/* ================= data ================= */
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
  } catch (_) { /* keep showing what we have */ }
};

/* ================= selectors ================= */
function filtered() {
  const m = BK.menu; if (!m) return [];
  const wantNV = BK.world === 'nonveg';
  const toks = S.q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = m.products.filter((p) => {
    if (!isDishInWorld(p)) return false;
    if (S.restaurantId && p.restaurant_id !== S.restaurantId) return false;
    if (S.restaurantId && S.restTab === 'deals' && !p.is_featured && !p.variants.some((v) => v.mrp > v.price)) return false;
    if (S.category !== 'All' && (!p.cat || p.cat.name !== S.category)) return false;
    if (!wantNV && S.dietary === 'no_og' && p.hasOG) return false;
    if (!wantNV && S.dietary === 'with_og' && !p.hasOG) return false;
    if (S.bestseller && !p.is_bestseller) return false;
    if (S.under99 && p.minPrice > 99) return false;
    if (S.halfFull && p.variants.length < 2) return false;
    if (S.offers && !p.variants.some((v) => v.mrp > v.price)) return false;
    if (S.saved && !favSet.has(p.id)) return false;
    return toks.every((t) => p.hay.includes(t));
  });
  if (S.sort === 'price_asc') return [...out].sort((a, b) => a.minPrice - b.minPrice);
  if (S.sort === 'price_desc') return [...out].sort((a, b) => b.minPrice - a.minPrice);
  if (S.sort === 'discount') return [...out].sort((a, b) => pct(defaultVariant(b)) - pct(defaultVariant(a)));
  return out;
}
const cartQtyFor = (pid) => (BK.cart ? BK.cart.lines.filter((l) => l.pid === pid).reduce((n, l) => n + l.qty, 0) : 0);

/* ================= branding / hero / footer ================= */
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
  if (fav) {
    document.querySelectorAll('link[rel*="icon"]').forEach((l) => { if (l.getAttribute('href') !== fav) l.setAttribute('href', fav); });
  }
  if (br.seo_title) document.title = br.seo_title;
  if (br.search_placeholder) {
    ['desktopSearchInput', 'mobileSearchInput'].forEach((id) => { if ($(id)) $(id).placeholder = br.search_placeholder; });
  }
  const worldBadge = $('worldHeaderBadge');
  if (worldBadge) worldBadge.textContent = isNV ? (br.nonveg_world_badge || '🍗 NON-VEG WORLD') : (br.veg_world_badge || '🌿 VEG WORLD');

  // Toggle site controls in header & drawer
  const nvEnabled = sc.enable_nonveg_world !== false;
  if ($('foodWorldBar')) $('foodWorldBar').classList.toggle('hidden', !nvEnabled);
  if ($('dirWorldRow')) $('dirWorldRow').classList.toggle('hidden', !nvEnabled);
  if ($('worldHeaderBadge')) $('worldHeaderBadge').classList.toggle('sm:inline-flex', nvEnabled);
  if ($('headerLocationWrap')) $('headerLocationWrap').classList.toggle('hidden', sc.show_location_selector === false);
  if ($('detectLocationBtn')) $('detectLocationBtn').classList.toggle('hidden', sc.show_detect_location === false);
  if ($('dirLangWrap')) $('dirLangWrap').classList.toggle('hidden', sc.show_language_switcher === false);
  const showPureVegFilter = sc.show_pure_veg_filter !== false && !isNV;
  if ($('dirDietaryWrap')) $('dirDietaryWrap').classList.toggle('hidden', !showPureVegFilter);
  if ($('dirPrefsCard')) {
    const anyPref = (sc.show_language_switcher !== false) || nvEnabled || showPureVegFilter;
    $('dirPrefsCard').classList.toggle('hidden', !anyPref);
  }
  const showDelivJoin = sc.show_delivery_partner_join !== false;
  const showRestJoin = sc.show_restaurant_partner_join !== false;
  if ($('dirPartnerDeliveryLink')) $('dirPartnerDeliveryLink').classList.toggle('hidden', !showDelivJoin);
  if ($('dirPartnerRestLink')) $('dirPartnerRestLink').classList.toggle('hidden', !showRestJoin);
  if ($('dirJoinUsCard')) $('dirJoinUsCard').classList.toggle('hidden', !(showDelivJoin || showRestJoin));

  $('heroTitle').textContent = isNV
    ? (br.nonveg_hero_title || (BK.lang === 'hi' ? 'ताज़ा और स्वादिष्ट नॉन-वेज खाना आपके दरवाज़े पर' : 'Delicious Non-Veg Food Delivered to You'))
    : (br.hero_title || (BK.lang === 'hi' ? 'ताज़ा और स्वादिष्ट वेज खाना आपके दरवाज़े पर' : 'Delicious Veg Food Delivered to You'));
  const vegBullets = (Array.isArray(br.hero_bullets) && br.hero_bullets.length) ? br.hero_bullets : ['Fresh & Tasty Food', 'Hygienic Kitchen', 'Free Delivery on ₹149+'];
  const nvBullets = (Array.isArray(br.nonveg_hero_bullets) && br.nonveg_hero_bullets.length) ? br.nonveg_hero_bullets : ['Fresh & Quality Meat', 'Hygienic & Safe Kitchen', 'Free Delivery on ₹149+'];
  $('heroBullets').innerHTML = (isNV ? nvBullets : vegBullets).map((b) => `<li class="flex items-center gap-1.5"><span>✅</span> ${esc(b)}</li>`).join('');
  const nvHero = br.nonveg_hero_image ? BK.img(br.nonveg_hero_image, 450) : NONVEG_HERO_IMG;
  $('heroImg').src = isNV ? nvHero : (br.hero_image ? BK.img(br.hero_image, 450) : 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=450&q=80');

  if ($('whyChooseTitle')) $('whyChooseTitle').textContent = sc.why_choose_title || 'Why Choose Bhookzy?';
  if ($('whyChooseList')) {
    const pts = (Array.isArray(sc.why_choose_points) && sc.why_choose_points.length) ? sc.why_choose_points : ['Dedicated Veg & Non-Veg Kitchens', 'Great Combos & FREE Delivery ₹149+', 'Direct WhatsApp Order & UPI/COD'];
    $('whyChooseList').innerHTML = pts.map((pt) => `<li>✅ ${esc(pt)}</li>`).join('');
  }
  if ($('appInstallCard')) $('appInstallCard').classList.toggle('hidden', sc.show_app_install_card === false);
  if ($('appInstallBadge')) $('appInstallBadge').textContent = sc.app_card_badge || 'HOME SCREEN APP';
  if ($('appInstallTitle')) $('appInstallTitle').textContent = sc.app_card_title || 'Use Bhookzy Like an App';
  if ($('appInstallSub')) $('appInstallSub').textContent = sc.app_card_subtitle || 'Tap browser menu (⋮) → "Add to Home Screen"';

  const trustEl = $('trustWorldTitle') || document.querySelector('[data-i18n="trust_veg"]');
  if (trustEl) {
    trustEl.textContent = isNV ? 'Fresh & Quality Meat' : '100% Pure Veg';
    trustEl.className = `text-xs font-extrabold ${isNV ? 'text-[#B91C22]' : 'text-[#0B6631]'}`;
  }
  if ($('trustWorldIcon')) $('trustWorldIcon').textContent = isNV ? '🍗' : '🌿';
  if ($('trustWorldSub')) $('trustWorldSub').textContent = isNV ? 'ताज़ा और स्वच्छ नॉन-वेज' : 'शुद्ध शाकाहारी भोजन';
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
  const anyOpen = BK.menu.restaurants.some((r) => r.orderable) && !s.service.temporarily_closed && s.service.accepting_orders;
  const enforceHours = !!s.service.enforce_hours;
  $('heroLive').textContent = enforceHours
    ? (anyOpen ? `LIVE ${fmt12(s.hours.open)} – ${fmt12(s.hours.close)}` : `OPENS ${fmt12(s.hours.open)}`)
    : (anyOpen ? t('hero_open') : t('hero_closed'));
  const dot = $('heroLiveDot');
  if (dot) dot.className = anyOpen ? 'w-1.5 h-1.5 rounded-full bg-emerald-400 live-pulse' : 'w-1.5 h-1.5 rounded-full bg-rose-400';
  const banner = $('storeBanner'); let msg = '';
  if (s.service.temporarily_closed) msg = s.service.closed_message || 'We are temporarily closed.';
  else if (!s.service.accepting_orders) msg = 'We are not accepting new orders right now.';
  else if (!anyOpen && BK.menu.restaurants.length) {
    msg = enforceHours
      ? `Kitchens are closed right now. You can browse and build your bag — orders open at ${fmt12(s.hours.open)}.`
      : 'Kitchens are closed right now. You can browse the menu and check back soon!';
  }
  banner.textContent = msg; banner.classList.toggle('hidden', !msg);
  $('footerText').innerHTML = `<strong class="text-bhookzy-charcoal">${esc(s.business.name)}.com</strong> • ${esc(s.footer.text || '')}`;
  const fc = $('footerContacts');
  if (fc) {
    const nums = Array.isArray(s.business.contact_numbers) && s.business.contact_numbers.length ? s.business.contact_numbers : (s.business.phone ? [s.business.phone] : []);
    const links = nums.map((n) => `<a href="tel:${esc(n)}" class="font-bold text-gray-700 hover:text-bhookzy-crimson">📞 ${esc(n)}</a>`);
    if (s.business.maps_url) links.push(`<a href="${esc(s.business.maps_url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-bhookzy-crimson hover:underline">📍 Google Maps</a>`);
    fc.innerHTML = links.join('');
  }
  document.querySelectorAll('.upi-num-lbl').forEach((el) => { el.textContent = (s.payment && s.payment.upi_number) || '9110062453'; });
  const em = $('footerEmail'); em.textContent = s.business.email; em.href = 'mailto:' + s.business.email;
  const soc = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['youtube', 'YouTube'], ['x', 'X']].filter(([k]) => s.social[k]);
  $('footerSocial').innerHTML = soc.map(([k, label]) => `<a href="${esc(s.social[k])}" target="_blank" rel="noopener noreferrer" class="font-bold text-gray-600 hover:text-bhookzy-crimson">${label}</a>`).join('');
  const wa = s.whatsapp.support_number; const wl = $('supportWaLink'); wl.href = `https://wa.me/${wa}`; wl.textContent = `+${wa.slice(0, 2)} ${wa.slice(2)}`;
  const se = $('supportEmailLink'); se.href = 'mailto:' + s.business.email; se.textContent = s.business.email;
}

/* ================= delivery area ================= */
const curZone = () => (BK.menu && BK.menu.zones.find((z) => z.id === S.zoneId)) || (BK.menu && BK.menu.zones[0]) || null;
BK.curZone = curZone;
function areaLabel() { const z = curZone(); if (!z) return 'Ranchi'; return z.is_custom_area && S.customArea ? `${S.customArea}, Ranchi` : z.short_name; }
function renderZones() {
  const zones = BK.menu.zones; const z = curZone();
  $('selectedAreaText').textContent = areaLabel(); $('inlineAreaLabel').textContent = areaLabel();
  $('locationOptionsList').innerHTML = zones.map((x) => `<button type="button" role="option" aria-selected="${x.id === S.zoneId}" data-act="zone" data-id="${x.id}" class="w-full text-left px-3.5 py-1.5 text-xs font-bold hover:bg-orange-50 flex items-center justify-between gap-2 ${x.id === S.zoneId ? 'text-bhookzy-crimson' : 'text-bhookzy-charcoal'}"><span>📍 ${esc(x.name)}</span>${x.id === S.zoneId ? '<span aria-hidden="true">✓</span>' : ''}</button>`).join('');
  const hasCustom = zones.some((x) => x.is_custom_area);
  const row = $('customZoneInput').closest('.pt-2'); if (row) row.classList.toggle('hidden', !hasCustom);
  const thr = z ? z.free_delivery_threshold : 149; const chg = z ? z.delivery_charge : 20;
  $('zoneInfoLine').textContent = `FREE delivery on orders ${inr(thr)}+ • ${inr(chg)} below ${inr(thr)}`;
  $('inlineDeliveryNote').textContent = `<${inr(thr)}: +${inr(chg)} delivery`;
  const opts = zones.map((x) => `<option value="${x.id}">📍 ${esc(x.name)}</option>`).join('');
  ['deskCustArea', 'mobCustArea'].forEach((id) => { const el = $(id); el.innerHTML = opts; el.value = String(S.zoneId); });
  ['deskCustAreaText', 'mobCustAreaText'].forEach((id) => { const el = $(id); el.classList.toggle('hidden', !(z && z.is_custom_area)); if (document.activeElement !== el) el.value = S.customArea || ''; });
  $('deskEmptyHint').innerHTML = `Orders <strong class="text-bhookzy-veg">${inr(thr)}+ get FREE Delivery</strong> in your area!`;
}
function selectZone(id, { silent } = {}) {
  S.zoneId = Number(id); BK.store.set(BK.KEYS.zone, { id: S.zoneId, customArea: S.customArea });
  renderZones();
  if (!silent) { $('locationDropdown').classList.add('hidden'); $('locationBtn').setAttribute('aria-expanded', 'false'); }
  if (BK.onZoneChange) BK.onZoneChange();
}
BK.actions.zone = (el) => selectZone(el.dataset.id);
function toggleLocationDropdown() { const d = $('locationDropdown'); d.classList.toggle('hidden'); $('locationBtn').setAttribute('aria-expanded', String(!d.classList.contains('hidden'))); }
function saveCustomRanchiZone() {
  const t = $('customZoneInput').value.trim().slice(0, 80);
  if (t.length < 3) return showToast('Please type your area name');
  const z = BK.menu.zones.find((x) => x.is_custom_area); if (!z) return showToast('Custom areas are not available right now');
  S.customArea = t; selectZone(z.id); showToast('Area saved: ' + t);
}
function detectCurrentLocation() {
  if (!navigator.geolocation) return showToast('Location is not available on this device. Please pick your area from the list.');
  showToast('Detecting your location…');
  navigator.geolocation.getCurrentPosition((pos) => {
    BK.customerCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    // Approximate centre of Ranchi — used only to tell people whether they are roughly inside the service area.
    const R = 6371; const toRad = (x) => (x * Math.PI) / 180; const dLat = toRad(pos.coords.latitude - 23.37); const dLon = toRad(pos.coords.longitude - 85.325);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(23.37)) * Math.cos(toRad(pos.coords.latitude)) * Math.sin(dLon / 2) ** 2;
    const km = 2 * R * Math.asin(Math.sqrt(a));
    if (km > 12) showToast('You seem to be outside Ranchi. We deliver within about 3 KM of Kanke Road & Morabadi.', 4500);
    else showToast('Please confirm your delivery area from the list.');
    $('locationDropdown').classList.remove('hidden'); $('locationBtn').setAttribute('aria-expanded', 'true');
  }, () => showToast('Could not get your location. Please pick your area from the list.'), { timeout: 8000, maximumAge: 300000 });
}

/* ================= restaurants / deals / chips ================= */
const vegDot = '<span class="w-4 h-4 rounded-[4px] border-2 border-bhookzy-veg flex items-center justify-center shrink-0" aria-label="Pure veg"><span class="w-1.5 h-1.5 rounded-full bg-bhookzy-veg"></span></span>';
const nonVegDot = '<span class="w-4 h-4 rounded-[4px] border-2 border-rose-600 flex items-center justify-center shrink-0" aria-label="Non-veg"><span class="w-0 h-0 border-l-[4px] border-r-[4px] border-b-[7px] border-l-transparent border-r-transparent border-b-rose-600"></span></span>';
function restFoodIcon(r) {
  if (r.food_scope === 'non_veg') return nonVegDot;
  if (r.food_scope === 'both') return vegDot + nonVegDot;
  return vegDot;
}
function renderRestaurants() {
  const all = BK.menu.restaurants;
  const worldMode = BK.world === 'nonveg' ? 'nonveg' : 'veg';
  const wantNV = worldMode === 'nonveg';
  const list = all.filter((r) => (wantNV ? (r.food_scope === 'non_veg' || r.food_scope === 'both') : r.food_scope !== 'non_veg'));
  const z = curZone(); const thr = z ? z.free_delivery_threshold : 149;
  $('restaurantsSection').classList.toggle('hidden', !all.length);
  $('allRestaurantsBtn').classList.toggle('hidden', !S.restaurantId);
  $('restaurantCards').innerHTML = list.length ? list.map((r) => {
    const open = r.orderable;
    const nvCard = wantNV || r.food_scope === 'non_veg';
    const worldProds = BK.menu.products.filter((p) => p.restaurant_id === r.id && isDishInWorld(p, worldMode));
    const worldCount = worldProds.length;
    const heroDish = worldProds.find((p) => p.is_featured && p.image_url) || worldProds.find((p) => p.is_bestseller && p.image_url) || worldProds.find((p) => p.image_url) || worldProds[0];
    const coverImg = r.cover_url || (heroDish && heroDish.image_url) || r.logo_url;
    const freeTxt = r.delivery_charge === 0 ? '🛵 Free delivery' : `🛵 Free delivery above ₹${r.free_delivery_above || thr}`;
    const etaTxt = r.est_delivery_min ? `${r.est_delivery_min}–${r.est_delivery_max || r.est_delivery_min + 5} mins` : '25–35 mins';
    const restScopePill = r.food_scope === 'non_veg'
      ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-[#B91C22] text-[10px] font-extrabold">🍗 Non-Veg Kitchen</span>'
      : (r.food_scope === 'both'
        ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${nvCard ? 'bg-rose-50 border-rose-200 text-[#B91C22]' : 'bg-emerald-50 border-emerald-200 text-[#0B6631]'} text-[10px] font-extrabold">🍽️ Veg &amp; Non-Veg</span>`
        : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border-emerald-200 text-[#0B6631] text-[10px] font-extrabold">🌿 Pure Veg</span>');
    return `<article class="bg-white rounded-3xl border-2 ${nvCard ? 'border-rose-200 hover:border-rose-400' : 'border-emerald-200/80 hover:border-emerald-500'} overflow-hidden shadow-lux-card hover:shadow-lux-hover transition-all ${S.restaurantId === r.id ? 'ring-2 ring-amber-400' : ''}">
      <button type="button" data-act="rest" data-id="${r.id}" class="relative block w-full h-36 sm:h-44 overflow-hidden bg-orange-50 text-left group" aria-label="Open ${esc(r.name)} menu">
        <img src="${esc(BK.img(coverImg, 700))}" alt="${esc(r.name)}" width="700" height="320" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
        <span class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-black/35"></span>
        ${r.area ? `<span class="absolute top-2.5 left-2.5 max-w-[68%] truncate px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-xs text-white text-[10.5px] font-extrabold shadow-xs">📍 ${esc(r.area)}</span>` : ''}
        <span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md ${open ? (nvCard ? 'bg-[#B91C22]' : 'bg-[#0B6631]') : 'bg-gray-600'} text-white text-[9.5px] font-extrabold tracking-wide shadow-xs">${open ? t('open_badge') : t('closed_badge')}</span>
        <span class="absolute bottom-2 left-2.5 px-2.5 py-0.5 rounded-full ${nvCard ? 'bg-[#991B1B]/95' : 'bg-[#1D4ED8]/95'} text-white text-[10px] font-extrabold shadow-xs">${freeTxt}</span>
        <span class="absolute bottom-2 right-2.5 px-2 py-0.5 rounded-full bg-white/95 text-bhookzy-charcoal text-[10px] font-extrabold shadow-xs">${worldCount} ITEMS</span>
      </button>
      <div class="p-3 sm:p-3.5 space-y-2">
        <div class="flex items-start justify-between gap-2.5">
          <button type="button" data-act="rest" data-id="${r.id}" class="flex items-center gap-2.5 min-w-0 text-left flex-1">
            <img src="${esc(BK.img(r.logo_url, 160))}" alt="" width="44" height="44" loading="lazy" decoding="async" class="w-11 h-11 rounded-xl object-cover border border-bhookzy-border bg-amber-50 shrink-0">
            <span class="block min-w-0">
              <span class="flex items-center gap-1.5"><span class="font-display text-sm sm:text-base font-extrabold text-bhookzy-charcoal truncate">${esc(r.name)}</span>${restFoodIcon(r)}</span>
              <span class="block text-[11px] font-semibold text-gray-500 truncate">🕒 ${esc(etaTxt)}${r.area ? ' • ' + esc(r.area) : ''}</span>
            </span>
          </button>
          <button type="button" data-act="restrev" data-id="${r.id}" class="shrink-0 px-2.5 py-1 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 font-extrabold text-[10.5px] shadow-2xs transition-all" aria-label="View rating and reviews for ${esc(r.name)}">${(BK.menu?.settings?.site_controls?.show_upfront_ratings && (r.rating || r.live_rating_avg)) ? `★ ${Number(r.rating || r.live_rating_avg).toFixed(1)} ` : '⭐ '}Rating &amp; Reviews</button>
        </div>
        <div class="text-[11px] font-bold ${nvCard ? 'text-[#B91C22]' : 'text-[#1D4ED8]'} truncate">🏷️ ${esc(r.cuisine_text || r.description || 'Freshly prepared kitchen')} • 15% OFF w/ BHOOKZY15</div>
        ${!open && r.blocked_reason ? `<div class="text-[10.5px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">${esc(r.blocked_reason)}</div>` : ''}
        <div class="pt-2 border-t border-bhookzy-border/60 flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap">
            ${restScopePill}
          </div>
          <button type="button" data-act="rest" data-id="${r.id}" class="px-3 py-1 rounded-xl ${nvCard ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white text-[11px] font-extrabold shadow-2xs hover:brightness-110 whitespace-nowrap">${t('view_menu_btn')}</button>
        </div>
        ${(r.address || (r.contact_numbers && r.contact_numbers.length) || r.maps_url) ? `<div class="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-gray-500">
          ${r.address ? `<span class="truncate max-w-full">📍 ${esc(r.address)}</span>` : ''}
          ${(r.contact_numbers || []).map((n) => `<a href="tel:${esc(n)}" class="font-bold text-gray-700 hover:text-bhookzy-crimson">📞 ${esc(n)}</a>`).join('')}
          ${r.maps_url ? `<a href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer" class="font-extrabold text-bhookzy-crimson hover:underline ml-auto">🗺️ Map</a>` : ''}
        </div>` : ''}
      </div>
    </article>`;
  }).join('') : `<div class="sm:col-span-2 bg-white rounded-2xl border border-bhookzy-border p-5 text-center text-xs text-gray-500">No ${worldMode === 'nonveg' ? 'Non-Veg' : 'Veg'} kitchens added yet — Admin can add them from Restaurants.</div>`;
}
function renderDeals() {
  const sc = (BK.menu && BK.menu.settings && BK.menu.settings.site_controls) || {};
  if (!sc.show_deals_section || S.restaurantId) { $('dealsSection').classList.add('hidden'); return; }
  const wantNV = BK.world === 'nonveg';
  const deals = BK.menu.products.filter((p) => p.is_featured && p.available && isDishInWorld(p)).slice(0, 4);
  $('dealsSection').classList.toggle('hidden', !deals.length);
  const grads = wantNV
    ? ['from-[#7A0E12] via-[#A9151B] to-[#C61D22]', 'from-[#5C0A0E] via-[#991B1B] to-[#B91C1C]']
    : ['from-[#084C24] via-[#0E6833] to-[#15803D]', 'from-[#064E3B] via-[#047857] to-[#10B981]'];
  $('dealsGrid').innerHTML = deals.map((p, i) => {
    const v = defaultVariant(p); const save = v.mrp - v.price;
    return `<div class="rounded-2xl bg-gradient-to-r ${grads[i % 2]} text-white p-3 flex items-center justify-between gap-2.5 shadow-lux-card border border-white/20">
      <div class="space-y-1 min-w-0">
        <span class="inline-block px-2 py-0.5 rounded-md bg-amber-300 text-bhookzy-charcoal text-[9.5px] font-extrabold">${save > 0 ? `Save ${inr(save)}` : 'Chef\'s Pick'}${p.rest ? ' • ' + esc(p.rest.name) : ''}</span>
        <h3 class="font-display text-sm sm:text-base font-extrabold leading-tight">${esc(p.name)}</h3>
        <p class="text-[11px] text-amber-100 font-semibold line-clamp-1">${esc(p.description || '')}</p>
        <div class="flex items-baseline gap-1.5"><span class="text-base sm:text-lg font-extrabold text-amber-300">${inr(v.price)}</span>${save > 0 ? `<span class="text-xs text-white/60 line-through">${inr(v.mrp)}</span>` : ''}</div>
        <button type="button" data-act="quickadd" data-id="${p.id}" class="mt-0.5 px-3 py-1 rounded-lg bg-white text-bhookzy-charcoal font-extrabold text-[11px] shadow-2xs hover:bg-amber-50 active:scale-95 whitespace-nowrap">${t('add_btn')}</button>
      </div>
      <img src="${esc(BK.img(p.image_url, 300))}" alt="${esc(p.name)}" width="96" height="96" loading="lazy" decoding="async" class="w-24 h-24 rounded-xl object-cover border border-white/30 shrink-0"></div>`;
  }).join('');
}
const couponLabel = (c) => (c.discount_type === 'flat' ? `${inr(c.discount_value)} OFF` : `${c.discount_value}% OFF`);
function renderCoupons() {
  const cs = BK.menu.coupons;
  $('couponChips').innerHTML = cs.map((c, i) => `<button type="button" data-act="coupon" data-code="${esc(c.code)}" class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl ${i % 2 ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'} border text-[11px] font-extrabold transition-all">🎟️ ${esc(c.code)}: ${couponLabel(c)}</button>`).join('');
  const mini = (cls) => cs.slice(0, 3).map((c, i) => `<button type="button" data-act="coupon" data-code="${esc(c.code)}" class="px-1.5 py-0.5 rounded ${i % 2 ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-amber-100 text-amber-800 hover:bg-amber-200'} ${cls} font-extrabold">${esc(c.code)}</button>`).join('');
  $('deskCouponChips').innerHTML = mini('text-[9.5px]'); $('mobCouponChips').innerHTML = mini('text-[10px]');
  const z = curZone(); const thr = z ? z.free_delivery_threshold : 149;
  const ffNotifs = BK.getFlashNotifications ? BK.getFlashNotifications() : [];
  const notifHtml = ffNotifs.length ? `<div class="space-y-1.5 pb-1"><span class="text-[10px] font-extrabold uppercase tracking-wider text-bhookzy-crimson">🔥 Flash Feast Live Alerts</span>${ffNotifs.slice(0, 4).map((n) => `<div class="p-2.5 rounded-xl bg-orange-50 border border-orange-200 text-[11px]"><strong class="text-bhookzy-charcoal block">${esc(n.title)}</strong><span class="text-gray-700">${esc(n.message)}</span></div>`).join('')}</div>` : '';
  $('offersList').innerHTML = notifHtml + cs.map((c, i) => `<div class="p-3 rounded-2xl ${i % 2 ? 'bg-emerald-50 border-emerald-300' : 'bg-amber-50 border-amber-300'} border flex items-center justify-between gap-2">
      <div class="min-w-0"><span class="font-extrabold text-bhookzy-charcoal block">${esc(c.code)} — ${couponLabel(c)}</span><span class="text-[11px] text-gray-700">${esc(c.description || '')}${c.min_order > 1 ? ` • Min order ${inr(c.min_order)}` : ''}${c.expires_at ? ` • Till ${new Date(c.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''} • 1 use per ID</span></div>
      <button type="button" data-act="coupon" data-code="${esc(c.code)}" data-close="1" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-amber-300 font-extrabold text-[11px] shrink-0">Apply</button></div>`).join('')
    + `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200"><span class="font-extrabold text-rose-950 block">🛵 FREE Delivery on ${inr(thr)}+</span><span class="text-[11px] text-rose-800">${esc(BK.menu.settings.service.delivery_info || 'Automatically applied at checkout.')}</span></div>`;
}
BK.actions.coupon = (el) => { if (window.applyPromoCode) applyPromoCode(el.dataset.code); if (el.dataset.close) closeOffersModal(); };
function openOffersModal() { if (BK.refreshFlashFeast) BK.refreshFlashFeast(true).then(() => renderCoupons()); renderCoupons(); openModal('offersModal'); }
function closeOffersModal() { closeModal('offersModal'); }

/* ================= categories / restaurant bar ================= */
function renderCategories() {
  const m = BK.menu; const wantNV = BK.world === 'nonveg'; let cats;
  if (S.restaurantId) cats = m.categories.filter((c) => c.restaurant_id === S.restaurantId).map((c) => ({ name: c.name, img: c.image_url }));
  else { const seen = new Map(); m.categories.forEach((c) => { if (!seen.has(c.name)) seen.set(c.name, { name: c.name, img: c.image_url }); }); cats = [...seen.values()]; }
  const counts = new Map(); const base = m.products.filter((p) => isDishInWorld(p) && (!S.restaurantId || p.restaurant_id === S.restaurantId));
  base.forEach((p) => { if (p.cat) counts.set(p.cat.name, (counts.get(p.cat.name) || 0) + 1); });
  cats = cats.filter((c) => counts.get(c.name));
  const all = [{ name: 'All', img: null }, ...cats];
  $('categoryTabsContainer').innerHTML = all.map((c) => {
    const on = S.category === c.name;
    return `<button type="button" data-act="cat" data-name="${esc(c.name)}" aria-pressed="${on}" class="shrink-0 w-[62px] sm:w-[70px] flex flex-col items-center gap-1 group">
      <span class="w-[54px] h-[54px] sm:w-[62px] sm:h-[62px] rounded-full overflow-hidden border-2 ${on ? (wantNV ? 'border-[#B91C22] ring-2 ring-rose-200' : 'border-[#0B6631] ring-2 ring-emerald-200') : 'border-bhookzy-border group-hover:border-orange-300'} ${c.img ? 'bg-orange-50' : (wantNV ? 'bg-rose-50 text-[#B91C22]' : 'bg-emerald-50 text-[#0B6631]')} flex items-center justify-center transition-all">${c.img ? `<img src="${esc(BK.img(c.img, 160))}" alt="" width="62" height="62" loading="lazy" decoding="async" class="w-full h-full object-cover">` : '<span class="text-xl font-black">⊞</span>'}</span>
      <span class="text-[10px] sm:text-[10.5px] font-extrabold leading-tight text-center line-clamp-2 ${on ? (wantNV ? 'text-[#B91C22]' : 'text-[#0B6631]') : 'text-gray-700'}">${c.name === 'All' ? 'All' : esc(c.name)}</span></button>`;
  }).join('');
}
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
  const accentBg = wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]';
  const avg = revs.length
    ? (revs.reduce((s, x) => s + Number(x.rating || 0), 0) / revs.length).toFixed(1)
    : (r.rating ? Number(r.rating).toFixed(1) : '4.5');
  const dist = [5, 4, 3, 2, 1].map((star) => {
    const n = revs.filter((x) => Number(x.rating) === star).length;
    const w = revs.length ? Math.round((n / revs.length) * 100) : (star === 5 ? 70 : star === 4 ? 22 : 8);
    return `<div class="flex items-center gap-2 text-[10.5px]">
      <span class="w-7 font-bold text-gray-600">${star} ★</span>
      <div class="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full ${accentBg}" style="width:${w}%"></div></div>
      <span class="w-6 text-right font-bold text-gray-500">${n}</span>
    </div>`;
  }).join('');
  panel.innerHTML = `
    <div class="bg-white rounded-2xl border border-bhookzy-border p-4 shadow-2xs grid sm:grid-cols-12 gap-4 items-center">
      <div class="sm:col-span-4 text-center sm:text-left space-y-1">
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl ${accentBg} text-white font-display text-xl font-extrabold shadow-xs">★ ${avg}</div>
        <div class="text-xs font-extrabold text-bhookzy-charcoal">${revs.length} Verified Customer Review${revs.length === 1 ? '' : 's'}</div>
        <p class="text-[10.5px] text-gray-500">Customers who receive their order from ${esc(r.name)} can rate &amp; review it in My Orders.</p>
        <div class="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
          <button type="button" onclick="openReviewsSupportModal(${r.id})" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-amber-300 text-[11px] font-extrabold">✍️ Write Review</button>
          <button type="button" onclick="openCustomerAccountModal('orders')" class="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-[11px] font-extrabold text-bhookzy-charcoal">📦 Rate Delivered Order</button>
        </div>
      </div>
      <div class="sm:col-span-8 space-y-1.5">${dist}</div>
    </div>
    ${revs.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${revs.map((rv) => `
      <article class="bg-white rounded-2xl border border-bhookzy-border p-3.5 space-y-1.5 shadow-2xs">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <strong class="text-xs font-extrabold text-bhookzy-charcoal truncate block">${esc(rv.customer_name)}</strong>
            ${rv.is_verified_order ? `<span class="text-[9.5px] font-extrabold ${wantNV ? 'text-[#B91C22]' : 'text-[#0B6631]'}">✓ Verified Delivered Order</span>` : ''}
          </div>
          <span class="px-2 py-0.5 rounded-md ${accentBg} text-white text-[10.5px] font-extrabold shrink-0">★ ${rv.rating}</span>
        </div>
        <p class="text-xs text-gray-700 leading-relaxed">${esc(rv.comment)}</p>
        ${rv.partner_reply ? `<div class="rounded-xl bg-[#FAF8F5] border border-bhookzy-border p-2 text-[11px] text-gray-700"><strong>🏬 ${esc(r.name)} replied:</strong> ${esc(rv.partner_reply)}</div>` : ''}
      </article>`).join('')}</div>`
    : `<div class="bg-white rounded-2xl border border-bhookzy-border p-6 text-center space-y-2">
        <div class="text-2xl">⭐</div>
        <div class="text-xs font-extrabold text-bhookzy-charcoal">No customer reviews for ${esc(r.name)} yet</div>
        <p class="text-[11px] text-gray-500">Order from ${esc(r.name)} and share your rating once delivered, or tap Write Review above!</p>
      </div>`}`;
}
let restCarouselTimer = null;
let restCarouselIdx = 0;
let restCarouselCount = 0;
let restCarouselPaused = false;

function stopRestCarouselAuto() {
  if (restCarouselTimer) { clearInterval(restCarouselTimer); restCarouselTimer = null; }
}
function updateRestCarouselDots() {
  const dots = $('restCarouselDots');
  if (!dots) return;
  const wantNV = BK.world === 'nonveg';
  [...dots.children].forEach((d, i) => {
    d.className = `h-1.5 rounded-full transition-all ${i === restCarouselIdx ? `w-5 ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'}` : 'w-1.5 bg-gray-300'}`;
  });
}
function scrollRestCarouselTo(idx) {
  const track = $('restCarouselTrack');
  if (!track || !restCarouselCount) return;
  restCarouselIdx = ((idx % restCarouselCount) + restCarouselCount) % restCarouselCount;
  const targetLeft = restCarouselIdx * track.clientWidth;
  track.scrollTo({ left: targetLeft, behavior: 'smooth' });
  updateRestCarouselDots();
}
BK.stepRestCarousel = (delta) => scrollRestCarouselTo(restCarouselIdx + delta);
BK.goRestCarousel = (idx) => scrollRestCarouselTo(idx);

function startRestCarouselAuto() {
  stopRestCarouselAuto();
  if (restCarouselCount <= 1) return;
  const sec = Number(BK.menu?.settings?.site_controls?.carousel_interval_sec) || 3;
  const ms = Math.max(2000, Math.min(15000, sec * 1000));
  restCarouselTimer = setInterval(() => {
    if (document.hidden || restCarouselPaused || !S.restaurantId || S.restTab === 'reviews') return;
    scrollRestCarouselTo(restCarouselIdx + 1);
  }, ms);
}

function renderRestaurantCarousel(r, worldProds) {
  const sec = $('restaurantBestsellerCarousel');
  const track = $('restCarouselTrack');
  const dots = $('restCarouselDots');
  if (!sec || !track || !dots) return;
  const showCar = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.show_bestseller_carousel !== false;
  if (!r || S.restTab === 'reviews' || !showCar) {
    sec.classList.add('hidden');
    stopRestCarouselAuto();
    return;
  }
  let best = worldProds.filter((p) => p.is_bestseller && p.available).slice(0, 10);
  if (best.length < 3) best = worldProds.filter((p) => p.available).slice(0, 8);
  restCarouselCount = best.length;
  sec.classList.toggle('hidden', !best.length);
  if (!best.length) { stopRestCarouselAuto(); return; }
  if (restCarouselIdx >= best.length) restCarouselIdx = 0;

  const wantNV = BK.world === 'nonveg';
  if ($('restCarouselTitle')) $('restCarouselTitle').textContent = `🔥 Bestselling Specials at ${r.name}`;
  if ($('restCarouselAutoBadge')) {
    $('restCarouselAutoBadge').className = `px-2 py-0.5 rounded-full text-[9.5px] font-extrabold shrink-0 ${wantNV ? 'bg-rose-100 text-[#B91C22]' : 'bg-emerald-100 text-[#0B6631]'}`;
  }
  track.innerHTML = best.map((p) => {
    const v = defaultVariant(p); const d = pct(v); const qty = cartQtyFor(p.id);
    const isNV = isNonVegFood(p); const useCrimson = wantNV || isNV;
    const fBadge = isNV
      ? '<span class="w-3.5 h-3.5 rounded-[3px] bg-white border-2 border-rose-600 flex items-center justify-center shrink-0"><span class="w-0 h-0 border-l-[3.5px] border-r-[3.5px] border-b-[6px] border-l-transparent border-r-transparent border-b-rose-600"></span></span>'
      : (wantNV
        ? '<span class="px-1 py-0.2 rounded bg-amber-50 border border-amber-400 text-amber-950 text-[8px] font-extrabold">VEG</span>'
        : '<span class="w-3.5 h-3.5 rounded-[3px] bg-white border-2 border-bhookzy-veg flex items-center justify-center shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-bhookzy-veg"></span></span>');
    return `<div class="w-full basis-full shrink-0 snap-center rounded-2xl border border-bhookzy-border bg-[#FAF8F5] overflow-hidden grid grid-cols-1 sm:grid-cols-12 shadow-2xs">
      <button type="button" data-act="custom" data-id="${p.id}" class="relative h-44 sm:h-52 sm:col-span-6 w-full overflow-hidden bg-orange-50 text-left block group">
        <img src="${esc(BK.img(p.image_url, 800))}" alt="${esc(p.name)}" width="640" height="360" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
        <span class="hidden sm:block absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent"></span>
        <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-amber-100/95 border border-amber-300 text-amber-950 text-[10px] font-extrabold shadow-xs">★ Bestseller</span>
        ${d > 0 ? `<span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-bhookzy-crimson text-white text-[10px] font-extrabold shadow-xs">${d}% OFF</span>` : ''}
      </button>
      <div class="p-3.5 sm:p-4 sm:col-span-6 flex flex-col justify-between gap-2.5 bg-white">
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">${fBadge}<span class="text-[11px] font-extrabold text-gray-500 truncate">${esc(p.cat ? p.cat.name : '')}</span></div>
            <button type="button" data-act="dishrev" data-id="${p.id}" class="shrink-0 px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-[10px] font-extrabold">⭐ Rating &amp; Reviews</button>
          </div>
          <button type="button" data-act="custom" data-id="${p.id}" class="text-left font-display text-base sm:text-lg font-extrabold text-bhookzy-charcoal line-clamp-2 hover:text-bhookzy-crimson leading-snug">${esc(p.name)}</button>
          ${p.description ? `<p class="text-[11.5px] text-gray-500 line-clamp-2 leading-relaxed">${esc(p.description)}</p>` : ''}
        </div>
        <div class="flex items-center justify-between gap-3 pt-2.5 border-t border-bhookzy-border/70">
          <div class="flex items-baseline gap-1.5">
            <span class="font-display text-lg sm:text-xl font-extrabold text-bhookzy-charcoal">${inr(v.price)}</span>
            ${d > 0 ? `<span class="text-xs text-gray-400 line-through font-semibold">${inr(v.mrp)}</span>` : ''}
          </div>
          <span data-carousel-ctrl="${p.id}">
            ${qty === 0
              ? `<button type="button" data-act="quickadd" data-id="${p.id}" class="px-4 py-2 rounded-xl ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} hover:brightness-110 text-white text-xs font-extrabold shadow-xs">${t('add_btn')}</button>`
              : `<span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white text-xs font-extrabold shadow-xs"><button type="button" data-act="dec" data-id="${p.id}" class="px-1">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${p.id}" class="px-1">+</button></span>`}
          </span>
        </div>
      </div>
    </div>`;
  }).join('');

  dots.innerHTML = best.map((_, i) => `<button type="button" onclick="BK.goRestCarousel(${i})" aria-label="Slide ${i + 1}" class="h-1.5 rounded-full transition-all w-1.5 bg-gray-300"></button>`).join('');
  updateRestCarouselDots();
  track.scrollLeft = restCarouselIdx * track.clientWidth;
  if (!track.dataset.boundPause) {
    track.dataset.boundPause = '1';
    track.addEventListener('mouseenter', () => { restCarouselPaused = true; });
    track.addEventListener('mouseleave', () => { restCarouselPaused = false; });
    track.addEventListener('touchstart', () => { restCarouselPaused = true; }, { passive: true });
    track.addEventListener('touchend', () => { setTimeout(() => { restCarouselPaused = false; }, 2000); }, { passive: true });
    let scrollSyncT = null;
    track.addEventListener('scroll', () => {
      clearTimeout(scrollSyncT);
      scrollSyncT = setTimeout(() => {
        if (!track.clientWidth || !restCarouselCount) return;
        const i = Math.round(track.scrollLeft / track.clientWidth);
        if (i >= 0 && i < restCarouselCount && i !== restCarouselIdx) {
          restCarouselIdx = i;
          updateRestCarouselDots();
        }
      }, 90);
    }, { passive: true });
  }
  startRestCarouselAuto();
}

BK.refreshRestCarousel = () => {
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  if (!r || S.restTab === 'reviews') return;
  const wantNV = BK.world === 'nonveg';
  document.querySelectorAll('[data-carousel-ctrl]').forEach((el) => {
    const pid = Number(el.dataset.carouselCtrl);
    const p = BK.idx.p.get(pid); if (!p) return;
    const qty = cartQtyFor(pid);
    const useCrimson = wantNV || isNonVegFood(p);
    el.innerHTML = qty === 0
      ? `<button type="button" data-act="quickadd" data-id="${pid}" class="px-4 py-2 rounded-xl ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} hover:brightness-110 text-white text-xs font-extrabold shadow-xs">${t('add_btn')}</button>`
      : `<span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white text-xs font-extrabold shadow-xs"><button type="button" data-act="dec" data-id="${pid}" class="px-1">−</button><span>${qty}</span><button type="button" data-act="quickadd" data-id="${pid}" class="px-1">+</button></span>`;
  });
};

function renderRestaurantExtras(r, worldProds) {
  const extras = $('restaurantPageExtras');
  const foot = $('restaurantPageFooterCard');
  const wantNV = BK.world === 'nonveg';
  if (extras) extras.classList.toggle('hidden', !r || S.restTab === 'reviews');
  if (foot) {
    foot.classList.toggle('hidden', !r);
    if (r) {
      foot.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="font-display text-sm font-extrabold text-bhookzy-charcoal">🏪 About ${esc(r.name)}</h3>
            <p class="text-[11px] text-gray-500">${esc(r.description || r.cuisine_text || '')}</p>
          </div>
          <button type="button" onclick="BK.setRestTab('reviews')" class="px-3 py-1.5 rounded-xl ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white text-[11px] font-extrabold">⭐ Kitchen Reviews</button>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-gray-600 pt-1 border-t border-bhookzy-border/60">
          ${r.address ? `<span>📍 ${esc(r.address)}</span>` : ''}
          ${r.hours_text ? `<span>🕒 ${esc(r.hours_text)}</span>` : ''}
          ${(r.contact_numbers || []).map((n) => `<a href="tel:${esc(n)}" class="font-bold text-bhookzy-charcoal hover:text-bhookzy-crimson">📞 ${esc(n)}</a>`).join('')}
          ${r.maps_url ? `<a href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer" class="font-extrabold text-bhookzy-crimson hover:underline ml-auto">🗺️ Open in Google Maps ↗</a>` : ''}
        </div>`;
    }
  }
  if (!r || S.restTab === 'reviews') { stopRestCarouselAuto(); return; }

  const inp = $('restInlineSearchInput');
  if (inp) {
    inp.placeholder = `Search dishes in ${r.name}...`;
    if (inp.value !== S.q) inp.value = S.q;
  }
  if ($('restInlineClearBtn')) $('restInlineClearBtn').classList.toggle('hidden', !S.q);
  if ($('restInlineSort') && $('restInlineSort').value !== S.sort) $('restInlineSort').value = S.sort;
  document.querySelectorAll('[data-restchip]').forEach((b) => {
    const k = b.dataset.restchip;
    const on = k === 'no_og' ? S.dietary === 'no_og' : !!S[k];
    b.className = `shrink-0 px-2.5 py-1 rounded-xl border text-[11px] transition-all ${on ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal font-extrabold' : 'border-bhookzy-border bg-white text-gray-700 font-bold hover:border-bhookzy-orange'}`;
    if (k === 'no_og') b.classList.toggle('hidden', wantNV);
  });
  const strip = $('restaurantOffersStrip');
  if (strip && BK.menu) {
    const cs = BK.menu.coupons || [];
    const z = curZone(); const thr = r.free_delivery_above || (z ? z.free_delivery_threshold : 149);
    strip.innerHTML = `<span class="shrink-0 px-2.5 py-1 rounded-xl ${wantNV ? 'bg-rose-50 border-rose-200 text-[#B91C22]' : 'bg-emerald-50 border-emerald-200 text-[#0B6631]'} border text-[11px] font-extrabold">🛵 Free Delivery ₹${thr}+</span>`
      + cs.map((c) => `<button type="button" data-act="coupon" data-code="${esc(c.code)}" class="shrink-0 px-2.5 py-1 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-extrabold">🎟️ ${esc(c.code)}: ${couponLabel(c)}</button>`).join('');
  }
  renderRestaurantCarousel(r, worldProds);
}

function syncRestaurantPageChrome(r) {
  const inRest = Boolean(r);
  const sc = (BK.menu && BK.menu.settings && BK.menu.settings.site_controls) || {};
  const homeDishesOn = !inRest && Boolean(sc.home_show_dishes);
  const searchingHome = !inRest && (Boolean(S.q) || homeDishesOn);
  const showHero = !inRest && sc.show_hero_banner !== false;
  const showQA = !inRest && sc.show_quick_actions !== false;
  const showTrust = !inRest && sc.show_trust_section !== false;
  if ($('heroBannerCard')) $('heroBannerCard').classList.toggle('hidden', !showHero);
  if ($('homeQuickActions')) $('homeQuickActions').classList.toggle('hidden', !showQA);
  if ($('homeTrustSection')) $('homeTrustSection').classList.toggle('hidden', !showTrust);
  ['flashFeastSection', 'restaurantsSection', 'promoBanner'].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', inRest);
  });
  // First page hides category dish grid & deals grid unless Admin explicitly enables home_show_dishes / show_deals_section
  if ($('homeCategoryFilterCard')) $('homeCategoryFilterCard').classList.toggle('hidden', !homeDishesOn);
  if ($('dealsSection')) $('dealsSection').classList.toggle('hidden', !(!inRest && sc.show_deals_section));
  if ($('menuSectionAnchor')) $('menuSectionAnchor').classList.toggle('hidden', !searchingHome);
  if (!inRest && BK.menu) {
    renderBrand();
    if (BK.renderFlashFeast) BK.renderFlashFeast();
  }
}

function renderRestaurantBar() {
  const bar = $('restaurantBar'); const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  const wantNV = BK.world === 'nonveg';
  syncRestaurantPageChrome(r);
  bar.classList.toggle('hidden', !r);
  if (!r) { renderRestaurantExtras(null, []); renderRestaurantReviewsPanel(null); return; }
  bar.className = `rounded-3xl bg-white border-2 ${wantNV ? 'border-rose-200' : 'border-emerald-200'} overflow-hidden shadow-lux-card`;
  const worldProds = BK.menu.products.filter((p) => p.restaurant_id === r.id && isDishInWorld(p));
  const counts = new Map(); worldProds.forEach((p) => counts.set(p.category_id, (counts.get(p.category_id) || 0) + 1));
  const totalInRest = worldProds.length;
  const dealCount = worldProds.filter((p) => p.is_featured || p.variants.some((v) => v.mrp > v.price)).length;
  const revs = restReviewsFor(r.id);

  const heroDish = worldProds.find((p) => p.is_featured && p.image_url) || worldProds.find((p) => p.is_bestseller && p.image_url) || worldProds[0];
  if ($('restHeroCoverImg')) $('restHeroCoverImg').src = BK.img(r.cover_url || (heroDish && heroDish.image_url) || r.logo_url, 900);
  if ($('restHeroLogoImg')) $('restHeroLogoImg').src = BK.img(r.logo_url, 160);
  if ($('restHeroDesc')) $('restHeroDesc').textContent = r.cuisine_text || r.description || (wantNV ? 'Fresh Non-Veg Kitchen' : '100% Pure Veg Kitchen');
  $('restaurantBarTitle').textContent = r.name;
  $('restaurantBarBadge').textContent = r.food_scope === 'non_veg' ? '🍗 NON-VEG KITCHEN' : r.food_scope === 'both' ? '🌿🍗 VEG & NON-VEG' : '🌿 PURE VEG';
  $('restaurantBarBadge').className = `px-2.5 py-0.5 rounded-full text-white text-[10px] font-extrabold tracking-wide shadow-sm ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'}`;
  if ($('restaurantBarStatusPill')) {
    $('restaurantBarStatusPill').textContent = r.orderable ? t('open_badge') : t('closed_badge');
    $('restaurantBarStatusPill').className = `px-2 py-0.5 rounded-md text-[10px] font-extrabold text-white shadow-sm shrink-0 ${r.orderable ? (wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]') : 'bg-gray-500'}`;
  }
  const sc = (BK.menu.settings && BK.menu.settings.site_controls) || {};
  const upfront = !!sc.show_upfront_ratings;
  if ($('restaurantBarRatingPill')) {
    $('restaurantBarRatingPill').textContent = upfront && r.rating ? `★ ${Number(r.rating).toFixed(1)}` : '⭐ Rating';
    $('restaurantBarRatingPill').className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-white font-extrabold text-xs shadow-md ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'}`;
  }
  if ($('restaurantBarRevCount')) $('restaurantBarRevCount').textContent = upfront ? `${revs.length} reviews` : 'Tap to view reviews';
  $('restaurantBarMeta').textContent = [r.area || r.address, r.est_delivery_min ? `🕒 ${r.est_delivery_min}–${r.est_delivery_max || r.est_delivery_min + 5} mins` : '', r.min_order_value ? `Min order ${inr(r.min_order_value)}` : '', r.delivery_charge != null ? `Delivery ${r.delivery_charge ? inr(r.delivery_charge) : 'FREE'}` : ''].filter(Boolean).join(' • ');
  if ($('restHeroQuickLinks')) {
    $('restHeroQuickLinks').innerHTML = [
      r.maps_url ? `<a href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer" class="text-bhookzy-crimson hover:underline">🗺️ Map</a>` : '',
      r.phone ? `<a href="tel:${esc(r.phone)}" class="text-bhookzy-charcoal hover:text-bhookzy-crimson">📞 Call</a>` : '',
    ].filter(Boolean).join('');
  }
  const notice = $('restaurantBarNotice');
  if (notice) {
    notice.textContent = !r.orderable && r.blocked_reason ? `⚠️ ${r.blocked_reason}` : '';
    notice.classList.toggle('hidden', !(!r.orderable && r.blocked_reason));
  }
  const tabsEl = $('restaurantModeTabs');
  if (tabsEl) {
    const activeBorder = wantNV ? 'border-[#B91C22] text-[#B91C22]' : 'border-[#0B6631] text-[#0B6631]';
    const tabList = [['dishes', `🍽️ All Dishes (${totalInRest})`], ['deals', `🔥 Combos & Deals (${dealCount})`], ['reviews', '⭐ Rating & Reviews']];
    tabsEl.innerHTML = tabList.map(([k, lbl]) => `<button type="button" data-act="resttab" data-tab="${k}" class="pb-2 border-b-2 transition-all whitespace-nowrap ${S.restTab === k ? activeBorder : 'border-transparent text-gray-500 hover:text-bhookzy-charcoal'}">${lbl}</button>`).join('');
  }
  const cats = BK.menu.categories.filter((c) => c.restaurant_id === r.id);
  const pills = [{ name: 'All', n: totalInRest }, ...cats.filter((c) => counts.get(c.id)).map((c) => ({ name: c.name, n: counts.get(c.id) }))];
  const subPills = $('restaurantSubPills');
  subPills.classList.toggle('hidden', S.restTab === 'reviews');
  subPills.innerHTML = pills.map((p) => `<button type="button" data-act="cat" data-name="${esc(p.name)}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold transition-all ${S.category === p.name ? `${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white shadow-2xs` : 'bg-[#FAF8F5] text-gray-700 border border-bhookzy-border hover:bg-gray-50'}">${p.name === 'All' ? 'All' : esc(p.name)} (${p.n})</button>`).join('');
  renderRestaurantExtras(r, worldProds);
  renderRestaurantReviewsPanel(r);
}

/* ================= dish cards & grid ================= */
function dishCard(p) {
  const v = cardVariant(p); const d = pct(v); const qty = cartQtyFor(p.id); const out = !p.available;
  const feat = p.rest && p.rest.is_featured; const isFav = favSet.has(p.id); const isNV = isNonVegFood(p);
  const wantNV = BK.world === 'nonveg'; const useCrimson = wantNV || isNV;
  const fIcon = isNV
    ? '<span class="w-4 h-4 rounded-[4px] bg-white/95 border-2 border-rose-600 flex items-center justify-center shadow-2xs shrink-0" aria-label="Non-veg"><span class="w-0 h-0 border-l-[4px] border-r-[4px] border-b-[7px] border-l-transparent border-r-transparent border-b-rose-600"></span></span>'
    : (wantNV
      ? '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-400 text-amber-950 text-[8.5px] font-extrabold shadow-2xs shrink-0" aria-label="Veg dish"><span class="w-1.5 h-1.5 rounded-full bg-amber-600"></span>VEG</span>'
      : '<span class="w-4 h-4 rounded-[4px] bg-white/95 border-2 border-bhookzy-veg flex items-center justify-center shadow-2xs shrink-0" aria-label="Pure veg"><span class="w-1.5 h-1.5 rounded-full bg-bhookzy-veg"></span></span>');
  const portion = p.variants.length > 1
    ? `<div class="flex items-center gap-1.5 mt-1.5" role="radiogroup" aria-label="Portion">${p.variants.map((x) => `<button type="button" role="radio" aria-checked="${x.id === v.id}" data-act="cardvar" data-id="${p.id}" data-vid="${x.id}" class="px-2 py-0.5 rounded-md text-[10px] font-extrabold border transition-all ${x.id === v.id ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-[#FAF8F5] text-gray-600 border-bhookzy-border hover:border-bhookzy-orange'}">${esc(x.label.replace(/^(Half|Full)\s+/, '$1 '))}</button>`).join('')}</div>` : '';
  const control = out ? `<span class="px-2.5 py-1 rounded-lg bg-gray-100 text-gray-500 font-extrabold text-[10px]">${t('sold_out')}</span>` : `
    <button type="button" data-act="fav" data-id="${p.id}" title="${isFav ? 'Remove from Saved' : 'Save dish'}" aria-label="${isFav ? 'Unsave' : 'Save'} ${esc(p.name)}" aria-pressed="${isFav}" class="w-7 h-7 rounded-lg ${isFav ? 'bg-rose-50 text-bhookzy-crimson border-rose-200' : 'bg-[#FAF8F5] text-gray-500 border-bhookzy-border hover:text-bhookzy-crimson'} border flex items-center justify-center text-xs transition-all"><span aria-hidden="true">${isFav ? '❤️' : '🤍'}</span></button>
    <button type="button" data-act="custom" data-id="${p.id}" title="Customize" aria-label="Customize ${esc(p.name)}" class="w-7 h-7 rounded-lg bg-[#FAF8F5] hover:bg-orange-50 text-gray-600 hover:text-bhookzy-orange border border-bhookzy-border flex items-center justify-center text-xs font-extrabold transition-all"><span aria-hidden="true">⚙</span></button>
    ${qty === 0 ? `<button type="button" data-act="quickadd" data-id="${p.id}" aria-label="Add ${esc(p.name)}" class="px-2.5 sm:px-3 py-1 rounded-lg ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} hover:brightness-110 text-white font-extrabold text-[11px] tracking-wide shadow-2xs transition-all active:scale-95 whitespace-nowrap shrink-0">${t('add_btn')}</button>`
      : `<div class="inline-flex items-center gap-2 px-2 py-1 rounded-lg ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white font-extrabold text-[11px] shadow-2xs"><button type="button" data-act="dec" data-id="${p.id}" aria-label="Remove one ${esc(p.name)}" class="hover:opacity-75 px-1">−</button><span aria-live="polite">${qty}</span><button type="button" data-act="quickadd" data-id="${p.id}" aria-label="Add one more ${esc(p.name)}" class="hover:opacity-75 px-1">+</button></div>`}`;
  const dietTag = !isNV && S.dietary === 'no_og'
    ? `<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[9.5px] font-bold text-bhookzy-veg">${t('no_og_tag')}</span>`
    : (!isNV && S.dietary === 'with_og' ? `<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[9.5px] font-bold text-amber-900">${t('with_og_tag')}</span>` : '');
  return `<article data-card="${p.id}" class="dish-card group bg-white rounded-2xl border ${feat ? 'border-red-200/80' : 'border-bhookzy-border'} shadow-lux-card hover:shadow-lux-hover hover:-translate-y-0.5 hover:border-orange-300/80 overflow-hidden flex flex-row sm:flex-col justify-between transition-all duration-200 ${out ? 'opacity-60' : ''}">
    <button type="button" ${out ? 'disabled' : ''} data-act="custom" data-id="${p.id}" tabindex="-1" aria-hidden="true" class="relative w-24 sm:w-full min-h-[108px] sm:min-h-0 sm:h-[132px] shrink-0 overflow-hidden bg-orange-50 block">
      <img src="${esc(BK.img(p.image_url, 400))}" alt="" width="400" height="300" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300">
      <span class="hidden sm:block absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent"></span>
      ${p.is_bestseller ? '<span class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-100/95 border border-amber-300 text-amber-900 text-[9px] font-extrabold shadow-2xs">★ Bestseller</span>' : (feat ? `<span class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-red-600 text-white text-[8.5px] font-extrabold shadow-2xs">🔥 ${esc(p.rest.name)}</span>` : '')}
      ${d > 0 ? `<span class="hidden sm:inline-block absolute top-2 right-2 px-2 py-0.5 rounded-full bg-bhookzy-crimson text-white text-[9px] font-extrabold shadow-2xs">${d}% OFF</span>` : ''}
      <span class="hidden sm:flex absolute bottom-2 left-2 right-2 items-center justify-between">${fIcon}<span class="px-1.5 py-0.5 rounded-md bg-bhookzy-charcoal/85 text-amber-200 text-[9.5px] font-bold">${esc(p.cat ? p.cat.name : '')}</span></span>
    </button>
    <div class="flex-1 p-2.5 sm:p-3 flex flex-col justify-between min-w-0">
      <div>
        <div class="flex sm:hidden items-center gap-1.5 mb-1">${fIcon}<span class="text-[10px] font-extrabold text-gray-500 truncate">${esc(p.cat ? p.cat.name : '')}</span>${d > 0 ? `<span class="text-[10px] font-extrabold text-bhookzy-crimson shrink-0">• ${d}% OFF</span>` : ''}</div>
        <h3 class="font-display text-[13px] sm:text-sm font-extrabold text-bhookzy-charcoal leading-tight line-clamp-2"><button type="button" ${out ? 'disabled' : ''} data-act="custom" data-id="${p.id}" class="text-left group-hover:text-bhookzy-crimson transition-colors">${esc(p.name)}</button></h3>
        <div class="flex items-center justify-between gap-1.5 mt-1 flex-wrap">
          ${p.is_bestseller ? `<div class="flex items-center gap-1"><span class="w-7 h-1 rounded-full ${useCrimson ? 'bg-[#B91C22]' : 'bg-[#0B6631]'}"></span><span class="text-[9.5px] font-bold text-gray-500">Highly reordered</span></div>` : '<span></span>'}
          <button type="button" data-act="dishrev" data-id="${p.id}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-[9.5px] font-extrabold transition-all" aria-label="View ratings and reviews for ${esc(p.name)}">${(BK.menu?.settings?.site_controls?.show_upfront_ratings && p.rating_avg) ? `★ ${Number(p.rating_avg).toFixed(1)} • ` : '⭐ '}Rating &amp; Reviews</button>
        </div>
        <p class="text-[11px] text-gray-500 mt-0.5 line-clamp-1 leading-snug">${esc(p.description || '')}</p>
        ${dietTag}${portion}
      </div>
      <div class="pt-2 mt-1.5 border-t border-bhookzy-border/60 flex items-center justify-between gap-1.5">
        <div class="flex items-baseline gap-1"><span class="font-display text-sm sm:text-[15px] font-extrabold text-bhookzy-charcoal">${inr(v.price)}</span>${d > 0 ? `<span class="text-[10px] text-gray-400 line-through font-semibold">${inr(v.mrp)}</span>` : ''}</div>
        <div class="flex items-center gap-1 sm:gap-1.5">${control}</div>
      </div>
    </div></article>`;
}
function refreshCard(pid) {
  const old = document.querySelector(`[data-card="${pid}"]`); const p = BK.idx.p.get(Number(pid)); if (!old || !p) return;
  const a = document.activeElement; const key = a && a.dataset && a.dataset.act ? `[data-card="${pid}"] [data-act="${a.dataset.act}"]${a.dataset.vid ? `[data-vid="${a.dataset.vid}"]` : ''}` : null;
  old.outerHTML = dishCard(p);
  if (key) { const n = document.querySelector(key) || document.querySelector(`[data-card="${pid}"] [data-act="quickadd"]`); if (n) n.focus({ preventScroll: true }); }
}
BK.refreshCard = refreshCard;
BK.refreshAllCards = () => document.querySelectorAll('[data-card]').forEach((el) => refreshCard(el.dataset.card));

function renderGrid() {
  const grid = $('websiteMenuGrid'); const empty = $('emptyMenuState'); if (!BK.menu) return;
  const wantNV = BK.world === 'nonveg';
  const sc = (BK.menu.settings && BK.menu.settings.site_controls) || {};
  const searchingHome = !S.restaurantId && (Boolean(S.q) || Boolean(sc.home_show_dishes));
  if ($('menuSectionAnchor')) $('menuSectionAnchor').classList.toggle('hidden', !searchingHome);
  if ((!S.restaurantId && !searchingHome) || (S.restaurantId && S.restTab === 'reviews')) {
    grid.innerHTML = '';
    empty.classList.add('hidden');
    return;
  }
  const items = filtered();
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  const freshBadge = document.querySelector('#menuSectionAnchor span.rounded-full');
  if (freshBadge) {
    freshBadge.className = `hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${wantNV ? 'bg-rose-50 border-rose-200 text-[#B91C22]' : 'bg-emerald-50 border-emerald-200 text-[#0B6631]'}`;
    freshBadge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'}"></span> ${wantNV ? 'Fresh Non-Veg Kitchens' : 'Freshly Prepared'}`;
  }
  const title = S.q ? `Results for “${S.q}”` : r ? (S.category === 'All' ? `${r.name} Menu` : `${r.name} — ${S.category}`) : S.category === 'All' ? (wantNV ? 'All Non-Veg Delicacies' : 'All Pure Veg Delicacies') : S.category;
  $('activeCategoryHeading').textContent = `${title} (${items.length})`;
  [$('chip-no_og'), $('chip-with_og')].forEach((el) => { if (el) el.classList.toggle('hidden', wantNV); });
  $('resetFiltersBtn').classList.toggle('hidden', !(S.category !== 'All' || S.restaurantId || S.q || S.dietary !== 'all' || S.bestseller || S.under99 || S.halfFull || S.offers || S.saved || S.sort !== 'rec'));
  if ($('menuSortSelect') && $('menuSortSelect').value !== S.sort) $('menuSortSelect').value = S.sort;
  paintDietaryMode();
  [['bestseller', 'chip-bestseller'], ['under99', 'chip-under99'], ['halfFull', 'chip-halfFull'], ['offers', 'chip-offers'], ['saved', 'chip-saved']].forEach(([k, id]) => {
    const b = $(id); if (!b) return;
    b.setAttribute('aria-pressed', String(S[k]));
    b.classList.toggle('bg-bhookzy-charcoal', S[k]); b.classList.toggle('text-amber-300', S[k]); b.classList.toggle('border-bhookzy-charcoal', S[k]);
    b.classList.toggle('bg-white', !S[k]); b.classList.toggle('text-gray-700', !S[k]);
  });
  if (!items.length) {
    grid.innerHTML = '';
    if (wantNV && !BK.menu.products.some((p) => isDishInWorld(p, 'nonveg'))) {
      empty.classList.add('hidden');
      grid.innerHTML = `<div class="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-2.5">
        <div class="text-3xl">🍗</div>
        <h3 class="font-display text-base font-extrabold text-bhookzy-charcoal">Non-Veg World Ready — Add Non-Veg Dishes!</h3>
        <p class="text-xs text-gray-600 max-w-md mx-auto">No Non-Veg dishes have been published yet. Admin or Restaurant Partners can add Chicken, Mutton, Fish, Egg &amp; Biryani dishes from the Admin / Kitchen Portal and they will appear live here.</p>
        <button type="button" onclick="BK.setFoodWorld('veg')" class="px-5 py-2 rounded-full bg-[#0B6631] text-white text-xs font-extrabold shadow-xs">🌿 Switch Back to Veg World</button>
      </div>`;
      return;
    }
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  let blocks;
  const groupBy = (keyFn, headFn) => { const map = new Map(); items.forEach((p) => { const k = keyFn(p); if (!map.has(k)) map.set(k, []); map.get(k).push(p); }); return [...map.entries()].map(([k, arr]) => ({ head: headFn(k, arr), items: arr })); };
  if (S.restaurantId && S.category === 'All' && !S.q) blocks = groupBy((p) => p.category_id, (k, arr) => `${CAT_ICONS[arr[0].cat && arr[0].cat.name] || '🔥'} ${r.name.toUpperCase()} — ${(arr[0].cat ? arr[0].cat.name : '').toUpperCase()} (${arr.length})`);
  else if (!S.restaurantId && S.category !== 'All') blocks = groupBy((p) => p.restaurant_id, (k, arr) => `${arr[0].rest ? arr[0].rest.name.toUpperCase() : ''} — ${S.category.toUpperCase()} (${arr.length})`);
  else blocks = [{ head: null, items }];
  if (blocks.length === 1 && !blocks[0].head) blocks[0].plain = true;

  let budget = S.restaurantId ? 9999 : S.limit; let html = '';
  for (const b of blocks) {
    if (budget <= 0) break;
    const slice = b.items.slice(0, budget); budget -= slice.length;
    html += `<div class="space-y-2.5">${b.head ? `<div class="flex items-center justify-between px-3.5 py-2 rounded-xl ${wantNV ? 'bg-gradient-to-r from-[#7A0E12] to-[#B91C22]' : 'bg-gradient-to-r from-[#084C24] to-[#12733A]'} text-white shadow-2xs"><h2 class="text-xs font-extrabold tracking-wide">${esc(b.head)}</h2><span class="text-[10px] font-bold text-amber-200">${wantNV ? 'Fresh Non-Veg' : '100% Pure Veg'}</span></div>` : ''}<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">${slice.map(dishCard).join('')}</div></div>`;
  }
  if (!S.restaurantId && items.length > S.limit) html += `<div class="text-center pt-1"><button type="button" data-act="more" class="px-6 py-2.5 rounded-full bg-white border border-bhookzy-border hover:border-bhookzy-orange text-xs font-extrabold text-bhookzy-charcoal shadow-2xs">Show ${Math.min(PAGE_SIZE, items.length - S.limit)} more dishes <span class="text-gray-400">(${items.length - S.limit} left)</span></button></div>`;
  grid.innerHTML = html;
}
BK.actions.more = () => { S.limit += PAGE_SIZE; renderGrid(); };

function renderPublicReviews() {
  // Public reviews are hidden from the first page; opened only when clicking a restaurant's or dish's rating/reviews.
}

function renderAll() {
  renderBrand(); renderZones(); renderRestaurants(); renderDeals(); renderCoupons(); renderCategories(); renderRestaurantBar(); renderGrid(); renderQuickJump(); renderReviews && renderReviews(); BK.renderFlashFeast && BK.renderFlashFeast();
}
BK.renderAll = renderAll;
const rerender = () => { S.limit = PAGE_SIZE; renderRestaurants(); renderCategories(); renderRestaurantBar(); renderGrid(); };
const scrollMenu = () => { const el = $('menuSectionAnchor'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

/* ================= filter actions ================= */
function selectRestaurant(id, { scroll = true, tab = 'dishes', pushUrl = true } = {}) {
  const prevId = S.restaurantId;
  S.restaurantId = id ? Number(id) : null;
  S.restTab = tab;
  S.category = 'All';
  S.q = '';
  syncSearchBoxes();
  const r = S.restaurantId && BK.idx.r.get(S.restaurantId);
  if (pushUrl && window.history && history.pushState) {
    try {
      const u = new URL(location.href);
      if (r) u.searchParams.set('r', r.slug);
      else u.searchParams.delete('r');
      const nextHref = u.pathname + u.search;
      if (nextHref !== location.pathname + location.search && prevId !== S.restaurantId) {
        history.pushState({ restaurantId: S.restaurantId }, '', nextHref);
      }
    } catch (_) { /* ignore */ }
  }
  rerender();
  if (scroll) {
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
    $('menuScrollPane').scrollTo?.({ top: 0, behavior: 'smooth' });
  }
}
window.addEventListener('popstate', () => {
  if (!BK.menu) return;
  const slug = new URLSearchParams(location.search).get('r');
  const r = slug ? BK.menu.restaurants.find((x) => x.slug === slug) : null;
  selectRestaurant(r ? r.id : null, { scroll: true, pushUrl: false });
});
BK.setRestTab = (tab) => { S.restTab = ['dishes', 'deals', 'reviews'].includes(tab) ? tab : 'dishes'; S.limit = PAGE_SIZE; renderRestaurantBar(); renderGrid(); };
BK.actions.resttab = (el) => BK.setRestTab(el.dataset.tab);
BK.actions.restrev = (el) => selectRestaurant(el.dataset.id, { tab: 'reviews' });
BK.actions.dishrev = (el) => BK.openDishReviews && BK.openDishReviews(el.dataset.id);
function selectRestaurantBySlug(slug) { const r = BK.menu && BK.menu.restaurants.find((x) => x.slug === slug); if (r) selectRestaurant(r.id); else scrollToRestaurants(); }
function selectModeKitchen() { selectRestaurantBySlug(BK.world === 'nonveg' ? 'chicken-zaika' : 'bhookzy-kitchen'); }
function selectCategory(name) { S.category = name || 'All'; rerender(); if (!S.restaurantId) scrollMenu(); }
function scrollToRestaurants() {
  if (S.restaurantId) selectRestaurant(null, { scroll: false });
  const el = $('restaurantsSection');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function scrollToFlashFeast() { const el = $('flashFeastSection'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function openSavedFromMenu() { S.saved = true; S.limit = PAGE_SIZE; renderGrid(); scrollMenu(); }
function openAreaFromMenu() { window.scrollTo({ top: 0, behavior: 'smooth' }); const d = $('locationDropdown'); if (d && d.classList.contains('hidden')) toggleLocationDropdown(); }
function paintDietaryMode() {
  [['all', 'border-bhookzy-veg bg-emerald-50 text-bhookzy-veg font-extrabold'],
   ['no_og', 'border-emerald-600 bg-emerald-600 text-white font-extrabold shadow-xs'],
   ['with_og', 'border-bhookzy-orange bg-orange-50 text-bhookzy-crimson font-extrabold']].forEach(([k, activeCls]) => {
    const b = $(`diet-${k}`); if (!b) return;
    const on = S.dietary === k;
    b.setAttribute('aria-checked', String(on));
    b.className = `py-1.5 px-1.5 rounded-lg text-[10px] leading-tight border text-center transition-all ${on ? activeCls : 'border-bhookzy-border bg-white text-gray-700 font-bold hover:border-bhookzy-orange'}`;
  });
  [['no_og', 'chip-no_og', 'bg-emerald-600 text-white border-emerald-600'],
   ['with_og', 'chip-with_og', 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal']].forEach(([k, id, activeCls]) => {
    const c = $(id); if (!c) return;
    const on = S.dietary === k;
    c.setAttribute('aria-pressed', String(on));
    c.className = `shrink-0 px-2.5 py-1 rounded-xl border text-[11px] transition-all ${on ? activeCls + ' font-extrabold' : 'border-bhookzy-border bg-white font-bold text-gray-700 hover:border-bhookzy-orange'}`;
    if (BK.world === 'nonveg') c.classList.add('hidden');
  });
  const ban = $('dietaryNoticeBanner');
  if (ban) {
    if (S.dietary === 'no_og') { ban.textContent = t('diet_no_og_banner'); ban.classList.remove('hidden'); }
    else if (S.dietary === 'with_og') { ban.textContent = t('diet_with_og_banner'); ban.classList.remove('hidden'); }
    else ban.classList.add('hidden');
  }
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
  renderRestaurantBar();
  renderGrid();
}
function resetAllFilters() { Object.assign(S, { q: '', restaurantId: null, category: 'All', dietary: 'all', bestseller: false, under99: false, halfFull: false, offers: false, saved: false, sort: 'rec' }); BK.store.set(DIET_KEY, 'all'); syncSearchBoxes(); rerender(); }
function toggleQuickFilter(k) { S[k] = !S[k]; S.limit = PAGE_SIZE; renderRestaurantBar(); renderGrid(); }
function setMenuSort(v) { S.sort = v || 'rec'; S.limit = PAGE_SIZE; renderRestaurantBar(); renderGrid(); }
function goHome(e) { if (e) e.preventDefault(); const hadRest = !!S.restaurantId; resetAllFilters(); if (hadRest && window.history && history.pushState) { try { const u = new URL(location.href); u.searchParams.delete('r'); history.pushState({ restaurantId: null }, '', u.pathname + u.search); } catch (_) { /* ignore */ } } window.scrollTo({ top: 0, behavior: 'smooth' }); const p = $('menuScrollPane'); if (p && p.scrollTo) p.scrollTo({ top: 0, behavior: 'smooth' }); return false; }
BK.actions.rest = (el) => selectRestaurant(el.dataset.id);
BK.actions.cat = (el) => { selectCategory(el.dataset.name); closeQuick(); };
BK.actions.cardvar = (el) => { S.cardVariant[el.dataset.id] = Number(el.dataset.vid); refreshCard(el.dataset.id); };
BK.actions.fav = (el) => {
  const pid = Number(el.dataset.id);
  if (favSet.has(pid)) { favSet.delete(pid); showToast('Removed from Saved dishes'); }
  else { favSet.add(pid); showToast('Saved to Favorites ❤️'); }
  saveFavs();
  if (S.saved) renderGrid(); else refreshCard(pid);
};
BK.actions.retry = () => { BK.boot && BK.boot(); };

(() => {
  const hintsEn = [
    "Search for 'Malai Chaap', 'Kurkure Momos', or 'Biryani'…",
    "Search for 'Masala Dosa', 'Paneer Roll', or 'Pav Bhaji'…",
    "Search for 'Veg Burger', 'Chola Kulcha', or 'Cold Coffee'…",
    "Search for 'Tandoori Chaap', 'Cheese Fries', or 'Lassi'…",
  ];
  const hintsHi = [
    "खोजें: 'मलाई चाप', 'मोमोज़', या 'बिरयानी'…",
    "खोजें: 'मसाला डोसा', 'पनीर रोल', या 'पाव भाजी'…",
    "खोजें: 'वेज बर्गर', 'छोला कुलचा', या 'कोल्ड कॉफ़ी'…",
    "खोजें: 'तंदूरी चाप', 'लस्सी', या 'चाट'…",
  ];
  let idx = 0;
  setInterval(() => {
    if (BK.menu?.settings?.branding?.search_placeholder) return;
    idx = (idx + 1) % hintsEn.length;
    const list = BK.lang === 'hi' ? hintsHi : hintsEn;
    ['desktopSearchInput', 'mobileSearchInput'].forEach((id) => {
      const el = $(id);
      if (el && !el.value && document.activeElement !== el) el.placeholder = list[idx];
    });
  }, 3200);
})();

/* ---- search ---- */
function syncSearchBoxes() { ['desktopSearchInput', 'mobileSearchInput', 'restInlineSearchInput'].forEach((id) => { const el = $(id); if (el && el.value !== S.q) el.value = S.q; }); ['desktopClearBtn', 'mobileClearBtn', 'restInlineClearBtn'].forEach((id) => { const el = $(id); if (el) el.classList.toggle('hidden', !S.q); }); }
const runSearch = BK.debounce(() => { S.limit = PAGE_SIZE; renderGrid(); }, 140);
function syncSearchInputs(v) { S.q = String(v || '').slice(0, 60).trimStart(); syncSearchBoxes(); runSearch(); }
function clearSearchInputs() { S.q = ''; syncSearchBoxes(); S.limit = PAGE_SIZE; renderGrid(); }
function handleSearchSubmit(e) { e.preventDefault(); S.limit = PAGE_SIZE; renderGrid(); scrollMenu(); const a = document.activeElement; if (a && a.blur) a.blur(); }

/* ---- quick-jump directory ---- */
function renderQuickJump() {
  const box = $('quickJumpListContainer');
  if (!box) return;
  const m = BK.menu;
  const wantNV = BK.world === 'nonveg';
  box.innerHTML = m.restaurants.map((r) => {
    const cats = m.categories.filter((c) => c.restaurant_id === r.id && m.products.some((p) => p.category_id === c.id && isDishInWorld(p)));
    if (!cats.length) return '';
    return `<div class="sm:col-span-2 space-y-1.5"><button type="button" data-act="rest" data-id="${r.id}" data-close="1" class="w-full text-left flex items-center justify-between px-3 py-2 rounded-xl ${wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]'} text-white text-xs font-extrabold"><span>🏪 ${esc(r.name)}</span><span class="text-amber-200">View ➔</span></button>
      <div class="flex flex-wrap gap-1.5">${cats.map((c) => `<button type="button" data-act="jumpcat" data-rid="${r.id}" data-name="${esc(c.name)}" class="px-2.5 py-1 rounded-full bg-[#FAF8F5] border border-bhookzy-border text-[11px] font-bold text-gray-700 hover:border-bhookzy-orange">${esc(c.name)}</button>`).join('')}</div></div>`;
  }).filter(Boolean).join('');
}
function closeQuick() { closeModal('quickJumpMenuModal'); }
function toggleQuickJumpMenu() { const open = !$('quickJumpMenuModal').classList.contains('hidden'); open ? closeQuick() : openModal('quickJumpMenuModal'); }
BK.actions.jumpcat = (el) => { S.restaurantId = Number(el.dataset.rid); S.category = el.dataset.name; S.q = ''; syncSearchBoxes(); rerender(); closeQuick(); scrollMenu(); };
const _restAct = BK.actions.rest; BK.actions.rest = (el) => { _restAct(el); if (el.dataset.close) closeQuick(); };
