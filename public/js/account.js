/* Bhookzy storefront — Customer Auth Gate, Account Hub (Orders, Tracking, Reorder, Addresses, Profile), Reviews & Support. */
'use strict';

const STATUS_STYLE = {
  new: 'bg-amber-100 text-amber-900 border-amber-300',
  pending_confirmation: 'bg-amber-100 text-amber-900 border-amber-300',
  confirmed: 'bg-blue-100 text-blue-900 border-blue-300',
  preparing: 'bg-orange-100 text-orange-900 border-orange-300',
  ready_for_pickup: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  out_for_delivery: 'bg-violet-100 text-violet-900 border-violet-300',
  delivered: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  cancelled: 'bg-rose-100 text-rose-900 border-rose-300',
};
const PAY_STATUS = {
  pending: 'Pending',
  verification_pending: 'Verification Pending',
  verified: 'Verified',
  paid: 'Verified',
  failed: 'Failed',
  rejected: 'Rejected',
  refunded: 'Refunded',
};

let myOrders = [];
let tracked = null;
let pollTimer = null;
let guestTrackTimer = null;
let guestTrackDigest = '';
let ordersDigest = '';
let focusOrder = null;
let orderFilter = 'all';
let currentAccTab = 'orders';
let editAddrTag = 'Home';

/* =========================================================================
 * Auth Modal (Sign In / Sign Up — opened only on user click)
 * ========================================================================= */
async function loadAuthBranding() {
  if (BK.menu && BK.menu.settings) {
    const b = BK.menu.settings.business || {};
    const br = BK.menu.settings.branding || {};
    if ($('authBrandName')) $('authBrandName').textContent = b.name || 'Bhookzy';
    if ($('authBrandTagline')) $('authBrandTagline').textContent = b.tagline || '';
    if (br.logo_url && $('authBrandLogo')) $('authBrandLogo').src = br.logo_url;
    return;
  }
  try {
    const b = await BK.api('/auth/branding');
    if (b.business) {
      $('authBrandName').textContent = b.business.name || 'Bhookzy';
      $('authBrandTagline').textContent = b.business.tagline || '';
    }
    if (b.branding && b.branding.logo_url) $('authBrandLogo').src = b.branding.logo_url;
  } catch (_) { /* keep defaults */ }
}
BK.loadAuthBranding = loadAuthBranding;

function showAuthError(msg) {
  const box = $('authErrorBox');
  if (!box) return;
  box.textContent = msg || '';
  box.classList.toggle('hidden', !msg);
}

let curAuthTab = 'login';
function switchAuthTab(tab, focus = true) {
  curAuthTab = tab === 'signup' ? 'signup' : 'login';
  const isLogin = curAuthTab === 'login';
  const isSignup = curAuthTab === 'signup';
  showAuthError('');
  $('authLoginForm').classList.toggle('hidden', !isLogin);
  $('authSignupForm').classList.toggle('hidden', !isSignup);
  if ($('guestTrackDetails')) $('guestTrackDetails').classList.remove('hidden');
  $('authTabLogin').className = `py-2 rounded-xl text-xs transition-all ${isLogin ? 'bg-white text-bhookzy-crimson shadow-2xs font-extrabold' : 'text-gray-600 font-bold'}`;
  $('authTabSignup').className = `py-2 rounded-xl text-xs transition-all ${isSignup ? 'bg-white text-bhookzy-crimson shadow-2xs font-extrabold' : 'text-gray-600 font-bold'}`;
  $('authTabLogin').setAttribute('aria-selected', String(isLogin));
  $('authTabSignup').setAttribute('aria-selected', String(isSignup));
  if (focus) {
    setTimeout(() => {
      const targetId = isSignup ? 'signupNameInput' : 'loginIdentInput';
      const first = $(targetId);
      if (first) first.focus();
    }, 20);
  }
}

function togglePassVis(inputId, btn) {
  const el = $(inputId);
  if (!el) return;
  const show = el.type === 'password';
  el.type = show ? 'text' : 'password';
  if (btn) btn.textContent = show ? 'Hide' : 'Show';
}

function openAuthModal(tab = 'login', message = '') {
  switchAuthTab(tab, false);
  showAuthError(message || '');
  if ($('guestTrackResult')) $('guestTrackResult').classList.add('hidden');
  loadAuthBranding();
  openModal('authModal');
}
function closeAuthModal() {
  clearInterval(guestTrackTimer);
  guestTrackTimer = null;
  guestTrackDigest = '';
  closeModal('authModal');
}
function handleAccountHeaderClick() {
  if (BK.user) openCustomerAccountModal();
  else openAuthModal('login');
}

BK.onUnauthenticated = (msg) => {
  if (!BK.user) return;
  BK.user = null;
  BK.addresses = [];
  myOrders = [];
  closeCustomerAccountModal();
  renderAccountLabels();
  BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
  openAuthModal('login', msg || 'Your session has ended. Please sign in again.');
};

async function onCustomerAuthSuccess(user, message) {
  BK.user = user;
  closeAuthModal();
  if (BK.applyUserDefaultsToForm) BK.applyUserDefaultsToForm();
  if (BK.fillFormInputs) BK.fillFormInputs();
  renderAccountLabels();
  BK.syncAdminEntry && BK.syncAdminEntry();
  if (BK.refreshAddresses) await BK.refreshAddresses(true);
  BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
  if (BK.renderCart) BK.renderCart();
  if (window.scheduleQuote) scheduleQuote();
  showToast(message || `Welcome, ${user.full_name.split(/\s+/)[0]}!`);
  if (typeof BK.pendingCheckoutAction === 'function') {
    const next = BK.pendingCheckoutAction;
    BK.pendingCheckoutAction = null;
    next();
  }
}

