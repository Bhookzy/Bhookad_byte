/* Bhookzy admin — core: API client, router, UI helpers, order polling. No inline scripts / handlers (strict CSP). */
'use strict';
const A = (window.A = { pages: {}, actions: {}, submits: {}, changes: {}, user: null, state: {} });
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const num = (n) => Number(n || 0).toLocaleString('en-IN');
Object.assign(A, { esc, inr, num });
A.TZ = 'Asia/Kolkata';
A.dt = (iso, withTime = true) => { if (!iso) return '—'; try { return new Date(iso).toLocaleString('en-IN', { timeZone: A.TZ, day: 'numeric', month: 'short', ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }); } catch (_) { return iso; } };
A.today = () => new Date().toLocaleDateString('en-CA', { timeZone: A.TZ });
A.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
A.store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignore */ } } };

/* ---------------- API ---------------- */
A.api = async function api(path, { method = 'GET', body, form, raw, signal } = {}) {
  let res;
  try {
    res = await fetch('/api/admin' + path, { method, credentials: 'same-origin', signal: signal || (A.routeSignal && method === 'GET' ? A.routeSignal : undefined), headers: body ? { 'content-type': 'application/json' } : undefined, body: form || (body ? JSON.stringify(body) : undefined) });
  } catch (e) {
    if (e && e.name === 'AbortError') throw Object.assign(new Error('Aborted'), { silent: true, aborted: true });
    throw Object.assign(new Error('Cannot reach the server. Check your internet connection.'), { code: 'NETWORK' });
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) { A.onSignedOut('Your session has ended. Please sign in again.'); throw Object.assign(new Error('Signed out'), { status: 401, silent: true }); }
  if (raw) return res;
  let data = null; try { data = await res.json(); } catch (_) { /* no body */ }
  if (!res.ok) {
    const er = (data && data.error) || {};
    const details = er.details && typeof er.details === 'object' && !er.details.quote ? Object.values(er.details).slice(0, 3).join(' • ') : '';
    throw Object.assign(new Error(er.message || 'Something went wrong. Please try again.'), { status: res.status, code: er.code, details: er.details, extra: details });
  }
  return data;
};
A.fail = (e) => { if (e && e.silent) return; A.toast((e.message || 'Something went wrong') + (e.extra ? ' — ' + e.extra : ''), 'error'); };

