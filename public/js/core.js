/* Bhookzy storefront — core helpers (API client, storage, modals, toasts). Loaded first. */
'use strict';
const BK = (window.BK = { menu: null, user: null, addresses: [], S: {}, actions: {}, idx: { p: new Map(), r: new Map(), c: new Map(), v: new Map() } });
const $ = (id) => document.getElementById(id);
BK.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esc = BK.esc;
BK.inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const inr = BK.inr;
BK.FALLBACK_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="#FFF3E8"/><text x="60" y="55" font-size="34" text-anchor="middle">🍽️</text></svg>');

/* ---------- storage (never throws; private-mode safe) ---------- */
BK.store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* quota / private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
};
const KEYS = { cart: 'bkz_cart_v2', profile: 'bkz_profile_v2', orders: 'bkz_orders_v2', zone: 'bkz_zone_v2', coupon: 'bkz_coupon_v2', world: 'bkz_world_v1' };
BK.KEYS = KEYS;
const savedWorld = BK.store.get(KEYS.world, 'veg');
BK.world = savedWorld === 'nonveg' ? 'nonveg' : 'veg';
BK.cartKey = () => (BK.user ? `bkz_cart_u_${BK.user.id}_${BK.world}` : `${KEYS.cart}_${BK.world}`);
BK.legacyCartKey = () => (BK.user ? `bkz_cart_u_${BK.user.id}` : KEYS.cart);
BK.couponKey = () => (BK.user ? `bkz_coupon_u_${BK.user.id}_${BK.world}` : `${KEYS.coupon}_${BK.world}`);

/* ---------- API ---------- */
async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch('/api' + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, signal, credentials: 'same-origin' });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw Object.assign(new Error('You appear to be offline. Please check your connection and try again.'), { code: 'NETWORK' });
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok) {
    const er = (data && data.error) || {};
    if (res.status === 401 && !path.startsWith('/auth/') && !path.startsWith('/admin/auth/') && BK.onUnauthenticated) {
      BK.onUnauthenticated(er.message);
    }
    throw Object.assign(new Error(er.message || (res.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : 'Something went wrong. Please try again.')), { status: res.status, code: er.code || 'ERROR', details: er.details });
  }
  return data;
}
BK.api = api;

/* ---------- images ---------- */
BK.img = (url, w = 600) => {
  if (!url) return BK.FALLBACK_IMG;
  if (/^https:\/\/images\.unsplash\.com\//.test(url)) return url.replace(/([?&])w=\d+/, `$1w=${w}`).replace(/([?&])q=\d+/, '$1q=78');
  if (/^\/media\/[\w-]+$/.test(url) && w <= 480) return url + '/thumb';
  return url;
};
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && !t.dataset.fb) { t.dataset.fb = '1'; t.src = BK.FALLBACK_IMG; }
}, true);