async function handleAuthLogin(e) {
  e.preventDefault();
  showAuthError('');
  const identifier = $('loginIdentInput').value.trim();
  const password = $('loginPassInput').value;
  if (!identifier || !password) return showAuthError('Enter your email/mobile number and password.');
  const btn = $('loginSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Signing in…';
  try {
    const r = await BK.api('/auth/login', { method: 'POST', body: { identifier, password } });
    $('loginPassInput').value = '';
    await onCustomerAuthSuccess(r.user, `Welcome back, ${r.user.full_name.split(/\s+/)[0]}!`);
  } catch (err) {
    if ((err.status === 401 || err.status === 429) && identifier.includes('@')) {
      try {
        await BK.api('/admin/auth/login', { method: 'POST', body: { email: identifier, password } });
        $('loginPassInput').value = '';
        closeAuthModal();
        showToast('Signing in…');
        location.href = '/admin';
        return;
      } catch (admErr) {
        if (admErr.status === 429) return showAuthError(admErr.message);
      }
    }
    showAuthError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In ➔';
  }
}

async function handleAuthSignup(e) {
  e.preventDefault();
  showAuthError('');
  const full_name = $('signupNameInput').value.trim();
  const email = $('signupEmailInput').value.trim();
  const phone = BK.onlyDigits($('signupPhoneInput').value).slice(-10);
  const password = $('signupPassInput').value;
  const pass2 = $('signupPass2Input').value;
  if (full_name.length < 2) return showAuthError('Please enter your full name (at least 2 characters).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showAuthError('Please enter a valid email address.');
  if (!/^[6-9]\d{9}$/.test(phone)) return showAuthError('Enter a valid 10-digit Indian mobile number.');
  if (password.length < 8 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
    return showAuthError('Password must be at least 8 characters and include letters and a number.');
  }
  if (password !== pass2) return showAuthError('Passwords do not match.');

  const btn = $('signupSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Creating account…';
  try {
    const r = await BK.api('/auth/signup', { method: 'POST', body: { full_name, email, phone, password } });
    $('signupPassInput').value = '';
    $('signupPass2Input').value = '';
    await onCustomerAuthSuccess(r.user, `Welcome, ${r.user.full_name.split(/\s+/)[0]}!`);
  } catch (err) {
    showAuthError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create Account ➔';
  }
}

/* =========================================================================
 * Account Header Labels & Sign Out
 * ========================================================================= */
function renderAccountLabels() {
  const u = BK.user;
  const first = u && u.full_name ? u.full_name.trim().split(/\s+/)[0] : '';
  const signInLbl = BK.t ? BK.t('sign_in') : 'Sign In';
  const navAccLbl = BK.t ? BK.t('nav_account') : 'Sign In';
  $('headerLoginLabel').textContent = first ? first.slice(0, 12) : signInLbl;
  $('headerAvatarCircle').textContent = first ? first[0].toUpperCase() : '👤';
  $('bottomAccountLabel').textContent = first ? first.slice(0, 8) : navAccLbl;
  if ($('dirUserAvatar')) $('dirUserAvatar').textContent = first ? first[0].toUpperCase() : '👤';
  if ($('dirUserName')) $('dirUserName').textContent = u && u.full_name ? u.full_name : (BK.lang === 'hi' ? 'भूक्ज़ी गेस्ट' : 'Guest Foodie');
  if ($('dirUserActionLbl')) $('dirUserActionLbl').textContent = u ? (BK.lang === 'hi' ? 'प्रोफ़ाइल देखें / बदलें ▸' : 'Edit profile ▸') : (BK.lang === 'hi' ? 'लॉगिन / नया अकाउंट ▸' : 'Sign In / Create Account ▸');
  if ($('menuAuthBtn')) {
    const lbl = u ? (BK.lang === 'hi' ? 'लॉग आउट (Sign Out)' : 'Log out') : (BK.lang === 'hi' ? 'लॉगिन / नया अकाउंट' : 'Sign In / Create Account');
    const ico = u ? '🚪' : '👤';
    $('menuAuthBtn').innerHTML = `<span class="flex items-center gap-2.5 text-[13px] font-bold ${u ? 'text-[#E23744]' : 'text-gray-800'}"><span class="w-6 text-center">${ico}</span><span>${esc(lbl)}</span></span><span class="text-gray-400 text-base leading-none">›</span>`;
  }
  if ($('accHeaderName')) $('accHeaderName').textContent = u ? u.full_name : 'My Account';
  if ($('accHeaderSub')) $('accHeaderSub').textContent = u ? `${u.email} • +91 ${u.phone}` : '';
  if ($('accModalAvatar')) $('accModalAvatar').textContent = first ? first[0].toUpperCase() : '👤';
}
BK.renderAccountLabels = renderAccountLabels;

async function logoutCustomerAccount() {
  if (!(await BK.confirm({ title: 'Sign out?', text: 'You can keep browsing as a guest, or sign in again anytime.', ok: 'Sign Out' }))) return;
  try { await BK.api('/auth/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
  BK.user = null;
  BK.addresses = [];
  Object.assign(BK.form, { tag: 'Home', name: '', phone: '', house: '', landmark: '', instructions: '', selectedAddressId: null });
  myOrders = [];
  tracked = null;
  if (BK.S) { BK.S.deskStep = 1; BK.S.mobStep = 1; }
  closeCustomerAccountModal();
  if (BK.fillFormInputs) BK.fillFormInputs();
  renderAccountLabels();
  BK.renderCart && BK.renderCart();
  BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
  loadAuthBranding();
  showToast('Signed out');
}

/* =========================================================================
 * Account Hub Modal & Tabs
 * ========================================================================= */
function switchAccountTab(tab) {
  currentAccTab = ['orders', 'addresses', 'profile'].includes(tab) ? tab : 'orders';
  ['orders', 'addresses', 'profile'].forEach((t) => {
    const cap = t[0].toUpperCase() + t.slice(1);
    const active = t === currentAccTab;
    $(`accPanel${cap}`).classList.toggle('hidden', !active);
    const btn = $(`accTabBtn${cap}`);
    btn.className = `py-2 rounded-xl text-xs transition-all ${active ? 'bg-bhookzy-charcoal text-amber-300 font-extrabold' : 'bg-[#FAF8F5] text-gray-600 font-bold hover:text-bhookzy-crimson'}`;
    btn.setAttribute('aria-selected', String(active));
  });
  if (currentAccTab === 'orders') refreshMyOrders();
  else if (currentAccTab === 'addresses') refreshAddresses();
  else if (currentAccTab === 'profile') fillProfileForm();
}

function openCustomerAccountModal(tab = 'orders', focusId = null) {
  if (typeof tab === 'string' && /^BKZ-/.test(tab)) {
    focusId = tab;
    tab = 'orders';
  }
  if (!BK.user) {
    openAuthModal('login');
    const det = $('guestTrackDetails');
    if (det) det.open = true;
    if (typeof focusId === 'string' && /^BKZ-/.test(focusId) && $('guestTrackIdInput')) {
      $('guestTrackIdInput').value = focusId;
      if (BK.form && BK.form.phone && $('guestTrackPhoneInput')) $('guestTrackPhoneInput').value = BK.form.phone;
      if (BK.lastOrderToken) lookupGuestOrder({ order_id: focusId, token: BK.lastOrderToken });
    }
    return;
  }
  const singleProfileMode = tab === 'profile-only';
  if ($('accModalTabs')) $('accModalTabs').classList.toggle('hidden', singleProfileMode);
  focusOrder = typeof focusId === 'string' ? focusId : null;
  tracked = null;
  if ($('trackMsg')) $('trackMsg').classList.add('hidden');
  renderAccountLabels();
  if (singleProfileMode && $('accHeaderName')) $('accHeaderName').textContent = 'Edit Profile';
  openModal('customerAccountModal');
  switchAccountTab(singleProfileMode ? 'profile' : (tab || 'orders'));
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!document.hidden && currentAccTab === 'orders' && BK.user) refreshMyOrders(true);
  }, 8000);
}
function openEditProfilePage() { openCustomerAccountModal('profile-only'); }

function closeCustomerAccountModal() {
  clearInterval(pollTimer);
  ordersDigest = '';
  closeModal('customerAccountModal');
}
BK.modalClosers = Object.assign(BK.modalClosers || {}, { customerAccountModal: closeCustomerAccountModal, authModal: closeAuthModal });

function orderDigest(o) {
  if (!o) return '';
  const r = o.tracking_map && o.tracking_map.rider;
  return `${o.order_id}|${o.status}|${o.payment && o.payment.status}|${r ? `${r.lat || ''},${r.lng || ''},${r.updated_at || ''}` : ''}`;
}

async function lookupGuestOrder(payload, silent = false) {
  const box = $('guestTrackResult');
  if (!box) return;
  box.classList.remove('hidden');
  if (!silent) {
    box.innerHTML = '<p class="text-[11px] text-gray-500">Checking live order location…</p>';
    clearInterval(guestTrackTimer);
    guestTrackTimer = null;
    guestTrackDigest = '';
  }
  try {
    const r = await BK.api('/orders/track', { method: 'POST', body: payload });
    const d = orderDigest(r.order);
    if (!silent || d !== guestTrackDigest) {
      guestTrackDigest = d;
      box.innerHTML = orderCardHtml(r.order, true);
    }
    if (!silent && r.order && r.order.is_active) {
      guestTrackTimer = setInterval(() => {
        const modal = $('authModal');
        if (!document.hidden && modal && !modal.classList.contains('hidden')) lookupGuestOrder(payload, true);
      }, 8000);
    } else if (r.order && !r.order.is_active) {
      clearInterval(guestTrackTimer);
      guestTrackTimer = null;
    }
  } catch (er) {
    if (!silent) box.innerHTML = `<p class="text-[11px] font-bold text-rose-600">${esc(er.status === 404 ? 'No order found with those details.' : er.message)}</p>`;
  }
}

async function handleGuestTrackSubmit(e) {
  e.preventDefault();
  const id = $('guestTrackIdInput').value.trim().toUpperCase();
  const phone = BK.onlyDigits($('guestTrackPhoneInput').value).slice(-10);
  if (!/^BKZ-\d{6}$/.test(id)) return lookupGuestOrder({ order_id: id, phone });
  await lookupGuestOrder({ order_id: id, phone });
}

/* =========================================================================
 * Orders, Live Tracking & Reorder
 * ========================================================================= */
function liveMapSectionHtml(o, expanded) {
  if (o.status === 'cancelled' || (!o.is_active && !expanded)) return '';
  const stages = [
    ['new', 'Placed'],
    ['confirmed', 'Confirmed'],
    ['preparing', 'Preparing'],
    ['out_for_delivery', 'On the Way'],
    ['delivered', 'Delivered'],
  ];
  const orderFlow = ['new', 'pending_confirmation', 'confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery', 'delivered'];
  const curIdx = orderFlow.indexOf(o.status);
  const stageIdx = (k) => orderFlow.indexOf(k);
  const stepper = `<div class="grid grid-cols-5 gap-1 pt-1 pb-1.5">
    ${stages.map(([k, lbl]) => {
      const done = curIdx >= stageIdx(k);
      return `<div class="text-center">
        <div class="h-1.5 rounded-full ${done ? 'bg-bhookzy-veg' : 'bg-gray-200'}"></div>
        <span class="block text-[9.5px] mt-1 ${done ? 'font-extrabold text-bhookzy-charcoal' : 'font-semibold text-gray-400'}">${lbl}</span>
      </div>`;
    }).join('')}
  </div>`;

  const tm = o.tracking_map || {};
  const rest = tm.restaurant || { name: o.restaurant };
  const cust = tm.customer || o.address || {};
  const rider = tm.rider;
  const restQuery = rest.lat != null && rest.lng != null ? `${rest.lat},${rest.lng}` : `${rest.name || o.restaurant}, ${rest.address || rest.area || 'Ranchi'}`;
  const destQuery = cust.lat != null && cust.lng != null ? `${cust.lat},${cust.lng}` : `${cust.house || ''}, ${cust.area || ''}, Ranchi`;

  let badge = '';
  let embedUrl = '';
  let dirUrl = '';
  if (o.status === 'delivered') {
    badge = '✅ Order Delivered to your doorstep';
    embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(destQuery)}&z=15&output=embed`;
  } else if (rider && rider.lat != null && rider.lng != null) {
    badge = `🟢 Live GPS: ${esc(rider.first_name || 'Rider')}${rider.vehicle_type ? ` (${esc(rider.vehicle_type)})` : ''} • Updated ${esc(BK.fmtDate(rider.updated_at))}`;
    embedUrl = `https://maps.google.com/maps?q=${rider.lat},${rider.lng}&z=16&output=embed`;
    dirUrl = `https://www.google.com/maps/dir/?api=1&origin=${rider.lat},${rider.lng}&destination=${encodeURIComponent(destQuery)}`;
  } else {
    badge = o.status === 'out_for_delivery'
      ? '🛵 Rider is on the way (awaiting live GPS signal)'
      : o.status === 'preparing'
        ? `🍳 Preparing fresh at ${esc(rest.name || o.restaurant)}`
        : `📍 Kitchen: ${esc(rest.name || o.restaurant)}`;
    embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(restQuery)}&z=15&output=embed`;
    dirUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(restQuery)}&destination=${encodeURIComponent(destQuery)}`;
  }

  return `<div class="rounded-xl border border-bhookzy-border bg-[#FAF8F5] p-2.5 space-y-2">
    <div class="flex items-center justify-between gap-2 text-[10.5px] font-extrabold text-bhookzy-charcoal">
      <span>${badge}</span>
      ${o.is_active ? '<span class="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] shrink-0">● LIVE MAP</span>' : ''}
    </div>
    ${stepper}
    ${expanded || o.is_active ? `<div class="rounded-xl overflow-hidden border border-bhookzy-border bg-white">
      <iframe title="Live Google Map Order Tracking" src="${esc(embedUrl)}" class="w-full h-44 border-0" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
    </div>` : ''}
    ${dirUrl ? `<a href="${esc(dirUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-1 w-full py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold">🗺️ Open Live Route in Google Maps ↗</a>` : ''}
  </div>`;
}