/* ---------------- toast / modal / confirm ---------------- */
A.toast = (msg, kind = 'ok') => {
  const el = document.createElement('div');
  el.className = `pointer-events-none px-4 py-2.5 rounded-xl text-xs font-bold shadow-xl border ${kind === 'error' ? 'bg-rose-600 text-white border-rose-700' : 'bg-bhookzy-charcoal text-white border-amber-400/30'}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status'); el.textContent = msg; $('#toastRoot').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 5200 : 2800);
};
const modals = [];
A.modal = ({ title, body, wide = false, side = false, onClose }) => {
  const root = document.createElement('div');
  root.className = `fixed inset-0 z-50 flex ${side ? 'justify-end' : 'items-end sm:items-center justify-center'} bg-black/55 p-0 ${side ? '' : 'sm:p-4'}`;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', title || 'Dialog');
  root.innerHTML = `<div class="bg-white ${side ? 'h-full w-full max-w-xl' : `w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[94vh] rounded-t-3xl sm:rounded-3xl`} flex flex-col shadow-2xl overflow-hidden">
    <div class="px-4 sm:px-5 py-3 border-b border-bhookzy-border flex items-center justify-between gap-3 bg-[#FAF8F5] shrink-0"><h2 class="font-display text-base font-extrabold truncate">${esc(title || '')}</h2><button type="button" data-act="close-modal" class="w-8 h-8 rounded-full bg-white border border-bhookzy-border font-bold" aria-label="Close">✕</button></div>
    <div class="modal-body flex-1 overflow-y-auto p-4 sm:p-5">${body || ''}</div></div>`;
  const prev = document.activeElement;
  const api = { el: root, body: $('.modal-body', root), close() { root.remove(); const i = modals.indexOf(api); if (i >= 0) modals.splice(i, 1); try { prev && prev.focus(); } catch (_) { /* gone */ } if (!modals.length) document.body.classList.remove('overflow-hidden'); if (onClose) onClose(); }, setBody(h) { api.body.innerHTML = h; }, setTitle(t) { $('h2', root).textContent = t; } };
  root.addEventListener('mousedown', (e) => { if (e.target === root) api.close(); });
  $('#modalRoot').appendChild(root); modals.push(api); document.body.classList.add('overflow-hidden');
  setTimeout(() => { const f = $('input:not([type=hidden]), select, textarea', api.body); if (f && !side) f.focus({ preventScroll: true }); }, 30);
  return api;
};
A.closeTopModal = () => { const m = modals[modals.length - 1]; if (m) m.close(); return !!m; };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (A.closeTopModal()) e.preventDefault(); else document.body.classList.remove('nav-open'); } });
A.confirm = ({ title, text, ok = 'Confirm', danger = false, input = null }) => new Promise((resolve) => {
  let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
  const m = A.modal({ title, body: `<p class="text-sm text-gray-600 leading-relaxed">${esc(text || '')}</p>${input ? `<label class="block mt-3"><span class="text-xs font-bold text-gray-700">${esc(input.label)}</span><input data-confirm-input maxlength="300" class="mt-1 w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm" placeholder="${esc(input.placeholder || '')}"></label>` : ''}
    <div class="flex gap-2 mt-4"><button type="button" data-v="0" class="flex-1 py-2.5 rounded-xl bg-gray-100 font-extrabold text-xs">Cancel</button><button type="button" data-v="1" class="flex-1 py-2.5 rounded-xl ${danger ? 'bg-rose-600' : 'bg-bhookzy-charcoal'} text-white font-extrabold text-xs">${esc(ok)}</button></div>`, onClose: () => finish(null) });
  m.body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    if (b.dataset.v === '0') return m.close();
    const box = $('[data-confirm-input]', m.body); const v = box ? box.value.trim() : '';
    if (input && input.required && !v) { box.classList.add('border-rose-500'); box.focus(); return; }
    finish(input ? v : true); m.close();
  });
});

/* ---------------- form field helpers (return HTML strings) ---------------- */
const inputCls = 'mt-1 w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';
A.cls = { input: inputCls };
A.field = (label, name, value = '', o = {}) => `<label class="block ${o.cls || ''}"><span class="text-xs font-bold text-gray-700">${esc(label)}${o.required ? ' *' : ''}</span>
  <input name="${esc(name)}" type="${o.type || 'text'}" value="${esc(value ?? '')}" ${o.required ? 'required' : ''} ${o.max ? `maxlength="${o.max}"` : ''} ${o.min !== undefined ? `min="${o.min}"` : ''} ${o.step ? `step="${o.step}"` : ''} ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''} ${o.inputmode ? `inputmode="${o.inputmode}"` : ''} ${o.readonly ? 'readonly' : ''} ${o.attrs || ''} class="${inputCls}">${o.hint ? `<span class="block text-[11px] text-gray-500 mt-0.5">${o.hint}</span>` : ''}</label>`;
A.textarea = (label, name, value = '', o = {}) => `<label class="block ${o.cls || ''}"><span class="text-xs font-bold text-gray-700">${esc(label)}</span><textarea name="${esc(name)}" rows="${o.rows || 3}" maxlength="${o.max || 500}" class="${inputCls}">${esc(value ?? '')}</textarea></label>`;
A.select = (label, name, options, value, o = {}) => `<label class="block ${o.cls || ''}"><span class="text-xs font-bold text-gray-700">${esc(label)}</span><select name="${esc(name)}" ${o.attrs || ''} class="${inputCls}">${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
A.check = (label, name, checked, o = {}) => `<label class="flex items-center gap-2 py-1 cursor-pointer ${o.cls || ''}"><input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''} class="w-4 h-4 accent-bhookzy-orange"><span class="text-sm font-semibold text-gray-700">${esc(label)}</span>${o.hint ? `<span class="text-[11px] text-gray-500">${o.hint}</span>` : ''}</label>`;
A.btn = (label, o = {}) => `<button type="${o.type || 'button'}" ${o.act ? `data-act="${o.act}"` : ''} ${o.data || ''} class="px-4 py-2 rounded-xl text-xs font-extrabold ${o.kind === 'danger' ? 'bg-rose-600 text-white' : o.kind === 'ghost' ? 'bg-white border border-bhookzy-border text-gray-700 hover:border-bhookzy-orange' : o.kind === 'dark' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white shadow-sm'} ${o.cls || ''}">${label}</button>`;
A.badge = (text, tone = 'gray') => { const t = { gray: 'bg-gray-100 text-gray-700', green: 'bg-emerald-100 text-emerald-800', amber: 'bg-amber-100 text-amber-900', red: 'bg-rose-100 text-rose-800', blue: 'bg-blue-100 text-blue-800', violet: 'bg-violet-100 text-violet-800', orange: 'bg-orange-100 text-orange-900' }[tone] || 'bg-gray-100'; return `<span class="inline-block px-2 py-0.5 rounded-full text-[10.5px] font-extrabold whitespace-nowrap ${t}">${esc(text)}</span>`; };
A.STATUS = { new: ['New Order', 'amber'], pending_confirmation: ['Pending Confirmation', 'amber'], confirmed: ['Confirmed', 'blue'], preparing: ['Preparing', 'orange'], ready_for_pickup: ['Ready for Pickup', 'violet'], out_for_delivery: ['Out for Delivery', 'violet'], delivered: ['Delivered', 'green'], cancelled: ['Cancelled', 'red'] };
A.statusBadge = (s) => { const [l, t] = A.STATUS[s] || [s, 'gray']; return A.badge(l, t); };
A.PAY = { cod: 'Cash on Delivery', upi_whatsapp: 'UPI / QR Payment', razorpay: 'Online (Razorpay)' };
A.PAYSTATUS = {
  pending: ['Pending', 'amber'],
  verification_pending: ['Needs Verification', 'blue'],
  verified: ['Verified', 'green'],
  paid: ['Verified', 'green'],
  failed: ['Failed', 'red'],
  rejected: ['Rejected', 'red'],
  refunded: ['Refunded', 'gray'],
};
A.payBadge = (s) => { const [l, t] = A.PAYSTATUS[s] || [s, 'gray']; return A.badge(l, t); };
/** Reads a <form> into an object: checkboxes → booleans; empty strings stay '' (server normalises). */
A.formData = (form) => { const o = {}; $$('input, select, textarea', form).forEach((el) => { if (!el.name) return; if (el.type === 'checkbox') o[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value; }); return o; };
A.card = (title, body, right = '') => `<section class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-4">${title || right ? `<div class="flex items-center justify-between gap-2 mb-3"><h2 class="font-display text-sm font-extrabold">${title}</h2>${right}</div>` : ''}${body}</section>`;
A.empty = (icon, text) => `<div class="py-10 text-center text-sm text-gray-500"><div class="text-3xl mb-2">${icon}</div>${esc(text)}</div>`;
A.skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="skeleton h-20 mb-3"></div>').join('');
A.pager = (page, size, total, act) => { const pages = Math.max(1, Math.ceil(total / size)); if (pages <= 1) return `<p class="text-xs text-gray-500 mt-3">${num(total)} result${total === 1 ? '' : 's'}</p>`; return `<div class="flex items-center justify-between gap-2 mt-3 text-xs font-bold"><span class="text-gray-500">${num(total)} results • page ${page} of ${pages}</span><span class="flex gap-2"><button type="button" data-act="${act}" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg bg-white border border-bhookzy-border disabled:opacity-40">← Prev</button><button type="button" data-act="${act}" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg bg-white border border-bhookzy-border disabled:opacity-40">Next →</button></span></div>`; };
/** Image upload field: shows preview + file picker; the chosen file is uploaded immediately and its URL is kept in a hidden input. */
A.imageField = (label, name, value) => `<div class="space-y-1" data-image-field><span class="text-xs font-bold text-gray-700">${esc(label)}</span>
  <div class="flex items-center gap-3"><img data-preview src="${esc(value || '')}" alt="" class="w-16 h-16 rounded-xl object-cover bg-orange-50 border border-bhookzy-border ${value ? '' : 'hidden'}">
  <div class="flex-1 space-y-1"><input type="file" accept="image/jpeg,image/png,image/webp" data-change="upload" class="block w-full text-xs"><input type="hidden" name="${esc(name)}" value="${esc(value || '')}">
  <input type="url" data-image-url placeholder="…or paste an https:// image link" value="${/^https:/.test(value || '') ? esc(value) : ''}" data-change="imageurl" class="w-full px-2.5 py-1.5 rounded-lg bg-[#FAF8F5] border border-bhookzy-border text-xs"><button type="button" data-act="clear-image" class="text-[11px] font-bold text-rose-600">Remove image</button></div></div></div>`;
A.changes.upload = async (el) => {
  const f = el.files && el.files[0]; if (!f) return; const wrap = el.closest('[data-image-field]');
  if (f.size > 8 * 1024 * 1024) { el.value = ''; return A.toast('Image is too large (max 8 MB)', 'error'); }
  const fd = new FormData(); fd.append('image', f);
  try { A.toast('Uploading…'); const r = await A.api('/menu/upload', { method: 'POST', form: fd }); $('input[type=hidden]', wrap).value = r.url; const im = $('[data-preview]', wrap); im.src = r.url; im.classList.remove('hidden'); $('[data-image-url]', wrap).value = ''; A.toast('Image uploaded'); }
  catch (e) { A.fail(e); el.value = ''; }
};
A.changes.imageurl = (el) => { const wrap = el.closest('[data-image-field]'); const v = el.value.trim(); $('input[type=hidden]', wrap).value = v; const im = $('[data-preview]', wrap); im.src = v; im.classList.toggle('hidden', !v); };
A.actions['clear-image'] = (el) => { const wrap = el.closest('[data-image-field]'); $('input[type=hidden]', wrap).value = ''; $('[data-image-url]', wrap).value = ''; $('input[type=file]', wrap).value = ''; $('[data-preview]', wrap).classList.add('hidden'); };

/* images that fail to load fall back to a plain placeholder (inline onerror is blocked by the strict CSP) */
document.addEventListener('error', (e) => { const t = e.target; if (t && t.tagName === 'IMG' && !t.dataset.fallback) { t.dataset.fallback = '1'; if (t.hasAttribute('data-preview')) { t.classList.add('hidden'); return; } const s = document.createElement('span'); s.className = t.className + ' bg-orange-50 flex items-center justify-center text-lg shrink-0'; s.setAttribute('aria-hidden', 'true'); s.textContent = '🍽️'; t.replaceWith(s); } }, true);

/* ---------------- delegation ---------------- */
document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (!el) return; const fn = A.actions[el.dataset.act]; if (fn) { if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault(); fn(el, e); } });
document.addEventListener('submit', (e) => { const f = e.target.closest('[data-submit]'); if (!f) return; e.preventDefault(); const fn = A.submits[f.dataset.submit]; if (fn) fn(f, e); });
['change', 'input'].forEach((evt) => document.addEventListener(evt, (e) => { const el = e.target.closest('[data-change]'); if (!el) return; const trig = el.dataset.on || 'change'; if (evt !== trig && !(trig === 'change' && evt === 'change')) return; const fn = A.changes[el.dataset.change]; if (fn) fn(el, e); }));
A.actions['close-modal'] = () => A.closeTopModal();
A.actions['nav-open'] = () => { $('#sidebar').classList.remove('-translate-x-full'); $('#navBackdrop').classList.remove('hidden'); };
A.actions['nav-close'] = () => { $('#sidebar').classList.add('-translate-x-full'); $('#navBackdrop').classList.add('hidden'); };