/* ---------- toast & error dialog ---------- */
let toastTimer;
function showToast(msg, ms = 2400) {
  const el = $('toastBanner'); if (!el) return;
  $('toastMessage').textContent = msg;
  el.classList.remove('hidden'); el.classList.remove('toast-in'); void el.offsetWidth; el.classList.add('toast-in');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
function showGracefulError(title, desc, code) {
  $('errModalTitle').textContent = title || 'Something went wrong';
  $('errModalDesc').textContent = desc || 'We hit a temporary hiccup. Your bag is safe!';
  $('errModalCode').textContent = code ? `REF: ${code}` : 'REF: BKZ_SAFE';
  openModal('gracefulErrorModal');
}
function dismissGracefulError() { closeModal('gracefulErrorModal'); }
Object.assign(BK, { toast: showToast, error: showGracefulError });

/* ---------- modals (focus management + Esc + simple focus trap) ---------- */
const modalStack = [];
function openModal(id) {
  const el = $(id); if (!el) return;
  if (modalStack.some((m) => m.id === id)) return;
  modalStack.push({ id, prev: document.activeElement });
  el.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  const f = el.querySelector('[autofocus], input:not([type=hidden]), button, a[href]');
  setTimeout(() => { try { (el.querySelector('h3[tabindex]') || f || el).focus({ preventScroll: true }); } catch (_) { /* noop */ } }, 30);
}
function closeModal(id) {
  const el = $(id); if (!el) return;
  el.classList.add('hidden');
  const i = modalStack.findIndex((m) => m.id === id);
  if (i >= 0) { const [m] = modalStack.splice(i, 1); try { m.prev && m.prev.focus && m.prev.focus({ preventScroll: true }); } catch (_) { /* noop */ } }
  if (!modalStack.length && !BK.drawerOpen) document.body.classList.remove('overflow-hidden');
}
function closeAllModals() {
  while (modalStack.length) {
    const m = modalStack.pop();
    const el = $(m.id);
    if (el) el.classList.add('hidden');
  }
  if (!BK.drawerOpen) document.body.classList.remove('overflow-hidden');
}
BK.openModal = openModal; BK.closeModal = closeModal; BK.closeAllModals = closeAllModals;
document.addEventListener('keydown', (e) => {
  if (!modalStack.length) { if (e.key === 'Escape' && BK.drawerOpen && window.closeMobileCartDrawer) closeMobileCartDrawer(); return; }
  const top = modalStack[modalStack.length - 1];
  if (e.key === 'Escape') { e.preventDefault(); const fn = BK.modalClosers && BK.modalClosers[top.id]; fn ? fn() : closeModal(top.id); return; }
  if (e.key === 'Tab') {
    const root = $(top.id);
    const f = [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

/* ---------- confirm dialog (promise based) ---------- */
BK.confirm = ({ title, text, ok = 'Yes', cancel = 'Cancel' }) => new Promise((resolve) => {
  const wrap = document.createElement('div');
  wrap.className = 'fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/65';
  wrap.setAttribute('role', 'alertdialog'); wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = `<div class="bg-white rounded-3xl max-w-sm w-full p-5 border border-bhookzy-border shadow-2xl text-center space-y-3 animate-pop">
    <h3 class="font-display text-base font-extrabold text-bhookzy-charcoal">${esc(title)}</h3>
    <p class="text-xs text-gray-600 leading-relaxed">${esc(text)}</p>
    <div class="flex gap-2"><button type="button" data-v="0" class="flex-1 py-2.5 rounded-xl bg-gray-100 text-gray-700 font-extrabold text-xs">${esc(cancel)}</button>
    <button type="button" data-v="1" class="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-crimson to-bhookzy-orange text-white font-extrabold text-xs">${esc(ok)}</button></div></div>`;
  const prev = document.activeElement;
  const done = (v) => { wrap.remove(); document.removeEventListener('keydown', onKey, true); try { prev && prev.focus(); } catch (_) { /* noop */ } resolve(v); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
  wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) done(b.dataset.v === '1'); else if (e.target === wrap) done(false); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(wrap);
  wrap.querySelector('[data-v="1"]').focus();
});

/* ---------- generic data-act delegation (used by all dynamically generated markup: no inline JS with data in it) ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = BK.actions[el.dataset.act];
  if (fn) fn(el, e);
});

/* ---------- connectivity ---------- */
function syncOnline() { const b = $('networkOfflineBanner'); if (b) b.classList.toggle('hidden', navigator.onLine !== false); }
window.addEventListener('online', () => { syncOnline(); if (BK.refreshMenu) BK.refreshMenu(true); });
window.addEventListener('offline', syncOnline);
BK.syncOnline = syncOnline;

/* ---------- misc ---------- */
BK.uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
BK.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
BK.copy = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) {
    try { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (__) { return false; }
  }
};
BK.fmtDate = (iso) => { try { return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }); } catch (_) { return ''; } };
BK.onlyDigits = (s) => String(s || '').replace(/\D/g, '');