function orderReviewSectionHtml(o) {
  if (o.status !== 'delivered') return '';
  if (o.review) {
    return `<div class="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 space-y-1 text-[11px]">
      <div class="flex items-center justify-between gap-2">
        <span class="font-extrabold text-bhookzy-charcoal">⭐ Your Review for ${esc(o.restaurant)}</span>
        <span class="text-amber-500 font-extrabold">${'★'.repeat(o.review.rating)}${'☆'.repeat(5 - o.review.rating)}</span>
      </div>
      ${o.review.comment ? `<p class="text-gray-700"><strong class="text-bhookzy-veg">App Review:</strong> ${esc(o.review.comment)}</p>` : ''}
      ${o.review.feedback_text ? `<p class="text-gray-600"><strong>Private Kitchen Feedback:</strong> ${esc(o.review.feedback_text)}</p>` : ''}
      ${o.review.partner_reply ? `<p class="text-bhookzy-charcoal bg-white border border-bhookzy-border rounded-lg px-2 py-1"><strong>🏬 ${esc(o.restaurant)} replied:</strong> ${esc(o.review.partner_reply)}</p>` : ''}
    </div>`;
  }
  return `<form onsubmit="return BK.submitOrderReview(event, '${esc(o.order_id)}')" class="rounded-xl border border-amber-300 bg-gradient-to-br from-amber-50/80 to-orange-50/50 p-2.5 space-y-2 text-[11px]" data-ordrev="${esc(o.order_id)}">
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <span class="font-extrabold text-bhookzy-charcoal">⭐ Order Delivered! Rate ${esc(o.restaurant)}</span>
      <div class="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="ordrevstar" data-v="${n}" class="px-1.5 py-0.5 rounded-md border text-[10.5px] font-extrabold ${n <= 5 ? 'bg-amber-400 border-amber-500 text-black' : 'bg-white border-bhookzy-border text-gray-500'}">${n}★</button>`).join('')}
      </div>
      <input type="hidden" name="rating" value="5">
    </div>
    <input type="text" name="comment" maxlength="500" placeholder="Public review (shown on Bhookzy app under ${esc(o.restaurant)})..." class="w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-[11px] font-semibold">
    <textarea name="feedback_text" rows="2" maxlength="600" placeholder="Private feedback for ${esc(o.restaurant)} owner (taste, packaging, suggestion)..." class="w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-[11px] font-semibold"></textarea>
    <button type="submit" class="w-full py-1.5 px-3 rounded-lg bg-bhookzy-charcoal text-amber-300 text-[11px] font-extrabold">Submit Review &amp; Kitchen Feedback</button>
  </form>`;
}

function orderCardHtml(o, expanded) {
  const st = STATUS_STYLE[o.status] || STATUS_STYLE.new;
  const items = o.items.map((i) => `<li>${i.qty}× ${esc(i.name)}${i.variant && i.variant !== 'Regular' ? ` (${esc(i.variant)})` : ''}${i.addons.length ? ` <span class="text-gray-400">+${esc(i.addons.join(', '))}</span>` : ''}</li>`).join('');
  const tl = (o.timeline || []).map((t, i, a) => `<li class="flex items-start gap-2"><span class="mt-1 w-2 h-2 rounded-full ${i === a.length - 1 ? (o.status === 'cancelled' ? 'bg-rose-500' : 'bg-bhookzy-veg') : 'bg-gray-300'} shrink-0"></span><span class="${i === a.length - 1 ? 'font-extrabold text-bhookzy-charcoal' : 'text-gray-500'}">${esc(t.label)} <span class="text-gray-400 font-semibold">• ${esc(BK.fmtDate(t.at))}</span></span></li>`).join('');
  const supNum = BK.menu && BK.menu.settings ? BK.menu.settings.whatsapp.support_number : '919110062453';
  return `<article class="p-3.5 rounded-2xl border border-bhookzy-border bg-white space-y-2 shadow-2xs" data-order="${esc(o.order_id)}">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <span class="font-display text-sm font-extrabold text-bhookzy-charcoal select-all">${esc(o.order_id)}</span>
        <span class="block text-[10.5px] text-gray-500">${esc(o.restaurant)} • ${esc(BK.fmtDate(o.created_at))}</span>
      </div>
      <span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold text-right shrink-0 ${st}">${esc(o.status_label)}</span>
    </div>
    <ul class="text-[11px] text-gray-700 space-y-0.5">${items}</ul>
    <div class="flex items-center justify-between text-[11px]">
      <span class="font-extrabold text-bhookzy-charcoal">${inr(o.bill.total)} <span class="font-semibold text-gray-500">• ${esc(o.payment.method_label)}</span></span>
      <span class="font-bold ${['paid', 'verified'].includes(o.payment.status) ? 'text-bhookzy-veg' : ['rejected', 'failed'].includes(o.payment.status) ? 'text-rose-600' : 'text-amber-700'}">${esc(PAY_STATUS[o.payment.status] || o.payment.status)}</span>
    </div>
    ${o.payment.reference ? `<p class="text-[10.5px] text-gray-600">Ref: <span class="font-bold">${esc(o.payment.reference)}</span></p>` : ''}
    ${o.payment.rejection_reason ? `<p class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">Payment rejected: ${esc(o.payment.rejection_reason)}</p>` : ''}
    ${o.address ? `<p class="text-[10.5px] text-gray-500 truncate">📍 ${esc(o.address.tag)}: ${esc(o.address.house)}, ${esc(o.address.area)}</p>` : ''}
    ${o.cancel_reason ? `<p class="text-[11px] font-bold text-rose-700">Reason: ${esc(o.cancel_reason)}</p>` : ''}
    ${o.awaiting_confirmation ? '<p class="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">Not confirmed yet. If you have not sent the WhatsApp message, tap “Send on WhatsApp”.</p>' : ''}
    ${liveMapSectionHtml(o, expanded)}
    ${orderReviewSectionHtml(o)}
    <details ${expanded ? 'open' : ''} class="text-[11px]">
      <summary class="cursor-pointer font-extrabold text-bhookzy-crimson">Order progress</summary>
      <ul class="mt-1.5 space-y-1">${tl}</ul>
    </details>
    <div class="flex flex-wrap gap-1.5 pt-0.5">
      ${o.awaiting_confirmation ? `<a href="${esc(o.whatsapp_url)}" target="_blank" rel="noopener noreferrer" class="flex-1 text-center py-1.5 px-2 rounded-lg bg-[#25D366] text-white text-[11px] font-extrabold">💬 Send on WhatsApp</a>` : `<a href="https://wa.me/${esc(supNum)}?text=${encodeURIComponent('Hi Bhookzy, about order ' + o.order_id)}" target="_blank" rel="noopener noreferrer" class="flex-1 text-center py-1.5 px-2 rounded-lg bg-gray-100 text-gray-700 text-[11px] font-extrabold">💬 Help</a>`}
      ${o.is_active && (!BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.allow_customer_cancel !== false) ? `<button type="button" data-act="custcancel" data-id="${esc(o.order_id)}" class="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-extrabold">Cancel</button>` : ''}
      <button type="button" data-act="reorder" data-id="${esc(o.order_id)}" class="px-3 py-1.5 rounded-lg bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-[11px] font-extrabold">🔄 Reorder</button>
    </div>
  </article>`;
}

function paintOrderFilters() {
  [['all', 'ordFilterAll'], ['active', 'ordFilterActive'], ['past', 'ordFilterPast']].forEach(([k, id]) => {
    const on = orderFilter === k;
    const b = $(id);
    if (!b) return;
    b.className = on
      ? 'px-2.5 py-1 rounded-full bg-bhookzy-charcoal text-amber-300 text-[11px] font-extrabold'
      : 'px-2.5 py-1 rounded-full bg-[#FAF8F5] border border-bhookzy-border text-gray-600 text-[11px] font-bold';
  });
}

function renderMyOrders() {
  paintOrderFilters();
  const box = $('customerOrdersHistoryList');
  if (!box) return;
  const list = [...(tracked ? [tracked] : []), ...myOrders.filter((o) => !tracked || o.order_id !== tracked.order_id)];
  if (!list.length) {
    const msg = orderFilter === 'active'
      ? 'No active orders right now.'
      : orderFilter === 'past'
        ? 'No past orders yet.'
        : 'No orders yet. Pick your favourite pure-veg dishes from the menu to place your first order!';
    box.innerHTML = `<div class="p-4 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border text-center text-xs text-gray-500">${esc(msg)}</div>`;
    return;
  }
  const activeOrders = list.filter((o) => o.is_active);
  const pastOrders = list.filter((o) => !o.is_active);
  let html = '';
  if (activeOrders.length && orderFilter === 'all') {
    html += `<div class="space-y-2"><h5 class="text-[10.5px] font-extrabold uppercase tracking-wider text-bhookzy-veg">🟢 Active Orders (${activeOrders.length})</h5>${activeOrders.map((o) => orderCardHtml(o, o.order_id === focusOrder || activeOrders.length === 1)).join('')}</div>`;
  }
  const rest = orderFilter === 'all' ? pastOrders : list;
  if (rest.length) {
    const heading = orderFilter === 'all' && activeOrders.length ? `<h5 class="text-[10.5px] font-extrabold uppercase tracking-wider text-gray-400 pt-1">Past Orders (${rest.length})</h5>` : '';
    html += `<div class="space-y-2">${heading}${rest.map((o) => orderCardHtml(o, o.order_id === focusOrder || list.length === 1)).join('')}</div>`;
  }
  box.innerHTML = html;
}

async function refreshMyOrders(silent) {
  if (!BK.user) return;
  try {
    const r = await BK.api(`/account/orders?filter=${encodeURIComponent(orderFilter)}`);
    const nextOrders = r.orders || [];
    const nextDigest = nextOrders.map(orderDigest).join(';') + '|' + (tracked ? orderDigest(tracked) : '');
    myOrders = nextOrders;
    if (tracked && myOrders.some((o) => o.order_id === tracked.order_id)) tracked = null;
    if (!silent || nextDigest !== ordersDigest) {
      ordersDigest = nextDigest;
      renderMyOrders();
    }
  } catch (e) {
    if (!silent) showToast(e.message);
  }
}
BK.refreshMyOrders = refreshMyOrders;
BK.actions.refreshorders = () => refreshMyOrders();
BK.actions.orderfilter = (el) => { orderFilter = el.dataset.v || 'all'; tracked = null; refreshMyOrders(); };

BK.actions.reorder = async (el) => {
  const code = el.dataset.id;
  if (!code) return;
  el.disabled = true;
  try {
    const data = await BK.api(`/account/orders/${encodeURIComponent(code)}/reorder`, { method: 'POST' });
    const ok = await BK.applyReorder(data);
    if (ok) closeCustomerAccountModal();
  } catch (e) {
    showToast(e.message, 3500);
  } finally {
    el.disabled = false;
  }
};

BK.actions.custcancel = async (el) => {
  const code = el.dataset.id;
  if (!code) return;
  const reason = prompt(`Why do you want to cancel order ${code}?`);
  if (!reason || reason.trim().length < 3) {
    if (reason !== null) showToast('Please enter at least 3 characters for cancel reason.', 3200);
    return;
  }
  el.disabled = true;
  try {
    let out;
    if (BK.user) {
      out = await BK.api(`/account/orders/${encodeURIComponent(code)}/cancel`, { method: 'POST', body: { reason: reason.trim() } });
      await refreshMyOrders(true);
    } else {
      out = await BK.api('/orders/track/cancel', {
        method: 'POST',
        body: { order_id: code, token: BK.lastOrderToken || undefined, phone: BK.form.phone || undefined, reason: reason.trim() },
      });
      if (out.order) { tracked = out.order; renderMyOrders(); }
    }
    if (BK.refreshFlashFeast) BK.refreshFlashFeast(true);
    showToast(`Order ${code} cancelled.`);
  } catch (e) {
    showToast(e.message || 'Could not cancel order', 3500);
    el.disabled = false;
  }
};

BK.actions.ordrevstar = (el) => {
  const form = el.closest('form');
  if (!form) return;
  const v = Number(el.dataset.v) || 5;
  const inp = form.querySelector('input[name="rating"]');
  if (inp) inp.value = String(v);
  form.querySelectorAll('[data-act="ordrevstar"]').forEach((b) => {
    const on = Number(b.dataset.v) <= v;
    b.className = `px-1.5 py-0.5 rounded-md border text-[10.5px] font-extrabold ${on ? 'bg-amber-400 border-amber-500 text-black' : 'bg-white border-bhookzy-border text-gray-500'}`;
  });
};

BK.submitOrderReview = async (e, orderCode) => {
  e.preventDefault();
  const form = e.target;
  const rating = Number(form.rating.value || 5);
  const comment = (form.comment.value || '').trim();
  const feedback_text = (form.feedback_text.value || '').trim();
  if (comment.length < 2 && feedback_text.length < 2) {
    showToast('Please write an app review or kitchen feedback first.');
    return false;
  }
  const btn = form.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    let out;
    if (BK.user) {
      out = await BK.api(`/account/orders/${encodeURIComponent(orderCode)}/review`, {
        method: 'POST',
        body: { rating, comment, feedback_text },
      });
    } else {
      out = await BK.api('/orders/track/review', {
        method: 'POST',
        body: {
          order_id: orderCode,
          token: BK.lastOrderToken || undefined,
          phone: BK.form.phone || (tracked && tracked.customer && tracked.customer.phone) || undefined,
          rating,
          comment,
          feedback_text,
        },
      });
    }
    const target = myOrders.find((x) => x.order_id === orderCode) || (tracked && tracked.order_id === orderCode ? tracked : null);
    if (target && out.review) target.review = out.review;
    renderMyOrders();
    if (BK.refreshMenu) BK.refreshMenu(true);
    showToast(out.published_to_app ? '⭐ Review published to app & feedback sent to kitchen!' : '💬 Feedback sent to restaurant kitchen!', 3800);
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast(err.message || 'Could not submit review', 3500);
  }
  return false;
};

async function handleTrackSubmit(e) {
  e.preventDefault();
  const msg = $('trackMsg');
  msg.classList.add('hidden');
  const id = $('trackIdInput').value.trim().toUpperCase();
  if (!/^BKZ-\d{6}$/.test(id)) {
    msg.textContent = 'Order ID looks like BKZ-123456';
    return msg.classList.remove('hidden');
  }
  try {
    const r = await BK.api('/orders/track', { method: 'POST', body: { order_id: id } });
    tracked = r.order;
    focusOrder = id;
    renderMyOrders();
    $('customerOrdersHistoryList').scrollIntoView({ block: 'nearest' });
  } catch (er) {
    msg.textContent = er.status === 404 ? 'We could not find an order with that ID on your account.' : er.message;
    msg.classList.remove('hidden');
  }
}

/* =========================================================================
 * Saved Delivery Addresses
 * ========================================================================= */
async function refreshAddresses(silent) {
  if (!BK.user) return;
  try {
    const r = await BK.api('/account/addresses');
    BK.addresses = r.addresses || [];
    if (!BK.form.house && BK.addresses.length) {
      const def = BK.addresses.find((a) => a.is_default) || BK.addresses[0];
      BK.applySavedAddress && BK.applySavedAddress(def);
    } else {
      BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
    }
    if (currentAccTab === 'addresses') renderAddressesList();
  } catch (e) {
    if (!silent) showToast(e.message);
  }
}
BK.refreshAddresses = refreshAddresses;

function paintEditAddrTags() {
  document.querySelectorAll('.edit-addr-tag').forEach((b) => {
    const on = b.dataset.tag === editAddrTag;
    b.className = `edit-addr-tag py-1.5 rounded-lg border text-[10.5px] font-bold ${on ? 'border-bhookzy-veg bg-emerald-50 text-bhookzy-veg' : 'border-bhookzy-border bg-white text-gray-700'}`;
  });
}
BK.actions.editaddrtag = (el) => { editAddrTag = el.dataset.tag || 'Home'; paintEditAddrTags(); };

function populateAddrZoneSelect(selectedId) {
  const sel = $('addrEditZone');
  if (!sel || !BK.menu) return;
  sel.innerHTML = BK.menu.zones.map((z) => `<option value="${z.id}">📍 ${esc(z.name)}</option>`).join('');
  if (selectedId && BK.menu.zones.some((z) => z.id === Number(selectedId))) sel.value = String(selectedId);
  onAddrEditZoneChange();
}

function onAddrEditZoneChange() {
  const sel = $('addrEditZone');
  const z = BK.menu && sel && BK.menu.zones.find((x) => x.id === Number(sel.value));
  const customInput = $('addrEditCustomArea');
  if (customInput) customInput.classList.toggle('hidden', !(z && z.is_custom_area));
}

function openAddressEditor(addr = null) {
  $('addrEditorMsg').classList.add('hidden');
  $('addrEditorForm').classList.remove('hidden');
  $('addrEditorTitle').textContent = addr ? 'Edit Delivery Address' : 'New Delivery Address';
  $('addrEditId').value = addr ? String(addr.id) : '';
  editAddrTag = addr ? addr.label : 'Home';
  paintEditAddrTags();
  $('addrEditName').value = addr ? addr.recipient_name : (BK.user ? BK.user.full_name : '');
  $('addrEditPhone').value = addr ? addr.phone : (BK.user ? BK.user.phone : '');
  $('addrEditHouse').value = addr ? addr.house : '';
  populateAddrZoneSelect(addr ? addr.zone_id : S.zoneId);
  $('addrEditCustomArea').value = addr ? (addr.custom_area || '') : '';
  $('addrEditLandmark').value = addr ? (addr.landmark || '') : '';
  $('addrEditInstr').value = addr ? (addr.instructions || '') : '';
  $('addrEditDefault').checked = addr ? !!addr.is_default : !BK.addresses.length;
}

function closeAddressEditor() {
  $('addrEditorForm').classList.add('hidden');
}

async function handleAddressSave(e) {
  e.preventDefault();
  const msg = $('addrEditorMsg');
  msg.classList.add('hidden');
  const id = $('addrEditId').value;
  const zoneId = Number($('addrEditZone').value) || null;
  const z = BK.menu && BK.menu.zones.find((x) => x.id === zoneId);
  const body = {
    label: editAddrTag,
    recipient_name: $('addrEditName').value.trim(),
    phone: BK.onlyDigits($('addrEditPhone').value).slice(-10),
    house: $('addrEditHouse').value.trim(),
    zone_id: zoneId,
    custom_area: z && z.is_custom_area ? $('addrEditCustomArea').value.trim() : '',
    landmark: $('addrEditLandmark').value.trim(),
    instructions: $('addrEditInstr').value.trim(),
    is_default: $('addrEditDefault').checked,
  };
  const btn = $('addrEditorSaveBtn');
  btn.disabled = true;
  try {
    if (id) await BK.api(`/account/addresses/${id}`, { method: 'PUT', body });
    else await BK.api('/account/addresses', { method: 'POST', body });
    closeAddressEditor();
    await refreshAddresses(true);
    showToast(id ? 'Address updated' : 'Address saved');
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

function renderAddressesList() {
  const box = $('savedAddressesList');
  if (!box) return;
  if (!BK.addresses.length) {
    box.innerHTML = '<div class="p-4 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border text-center text-xs text-gray-500">No saved delivery addresses yet. Add one for faster checkout!</div>';
    return;
  }
  box.innerHTML = BK.addresses.map((a) => {
    const area = a.zone_is_custom ? (a.custom_area || '') : (a.zone_name || '');
    return `<div class="p-3 rounded-2xl border ${a.is_default ? 'border-bhookzy-veg bg-emerald-50/40' : 'border-bhookzy-border bg-white'} space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="text-xs font-extrabold text-bhookzy-charcoal">${esc(a.label)}</span>
          ${a.is_default ? '<span class="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9.5px] font-extrabold">DEFAULT</span>' : ''}
        </div>
        <div class="flex items-center gap-1.5 text-[11px] font-bold shrink-0">
          ${!a.is_default ? `<button type="button" data-act="addrdefault" data-id="${a.id}" class="text-bhookzy-veg hover:underline">Set Default</button>` : ''}
          <button type="button" data-act="addredit" data-id="${a.id}" class="text-gray-600 hover:text-bhookzy-crimson">Edit</button>
          <button type="button" data-act="addrdel" data-id="${a.id}" class="text-rose-600 hover:underline">Delete</button>
        </div>
      </div>
      <p class="text-xs font-bold text-gray-800">${esc(a.recipient_name)} • +91 ${esc(a.phone)}</p>
      <p class="text-[11px] text-gray-600 leading-snug">${esc(a.house)}${area ? ', ' + esc(area) : ''}${a.landmark ? ' • ' + esc(a.landmark) : ''}</p>
      <button type="button" data-act="addruse" data-id="${a.id}" class="mt-1 px-3 py-1 rounded-lg bg-[#FAF8F5] border border-bhookzy-border hover:border-bhookzy-orange text-[11px] font-extrabold text-bhookzy-charcoal">Use for Next Order</button>
    </div>`;
  }).join('');
}

BK.actions.addredit = (el) => {
  const a = BK.addresses.find((x) => x.id === Number(el.dataset.id));
  if (a) openAddressEditor(a);
};
BK.actions.addrdefault = async (el) => {
  try {
    await BK.api(`/account/addresses/${el.dataset.id}/default`, { method: 'PATCH' });
    await refreshAddresses(true);
    showToast('Default address updated');
  } catch (e) { showToast(e.message); }
};
BK.actions.addrdel = async (el) => {
  if (!(await BK.confirm({ title: 'Delete this address?', text: 'This saved delivery address will be removed from your account.', ok: 'Delete' }))) return;
  try {
    await BK.api(`/account/addresses/${el.dataset.id}`, { method: 'DELETE' });
    if (BK.form.selectedAddressId === Number(el.dataset.id)) BK.form.selectedAddressId = null;
    await refreshAddresses(true);
    showToast('Address deleted');
  } catch (e) { showToast(e.message); }
};
BK.actions.addruse = (el) => {
  const a = BK.addresses.find((x) => x.id === Number(el.dataset.id));
  if (!a) return;
  BK.applySavedAddress(a);
  closeCustomerAccountModal();
  showToast(`Delivering to ${a.label}`);
};

/* =========================================================================
 * Profile & Security (Single Page: Details + Password + Address)
 * ========================================================================= */
let profAddrTag = 'Home';
function paintProfAddrTags() {
  document.querySelectorAll('.prof-addr-tag').forEach((b) => {
    const on = b.dataset.tag === profAddrTag;
    b.className = `prof-addr-tag py-1.5 rounded-lg border text-[10.5px] font-bold ${on ? 'border-bhookzy-veg bg-emerald-50 text-bhookzy-veg' : 'border-bhookzy-border bg-white text-gray-700'}`;
  });
}
BK.actions.profaddrtag = (el) => { profAddrTag = el.dataset.tag || 'Home'; paintProfAddrTags(); };

function populateProfZoneSelect(selectedId) {
  const sel = $('profAddrZone');
  if (!sel || !BK.menu) return;
  sel.innerHTML = BK.menu.zones.map((z) => `<option value="${z.id}">📍 ${esc(z.name)}</option>`).join('');
  if (selectedId && BK.menu.zones.some((z) => z.id === Number(selectedId))) sel.value = String(selectedId);
  onProfAddrZoneChange();
}
function onProfAddrZoneChange() {
  const sel = $('profAddrZone');
  const z = BK.menu && sel && BK.menu.zones.find((x) => x.id === Number(sel.value));
  if ($('profAddrCustomArea')) $('profAddrCustomArea').classList.toggle('hidden', !(z && z.is_custom_area));
}
function loadProfAddressIntoForm(a) {
  $('profAddrId').value = a ? String(a.id) : '';
  profAddrTag = a ? (a.label || 'Home') : 'Home';
  paintProfAddrTags();
  $('profAddrHouse').value = a ? (a.house || '') : '';
  populateProfZoneSelect(a ? a.zone_id : S.zoneId);
  $('profAddrCustomArea').value = a ? (a.custom_area || '') : '';
  $('profAddrLandmark').value = a ? (a.landmark || '') : '';
  setFormMsg('profAddrMsg', '', true);
}
function onProfileAddressSelect(val) {
  if (val === 'new') return loadProfAddressIntoForm(null);
  const a = (BK.addresses || []).find((x) => String(x.id) === String(val));
  loadProfAddressIntoForm(a || null);
}

async function handleProfileAddressSave(e) {
  e.preventDefault();
  setFormMsg('profAddrMsg', '', true);
  if (!BK.user) return;
  const id = $('profAddrId').value;
  const zoneId = Number($('profAddrZone').value) || null;
  const z = BK.menu && BK.menu.zones.find((x) => x.id === zoneId);
  const nameInput = $('profNameInput').value.trim() || BK.user.full_name;
  const phoneInput = BK.onlyDigits($('profPhoneInput').value || BK.user.phone || '').slice(-10);
  const body = {
    label: profAddrTag,
    recipient_name: nameInput,
    phone: /^[6-9]\d{9}$/.test(phoneInput) ? phoneInput : BK.user.phone,
    house: $('profAddrHouse').value.trim(),
    zone_id: zoneId,
    custom_area: z && z.is_custom_area ? $('profAddrCustomArea').value.trim() : '',
    landmark: $('profAddrLandmark').value.trim(),
    instructions: '',
    is_default: true,
  };
  const btn = $('profAddrSaveBtn');
  btn.disabled = true;
  try {
    if (id) await BK.api(`/account/addresses/${id}`, { method: 'PUT', body });
    else await BK.api('/account/addresses', { method: 'POST', body });
    await refreshAddresses(true);
    fillProfileAddressSection();
    setFormMsg('profAddrMsg', id ? 'Address updated successfully.' : 'Address saved successfully.', true);
    showToast('Address updated');
  } catch (err) {
    setFormMsg('profAddrMsg', err.message, false);
  } finally {
    btn.disabled = false;
  }
}

function fillProfileAddressSection() {
  const list = BK.addresses || [];
  const sel = $('profAddrSelect');
  const def = list.find((a) => a.is_default) || list[0] || null;
  if (sel) {
    if (list.length) {
      sel.innerHTML = list.map((a) => `<option value="${a.id}">${esc(a.label)}${a.is_default ? ' (Default)' : ''} — ${esc((a.house || '').slice(0, 22))}</option>`).join('') + '<option value="new">+ Add New Address</option>';
      sel.value = def ? String(def.id) : 'new';
      sel.classList.remove('hidden');
    } else {
      sel.classList.add('hidden');
    }
  }
  loadProfAddressIntoForm(def);
}

function fillProfileForm() {
  if (!BK.user) return;
  $('profNameInput').value = BK.user.full_name || '';
  $('profEmailInput').value = BK.user.email || '';
  $('profPhoneInput').value = BK.user.phone || '';
  $('profMsg').classList.add('hidden');
  $('passMsg').classList.add('hidden');
  fillProfileAddressSection();
  refreshAddresses(true).then(() => { if (currentAccTab === 'profile') fillProfileAddressSection(); });
}

function setFormMsg(id, text, ok) {
  const el = $(id);
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('hidden', !text);
  el.classList.toggle('text-bhookzy-veg', !!ok);
  el.classList.toggle('text-rose-600', !ok);
}

async function handleProfileSave(e) {
  e.preventDefault();
  setFormMsg('profMsg', '', true);
  const full_name = $('profNameInput').value.trim();
  const email = $('profEmailInput').value.trim();
  const phone = BK.onlyDigits($('profPhoneInput').value).slice(-10);
  const btn = $('profSaveBtn');
  btn.disabled = true;
  try {
    const r = await BK.api('/account/profile', { method: 'PATCH', body: { full_name, email, phone } });
    BK.user = r.user;
    renderAccountLabels();
    setFormMsg('profMsg', 'Profile updated successfully.', true);
    showToast('Profile saved');
  } catch (err) {
    setFormMsg('profMsg', err.message, false);
  } finally {
    btn.disabled = false;
  }
}

async function handlePasswordChange(e) {
  e.preventDefault();
  setFormMsg('passMsg', '', true);
  const current_password = $('curPassInput').value;
  const new_password = $('newPassInput').value;
  const new_password2 = $('newPass2Input').value;
  if (new_password !== new_password2) return setFormMsg('passMsg', 'New passwords do not match.', false);
  const btn = $('passSaveBtn');
  btn.disabled = true;
  try {
    await BK.api('/auth/change-password', { method: 'POST', body: { current_password, new_password } });
    $('changePassForm').reset();
    setFormMsg('passMsg', 'Password updated. Other devices have been signed out.', true);
    showToast('Password updated');
  } catch (err) {
    setFormMsg('passMsg', err.message, false);
  } finally {
    btn.disabled = false;
  }
}

/* =========================================================================
 * Reviews & Support
 * ========================================================================= */
let reviewStars = 5;
function populateReviewRestSelect() {
  const sel = $('revRestSelect');
  if (!sel || !BK.menu) return;
  const cur = sel.value;
  const rests = BK.menu.restaurants || [];
  sel.innerHTML = `<option value="">All Restaurants &amp; Hotels</option>${rests.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}`;
  if (cur && rests.some((r) => String(r.id) === String(cur))) sel.value = cur;
  else if (BK.S && BK.S.restaurantId) sel.value = String(BK.S.restaurantId);
}
function renderReviews() {
  const box = $('modalReviewsList');
  if (!box) return;
  const sel = $('revRestSelect');
  const rid = sel && sel.value ? Number(sel.value) : null;
  const all = BK.menu ? (BK.menu.reviews || []) : [];
  const list = rid ? all.filter((r) => Number(r.restaurant_id) === rid) : all;
  box.innerHTML = list.length ? list.map((r) => `<div class="p-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1"><div class="flex items-center justify-between gap-2 text-[11px]"><strong class="text-bhookzy-charcoal truncate">${esc(r.customer_name)}${r.is_verified_order ? ' <span class="text-[9.5px] font-bold text-bhookzy-veg">✓ Verified Order</span>' : ''}</strong><span class="text-amber-500 font-extrabold shrink-0" aria-label="${r.rating} stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span></div>${r.restaurant_name ? `<div class="text-[10px] font-bold text-gray-500">🏪 ${esc(r.restaurant_name)}</div>` : ''}<p class="text-[11px] text-gray-600 leading-snug">${esc(r.comment)}</p>${r.partner_reply ? `<p class="text-[10.5px] text-bhookzy-charcoal bg-white border border-bhookzy-border rounded-lg px-2 py-1"><strong>Reply:</strong> ${esc(r.partner_reply)}</p>` : ''}</div>`).join('') : '<p class="text-[11px] text-gray-500">No reviews for this kitchen yet — be the first to review!</p>';
}
function openReviewsSupportModal(restaurantId = null) {
  populateReviewRestSelect();
  if (restaurantId && $('revRestSelect')) $('revRestSelect').value = String(restaurantId);
  renderReviews();
  const revAllowed = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.allow_reviews_submission !== false;
  if ($('supportWriteReviewWrap')) $('supportWriteReviewWrap').classList.toggle('hidden', !revAllowed);
  if (BK.user) {
    if ($('revNameInput') && !$('revNameInput').value) $('revNameInput').value = BK.user.full_name || '';
    if ($('compNameInput') && !$('compNameInput').value) $('compNameInput').value = BK.user.full_name || '';
    if ($('compPhoneInput') && !$('compPhoneInput').value) $('compPhoneInput').value = BK.user.phone || '';
  }
  const st = $('compMsgStatus');
  if (st) { st.textContent = ''; st.classList.add('hidden'); }
  openModal('reviewsSupportModal');
}
BK.openReviewsForRestaurant = (restaurantId) => openReviewsSupportModal(restaurantId);
function closeReviewsSupportModal() { closeModal('reviewsSupportModal'); }
function selectReviewStars(n, btn) {
  reviewStars = n;
  document.querySelectorAll('.rev-star-btn').forEach((b) => {
    const on = b === btn;
    b.classList.toggle('bg-amber-400', on); b.classList.toggle('text-black', on);
    b.classList.toggle('bg-amber-100', !on); b.classList.toggle('text-amber-900', !on);
    b.setAttribute('aria-pressed', String(on));
  });
}
async function submitCustomerReview() {
  const name = $('revNameInput').value.trim();
  const comment = $('revTextInput').value.trim();
  const rid = $('revRestSelect') && $('revRestSelect').value ? Number($('revRestSelect').value) : null;
  if (name.length < 2 || comment.length < 3) return showToast('Please add your name and a short comment');
  const btn = event && event.target && event.target.closest ? event.target.closest('button') : null;
  if (btn) btn.disabled = true;
  try {
    const r = await BK.api('/reviews', { method: 'POST', body: { customer_name: name, rating: reviewStars, comment, restaurant_id: rid } });
    $('revNameInput').value = ''; $('revTextInput').value = '';
    showToast(r.message || 'Thank you! Your review will appear after approval.', 3600);
  } catch (e) { showToast(e.message); } finally { if (btn) btn.disabled = false; }
}
async function submitCustomerComplaint() {
  const name = $('compNameInput').value.trim();
  const phone = BK.onlyDigits($('compPhoneInput').value).slice(-10);
  const order_id = $('compOrderInput').value.trim();
  const message = $('compMsgInput').value.trim();
  const st = $('compMsgStatus');
  const showSt = (txt, ok) => {
    if (!st) return;
    st.textContent = txt;
    st.className = `text-[11px] font-bold ${ok ? 'text-bhookzy-veg' : 'text-rose-600'}`;
    st.classList.toggle('hidden', !txt);
  };
  showSt('', true);
  if (name.length < 2) { showSt('Please enter your full name.', false); return showToast('Please enter your full name'); }
  if (!/^[6-9]\d{9}$/.test(phone)) { showSt('Please enter a valid 10-digit mobile number.', false); return showToast('Enter a valid 10-digit mobile number'); }
  if (message.length < 3) { showSt('Please describe your concern or feedback.', false); return showToast('Please describe your concern'); }

  const btn = $('compSubmitBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying order mobile…'; }
  try {
    const r = await BK.api('/support/verify-complaint', {
      method: 'POST',
      body: { name, phone, order_id, message },
    });
    showSt(`✅ Verified order ${r.verified_order_code} — opening WhatsApp Support…`, true);
    const w = window.open(r.whatsapp_url, '_blank', 'noopener');
    if (!w) location.href = r.whatsapp_url;
    showToast('Verified! Opening Priority Support…');
  } catch (e) {
    if (e.code === 'AUTH_REQUIRED' || e.status === 401) {
      showSt('Please sign in with the account ID you ordered from.', false);
      if (window.openAuthModal) openAuthModal('login', 'Sign in with the account ID you placed your order from.');
    } else {
      showSt(e.message || 'Mobile number could not be verified against your account orders.', false);
    }
    showToast(e.message || 'Mobile verification failed', 3800);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Verify Order & Send Priority Complaint'; }
  }
}