/* ---------------- auth views ---------------- */
A.showAuthView = (mode = 'login') => {
  $('#loginForm').classList.toggle('hidden', mode !== 'login');
  $('#setupForm').classList.toggle('hidden', mode !== 'setup');
  $('#forgotForm').classList.toggle('hidden', mode !== 'forgot');
  $('#authCardTitle').textContent = mode === 'setup' ? 'Initial Admin Setup' : mode === 'forgot' ? 'Reset Admin Password' : 'Bhookzy Admin';
  $('#authCardSub').textContent = mode === 'setup'
    ? 'Create your secure Owner Admin ID and Password'
    : mode === 'forgot'
      ? 'Recover access with your Recovery Key'
      : 'Sign in to manage orders, payments, menu and sales';
  ['loginError', 'setupError', 'forgotError'].forEach((id) => $('#' + id)?.classList.add('hidden'));
};
A.actions['show-forgot'] = () => A.showAuthView('forgot');
A.actions['show-login'] = () => A.showAuthView('login');
A.actions['toggle-pw'] = (el) => {
  const inp = el.parentElement && $('input', el.parentElement);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  el.textContent = show ? 'Hide' : 'Show';
};

A.onSignedOut = (msg, mode = 'login') => {
  A.user = null; A.state.store = null; const sb = $('#storeToggleBtn'); if (sb) sb.classList.add('hidden');
  A.stopPolling(); A.cleanup && A.cleanup(); A.cleanup = null;
  $('#appView').classList.add('hidden'); $('#loginView').classList.remove('hidden');
  A.showAuthView(mode);
  const er = $('#loginError'); if (msg && mode === 'login') { er.textContent = msg; er.classList.remove('hidden'); } else er.classList.add('hidden');
  document.title = mode === 'setup' ? 'Setup · Bhookzy Admin' : 'Sign in · Bhookzy Admin';
};
A.submits.login = async (f) => {
  const er = $('#loginError'); er.classList.add('hidden'); const btn = $('button[type=submit]', f); btn.disabled = true;
  try { const r = await A.api('/auth/login', { method: 'POST', body: A.formData(f) }); f.reset(); A.start(r.user); }
  catch (e) { er.textContent = e.message; er.classList.remove('hidden'); } finally { btn.disabled = false; }
};
A.submits['admin-setup'] = async (f) => {
  const er = $('#setupError'); er.classList.add('hidden');
  const d = A.formData(f);
  if (d.password !== d.password2) { er.textContent = 'Passwords do not match.'; er.classList.remove('hidden'); return; }
  const btn = $('button[type=submit]', f); btn.disabled = true;
  try {
    const r = await A.api('/auth/setup', { method: 'POST', body: { full_name: d.full_name, email: d.email, password: d.password, recovery_key: d.recovery_key } });
    f.reset(); A.toast('Admin account created'); A.start(r.user);
  } catch (e) { er.textContent = e.message; er.classList.remove('hidden'); } finally { btn.disabled = false; }
};
A.submits['forgot-pw'] = async (f) => {
  const er = $('#forgotError'); er.classList.add('hidden');
  const d = A.formData(f);
  if (d.new_password !== d.new_password2) { er.textContent = 'New passwords do not match.'; er.classList.remove('hidden'); return; }
  const btn = $('button[type=submit]', f); btn.disabled = true;
  try {
    const r = await A.api('/auth/forgot-password', { method: 'POST', body: { email: d.email, recovery_key: d.recovery_key, new_password: d.new_password } });
    f.reset(); A.showAuthView('login'); A.toast(r.message || 'Password reset. Please sign in.');
  } catch (e) { er.textContent = e.message; er.classList.remove('hidden'); } finally { btn.disabled = false; }
};
A.actions.logout = async () => { try { await A.api('/auth/logout', { method: 'POST', body: {} }); } catch (_) { /* ignore */ } location.hash = ''; A.onSignedOut(); };
A.actions['change-password'] = () => {
  const m = A.modal({ title: 'Password & Recovery Key', body: `<div class="space-y-5">
    <form data-submit="changepw" class="space-y-3"><h3 class="text-xs font-extrabold uppercase text-gray-500">Change Password</h3>${A.field('Current password', 'current_password', '', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}${A.field('New password', 'new_password', '', { type: 'password', required: true, hint: 'At least 10 characters, with letters and a number.', attrs: 'autocomplete="new-password"' })}<p class="err hidden text-xs font-bold text-rose-600"></p>${A.btn('Update password', { type: 'submit' })}</form>
    <form data-submit="setrecovery" class="space-y-3 pt-4 border-t border-bhookzy-border"><h3 class="text-xs font-extrabold uppercase text-gray-500">Set / Update Recovery Key (for Forgot Password)</h3>${A.field('Current password', 'current_password', '', { type: 'password', required: true })}${A.field('New recovery key', 'recovery_key', '', { type: 'password', required: true, hint: 'Minimum 6 characters. Keep this private.' })}<p class="err hidden text-xs font-bold text-rose-600"></p>${A.btn('Save recovery key', { type: 'submit', kind: 'dark' })}</form>
  </div>` });
  A.submits.changepw = async (f) => { try { await A.api('/auth/change-password', { method: 'POST', body: A.formData(f) }); m.close(); A.toast('Password updated. Other sessions were signed out.'); } catch (e) { const p = $('.err', f); p.textContent = e.message; p.classList.remove('hidden'); } };
  A.submits.setrecovery = async (f) => { try { await A.api('/auth/recovery-key', { method: 'POST', body: A.formData(f) }); m.close(); A.toast('Recovery key updated'); } catch (e) { const p = $('.err', f); p.textContent = e.message; p.classList.remove('hidden'); } };
};

/* ---------------- navigation / router ---------------- */
A.NAV = [
  ['dashboard', 'Dashboard', '📊'], ['vegWorld', 'Veg Control & Profit', '🌿', true], ['nonvegWorld', 'Non-Veg Control & Profit', '🍗', true], ['localWorld', 'Local / Street Food', '🛒', true],
  ['orders', 'Orders', '🧾'], ['flashFeast', 'Flash Feast', '🔥'], ['payments', 'Payments', '💳'], ['reports', 'Sales & Reports', '💹'], ['menu', 'Menu & Dishes', '🍽️'],
  ['restaurants', 'Restaurants & Vendors', '🏪', true], ['coupons', 'Coupons', '🎟️', true], ['customers', 'Customers', '👥', true], ['partners', 'Delivery Partners', '🛵', true], ['restaurantPartners', 'Vendors & Kitchen KYC', '🏬', true], ['settlements', 'Partner Settlements', '💼', true], ['reviews', 'Reviews', '⭐', true], ['support', 'Support Desk', '🎧', true],
  ['settings', 'Settings & Control', '⚙️', true], ['team', 'Team', '🔐', true], ['activity', 'Activity Log', '📜', true],
];
A.isOwner = () => A.user && A.user.role === 'owner';
A.renderNav = () => { $('#navList').innerHTML = A.NAV.filter((n) => !n[3] || A.isOwner()).map(([k, l, i]) => `<a href="#/${k}" data-nav="${k}" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold hover:bg-white/10"><span aria-hidden="true">${i}</span>${l}<span data-badge="${k}" class="hidden ml-auto px-1.5 rounded-full bg-bhookzy-crimson text-white text-[10px]"></span></a>`).join(''); };
A.parseHash = () => { const h = location.hash.replace(/^#\/?/, ''); const [path, q] = h.split('?'); return { page: path || 'dashboard', params: Object.fromEntries(new URLSearchParams(q || '')) }; };
A.go = (page, params = {}) => { const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString(); location.hash = `#/${page}${q ? '?' + q : ''}`; };
let routeAbort = null;
A.route = async () => {
  if (!A.user) return;
  if (routeAbort) { try { routeAbort.abort(); } catch (_) { /* ignore */ } }
  routeAbort = new AbortController();
  A.routeSignal = routeAbort.signal;
  const { page, params } = A.parseHash(); const def = A.NAV.find((n) => n[0] === page && (!n[3] || A.isOwner()));
  const key = def ? page : 'dashboard'; const pg = A.pages[key];
  if (A.cleanup) { try { A.cleanup(); } catch (_) { /* ignore */ } A.cleanup = null; }
  $$('#navList a').forEach((a) => { const on = a.dataset.nav === key; a.classList.toggle('bg-white/15', on); a.classList.toggle('text-white', on); a.setAttribute('aria-current', on ? 'page' : 'false'); });
  const nav = A.NAV.find((n) => n[0] === key); $('#pageTitle').textContent = nav ? nav[1] : 'Dashboard'; document.title = `${nav ? nav[1] : 'Admin'} · Bhookzy Admin`;
  A.actions['nav-close'](); A.state.page = key;
  const root = $('#pageRoot'); root.innerHTML = A.skeleton(); window.scrollTo({ top: 0 });
  try { A.cleanup = (await pg.render(root, params)) || null; } catch (e) { if (!e.silent && !e.aborted) root.innerHTML = A.card('', A.empty('⚠️', e.message || 'Could not load this page') + `<div class="text-center">${A.btn('Try again', { act: 'reload-page' })}</div>`); }
};
A.actions['reload-page'] = () => A.route();
window.addEventListener('hashchange', () => A.route());
A.start = (user) => {
  A.user = user; $('#loginView').classList.add('hidden'); $('#appView').classList.remove('hidden');
  $('#userName').textContent = user.full_name; $('#userRole').textContent = user.role === 'owner' ? 'Owner' : 'Restaurant manager';
  $('#loginError').classList.add('hidden'); A.renderNav(); A.setSound(A.store.get('bkz_admin_sound', true)); A.startPolling(); A.route();
};

/* ---------------- store on/close system + live order polling + optional sound ---------------- */
let pollTimer = null; let lastMax = null; let audioCtx = null;
A.state.store = null;
A.renderStoreBtn = () => {
  const b = $('#storeToggleBtn'); if (!b) return;
  const st = A.state.store;
  if (!A.isOwner() || !st) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.setAttribute('aria-pressed', String(!!st.open));
  if (st.open) {
    b.className = 'px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-all flex items-center gap-1.5 shrink-0 bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100';
    b.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500"></span><span>Store ON</span>';
    b.title = 'Store is ON (accepting orders). Click to close.';
  } else {
    b.className = 'px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-all flex items-center gap-1.5 shrink-0 bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100';
    b.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-500"></span><span>Store CLOSED</span>';
    b.title = 'Store is CLOSED. Click to turn ON.';
  }
};
A.setStoreState = (store) => {
  if (!store) return;
  A.state.store = store;
  A.renderStoreBtn();
  if (A.renderDashStoreCard) A.renderDashStoreCard();
};
A.setStoreOpen = async (open, closedMessage) => {
  const b = $('#storeToggleBtn'); if (b) b.disabled = true;
  try {
    const r = await A.api('/store-status', {
      method: 'PATCH',
      body: { open, ...(closedMessage !== undefined ? { closed_message: closedMessage } : {}) },
    });
    A.setStoreState(r.store);
    if (A.onStoreChange) A.onStoreChange(r);
    A.toast(open ? 'Store is now ON — customers can place orders' : 'Store is now CLOSED');
    return true;
  } catch (e) { A.fail(e); return false; } finally { if (b) b.disabled = false; }
};
let closeStoreModal = null;
A.actions['toggle-store'] = async () => {
  if (!A.isOwner()) return;
  const st = A.state.store;
  if (!st || !st.open) { await A.setStoreOpen(true); return; }
  closeStoreModal = A.modal({
    title: 'Close store ordering?',
    body: `<form data-submit="confirm-close-store" class="space-y-3">
      <p class="text-sm text-gray-600 leading-relaxed">Customers can still browse the menu, but cannot place new orders until you turn the store back ON.</p>
      ${A.field('Message shown to customers', 'closed_message', st.closed_message || '', { max: 200, placeholder: 'We are temporarily closed. Please check back soon!' })}
      <div class="flex gap-2 pt-1">${A.btn('Cancel', { act: 'close-modal', kind: 'ghost', cls: 'flex-1' })}${A.btn('Close Store Now', { type: 'submit', kind: 'danger', cls: 'flex-1' })}</div>
    </form>`,
  });
};
A.submits['confirm-close-store'] = async (f) => {
  const d = A.formData(f);
  const btn = $('button[type=submit]', f); btn.disabled = true;
  const ok = await A.setStoreOpen(false, d.closed_message);
  btn.disabled = false;
  if (ok && closeStoreModal) { closeStoreModal.close(); closeStoreModal = null; }
};
function unlockAdminAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch (_) { /* unsupported */ }
}
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAdminAudio, { passive: true }));
A.setSound = (on) => { A.state.sound = on; A.store.set('bkz_admin_sound', on); const b = $('#soundBtn'); if (b) { b.textContent = on ? '🔔 Sound on' : '🔕 Sound off'; b.setAttribute('aria-pressed', String(on)); } };
A.actions['toggle-sound'] = () => {
  const on = !A.state.sound;
  A.setSound(on);
  if (on) {
    unlockAdminAudio();
    A.beep();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try { Notification.requestPermission().catch(() => {}); } catch (_) { /* ignore */ }
    }
  }
};
A.beep = () => {
  if (!A.state.sound) return;
  try {
    unlockAdminAudio();
    if (!audioCtx) return;
    const notes = [880, 1175, 1568, 880, 1175, 1568];
    const offsets = [0, 0.14, 0.28, 0.55, 0.69, 0.83];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      o.connect(g);
      g.connect(audioCtx.destination);
      const t = audioCtx.currentTime + offsets[i];
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      o.start(t);
      o.stop(t + 0.14);
    });
  } catch (_) { /* needs a user gesture first */ }
};
let pollInFlight = false;
async function pollOnce() {
  if (!A.user || document.hidden || pollInFlight) return;
  pollInFlight = true;
  try {
    const r = await A.api(`/orders/poll?since_id=${lastMax == null ? 0 : lastMax}`, { signal: AbortSignal?.timeout ? AbortSignal.timeout(8000) : undefined });
    if (r.store) A.setStoreState(r.store);
    const first = lastMax == null; lastMax = r.max_id;
    const chip = $('#newOrdersChip'); chip.classList.toggle('hidden', !r.pending_count); chip.textContent = `${r.pending_count} new order${r.pending_count === 1 ? '' : 's'}`;
    const bd = $('[data-badge="orders"]'); if (bd) { bd.classList.toggle('hidden', !r.pending_count); bd.textContent = r.pending_count; }
    const ffBd = $('[data-badge="flashFeast"]'); if (ffBd) { const n = Number(r.flash_feast_badge || 0); ffBd.classList.toggle('hidden', !n); ffBd.textContent = n; }
    const supBd = $('[data-badge="support"]'); if (supBd) { const sN = Number(r.support_open_count || 0); supBd.classList.toggle('hidden', !sN); supBd.textContent = sN; }
    document.title = (r.pending_count ? `(${r.pending_count}) ` : '') + document.title.replace(/^\(\d+\)\s*/, '');
    if (!first && r.new_count > 0) {
      const top = r.latest && r.latest[0];
      A.toast(`🛎️ ${r.new_count} new order${r.new_count > 1 ? 's' : ''}: ${r.latest.map((o) => `${o.order_code} (${o.restaurant_name})`).join(', ')}`);
      A.beep();
      try { if (navigator.vibrate) navigator.vibrate([300, 120, 300]); } catch (_) { /* ignore */ }
      if (top && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(`🛎️ New Order · ${top.restaurant_name}`, {
            body: `${top.order_code} from ${top.customer_name} · ₹${top.total}`,
            icon: '/favicon.png',
            tag: `bkz-ord-${top.id}`,
          });
        } catch (_) { /* ignore */ }
      }
      if (A.onNewOrders) A.onNewOrders(r);
    }
  } catch (_) { /* transient */ } finally { pollInFlight = false; }
}
document.querySelectorAll('link[data-async-font]').forEach((l) => { l.media = 'all'; });
A.startPolling = () => { A.stopPolling(); lastMax = null; pollOnce(); pollTimer = setInterval(pollOnce, 15000); };
A.stopPolling = () => { clearInterval(pollTimer); pollTimer = null; };
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollOnce(); });