/* =========================================================================
 * Dish & Restaurant Overall Rating/Reviews Modal (Click-triggered)
 * ========================================================================= */
let dishRevStars = 5;
function paintDishRevStars() {
  document.querySelectorAll('.dish-rev-star-btn').forEach((b) => {
    const on = Number(b.dataset.star) === dishRevStars;
    b.className = `dish-rev-star-btn px-2.5 py-1 rounded-lg text-xs font-extrabold border ${on ? 'bg-amber-400 border-amber-500 text-black' : 'bg-white border-bhookzy-border text-gray-700'}`;
    b.setAttribute('aria-pressed', String(on));
  });
}
BK.setDishRevStars = (n) => { dishRevStars = n; paintDishRevStars(); };

BK.openDishReviews = async (pid) => {
  const p = BK.idx.p.get(Number(pid));
  const r = p ? (p.rest || BK.idx.r.get(p.restaurant_id)) : null;
  const body = $('dishReviewModalBody');
  if (!p || !body) return;
  const wantNV = BK.world === 'nonveg';
  const accentBg = wantNV ? 'bg-[#B91C22]' : 'bg-[#0B6631]';
  dishRevStars = 5;
  body.innerHTML = `<div class="flex items-center justify-between border-b border-bhookzy-border pb-3">
    <div class="min-w-0">
      <h3 class="font-display text-base font-extrabold text-bhookzy-charcoal truncate">⭐ ${esc(p.name)}</h3>
      <p class="text-[11px] font-bold text-gray-500 truncate">From ${esc(r ? r.name : 'Kitchen')}</p>
    </div>
    <button type="button" onclick="closeModal('dishReviewModal')" class="w-8 h-8 rounded-full bg-[#FAF8F5] text-gray-600 font-bold text-xs shrink-0">✕</button>
  </div>
  <div class="py-6 text-center text-xs text-gray-500">Loading dish &amp; restaurant ratings…</div>`;
  openModal('dishReviewModal');

  let data = null;
  try {
    data = await BK.api(`/products/${p.id}/reviews`);
  } catch (_) {
    data = {
      product: { id: p.id, name: p.name, rating_avg: p.rating_avg || null, review_count: p.review_count || 0 },
      restaurant: { id: r ? r.id : null, name: r ? r.name : 'Kitchen', rating: (r && r.rating) || 4.5, review_count: (r && r.live_review_count) || 0 },
      dish_reviews: (BK.menu && BK.menu.reviews || []).filter((x) => Number(x.product_id) === p.id),
      restaurant_reviews: (BK.menu && BK.menu.reviews || []).filter((x) => r && Number(x.restaurant_id) === r.id),
    };
  }

  const dRevs = data.dish_reviews || [];
  const rRevs = data.restaurant_reviews || [];
  const restInfo = data.restaurant || { name: r ? r.name : 'Kitchen', rating: 4.5, review_count: 0 };
  const prodInfo = data.product || { rating_avg: null, review_count: 0 };
  const prefillName = BK.user ? BK.user.full_name : '';
  const revAllowed = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.allow_reviews_submission !== false;

  body.innerHTML = `
    <div class="flex items-start justify-between gap-2 border-b border-bhookzy-border pb-3">
      <div class="min-w-0">
        <h3 class="font-display text-base sm:text-lg font-extrabold text-bhookzy-charcoal leading-tight">${esc(p.name)}</h3>
        <p class="text-[11px] font-bold text-gray-500">🏪 ${esc(restInfo.name)} • Dish &amp; Overall Kitchen Ratings</p>
      </div>
      <button type="button" onclick="closeModal('dishReviewModal')" class="w-8 h-8 rounded-full bg-[#FAF8F5] text-gray-600 font-bold text-xs shrink-0">✕</button>
    </div>

    <div class="grid grid-cols-2 gap-2.5 text-xs">
      <div class="rounded-2xl border border-bhookzy-border bg-[#FAF8F5] p-3 space-y-1">
        <span class="text-[10px] font-extrabold uppercase text-gray-500 block">This Dish Rating</span>
        <div class="flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-lg ${accentBg} text-white font-extrabold text-sm">${prodInfo.rating_avg ? `★ ${Number(prodInfo.rating_avg).toFixed(1)}` : '★ New'}</span>
          <span class="text-[11px] font-bold text-gray-600">${prodInfo.review_count} review${prodInfo.review_count === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div class="rounded-2xl border border-bhookzy-border bg-[#FAF8F5] p-3 space-y-1">
        <span class="text-[10px] font-extrabold uppercase text-gray-500 block">${esc(restInfo.name)} Overall</span>
        <div class="flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-lg bg-amber-400 text-bhookzy-charcoal font-extrabold text-sm">★ ${Number(restInfo.rating || 4.5).toFixed(1)}</span>
          <span class="text-[11px] font-bold text-gray-600">${restInfo.review_count} review${restInfo.review_count === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-charcoal">🍽️ Reviews for ${esc(p.name)}</h4>
      ${dRevs.length ? `<div class="space-y-2 max-h-40 overflow-y-auto">${dRevs.map((rv) => `
        <div class="p-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1 text-xs">
          <div class="flex items-center justify-between"><strong class="text-bhookzy-charcoal">${esc(rv.customer_name)}</strong><span class="px-1.5 py-0.5 rounded ${accentBg} text-white text-[10px] font-extrabold">★ ${rv.rating}</span></div>
          <p class="text-[11px] text-gray-700">${esc(rv.comment)}</p>
          ${rv.partner_reply ? `<p class="text-[10.5px] bg-white border border-bhookzy-border rounded-lg px-2 py-1"><strong>Kitchen:</strong> ${esc(rv.partner_reply)}</p>` : ''}
        </div>`).join('')}</div>`
      : '<p class="text-[11px] text-gray-500 bg-[#FAF8F5] rounded-xl p-3 border border-bhookzy-border">No dish-specific reviews yet — rate it below!</p>'}
    </div>

    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h4 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-charcoal">🏪 Overall ${esc(restInfo.name)} Reviews</h4>
        ${restInfo.id ? `<button type="button" onclick="closeModal('dishReviewModal'); selectRestaurant(${restInfo.id}, { tab: 'reviews' })" class="text-[11px] font-extrabold text-bhookzy-crimson hover:underline">View All Kitchen Reviews ➔</button>` : ''}
      </div>
      ${rRevs.length ? `<div class="space-y-2 max-h-36 overflow-y-auto">${rRevs.slice(0, 4).map((rv) => `
        <div class="p-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1 text-xs">
          <div class="flex items-center justify-between"><strong class="text-bhookzy-charcoal">${esc(rv.customer_name)}${rv.product_name ? ` <span class="text-[10px] font-normal text-gray-500">• ${esc(rv.product_name)}</span>` : ''}</strong><span class="text-amber-500 font-extrabold">${'★'.repeat(rv.rating)}${'☆'.repeat(5 - rv.rating)}</span></div>
          <p class="text-[11px] text-gray-700">${esc(rv.comment)}</p>
        </div>`).join('')}</div>`
      : `<p class="text-[11px] text-gray-500">Overall Rating: <strong>★ ${Number(restInfo.rating || 4.5).toFixed(1)}</strong></p>`}
    </div>

    ${revAllowed ? `<form onsubmit="return BK.submitDishReview(event, ${p.id})" class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border space-y-2 text-xs">
      <div class="font-extrabold text-bhookzy-charcoal">✍️ Rate &amp; Review ${esc(p.name)}</div>
      <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Dish star rating">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" onclick="BK.setDishRevStars(${n})" data-star="${n}" aria-pressed="${n === 5}" class="dish-rev-star-btn px-2.5 py-1 rounded-lg text-xs font-extrabold border ${n === 5 ? 'bg-amber-400 border-amber-500 text-black' : 'bg-white border-bhookzy-border text-gray-700'}">${n} ★</button>`).join('')}
      </div>
      <input type="text" name="customer_name" required maxlength="80" value="${esc(prefillName)}" placeholder="Your Name & Area *" class="w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-xs font-semibold">
      <input type="text" name="comment" required minlength="3" maxlength="400" placeholder="How was ${esc(p.name)}?" class="w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-xs font-semibold">
      <button type="submit" class="w-full py-2 rounded-xl bg-bhookzy-charcoal text-amber-300 text-xs font-extrabold">Submit Dish Review</button>
    </form>` : ''}`;
};

BK.submitDishReview = async (e, pid) => {
  e.preventDefault();
  const f = e.target;
  const customer_name = (f.customer_name.value || '').trim();
  const comment = (f.comment.value || '').trim();
  if (customer_name.length < 2 || comment.length < 3) {
    showToast('Please enter your name and comment');
    return false;
  }
  const btn = f.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    const r = await BK.api('/reviews', { method: 'POST', body: { customer_name, rating: dishRevStars, comment, product_id: pid } });
    closeModal('dishReviewModal');
    showToast(r.message || 'Thank you! Your dish review will appear once approved.', 3600);
  } catch (err) {
    showToast(err.message || 'Could not submit review');
    if (btn) btn.disabled = false;
  }
  return false;
};

/* =========================================================================
 * Bottom Navigation
 * ========================================================================= */
function setBottomNavTab(tab) {
  ['home', 'restaurants', 'offers', 'orders', 'account'].forEach((t) => {
    const b = $(`bnav-${t}`);
    const on = t === tab;
    b.className = `flex flex-col items-center justify-center ${on ? 'text-bhookzy-crimson font-extrabold' : 'text-gray-500 font-bold'} text-[10px]`;
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
  if (tab === 'home') goHome();
  else if (tab === 'restaurants') scrollToRestaurants();
  else if (tab === 'offers') openOffersModal();
  else if (tab === 'orders') openCustomerAccountModal('orders');
  else if (BK.user) openCustomerAccountModal('profile');
  else openAuthModal('login');
}
