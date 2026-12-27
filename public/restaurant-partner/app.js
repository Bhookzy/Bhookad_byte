'use strict';
(function () {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
  const dt = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const $ = (id) => document.getElementById(id);

  const STATE = {
    program: null,
    business: null,
    branding: null,
    areas: [],
    defaultVendorType: 'restaurant',
    partner: null,
    dash: null,
    ff: null,
    editDish: null,
    guestView: 'overview', // 'overview' | 'register' | 'login'
    dashTab: 'orders', // 'orders' | 'flash' | 'menu' | 'wallet' | 'support' | 'policies'
    knownOrderIds: new Set(),
    knownNotifId: 0,
    ffModal: null,
    pollTimer: null,
    swReg: null,
    notifPerm: (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'),
  };

  const VENDOR_TYPES = [
    ['restaurant', '🏪 Restaurant / Cloud Kitchen'],
    ['local_restaurant', '🍛 Local Restaurant / Dhaba'],
    ['street_stall', '🛒 Street Food Stall'],
    ['food_cart', '🚐 Food Cart / Thela'],
    ['food_outlet', '🥘 Local Food Outlet'],
  ];
  const vendorTypeLabel = (k) => (VENDOR_TYPES.find((x) => x[0] === k) || VENDOR_TYPES[0])[1];

  function toast(msg, isErr) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = `fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-extrabold shadow-lg ${
      isErr ? 'bg-rose-600 text-white' : 'bg-bhookzy-charcoal text-white'
    }`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  let sharedAudioCtx = null;
  function unlockAlertAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      sharedAudioCtx = sharedAudioCtx || new Ctx();
      if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    } catch (_) { /* ignore */ }
  }
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAlertAudio, { passive: true }));

  function playAlertRing() {
    try {
      unlockAlertAudio();
      const ctx = sharedAudioCtx;
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [784, 1046.5, 1318.5, 784, 1046.5, 1318.5];
      const offsets = [0, 0.14, 0.28, 0.55, 0.69, 0.83];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + offsets[idx]);
        gain.gain.setValueAtTime(0.001, now + offsets[idx]);
        gain.gain.exponentialRampToValueAtTime(0.32, now + offsets[idx] + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offsets[idx] + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offsets[idx]);
        osc.stop(now + offsets[idx] + 0.15);
      });
    } catch (_) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]); } catch (_) { /* ignore */ }
  }

  async function notifyNewKitchenOrders(newOrders) {
    if (!newOrders.length) return;
    playAlertRing();
    const o = newOrders[0];
    const title = `🍽️ New Order ${o.order_code} · ₹${o.total}`;
    const body = `${o.customer_name} ordered ${o.items_summary || 'food items'}`;
    toast(title);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        if (STATE.swReg && STATE.swReg.showNotification) {
          await STATE.swReg.showNotification(title, { body, icon: '/favicon.png', tag: 'bkz-kitchen-order', renotify: true, data: { url: '/restaurant-partner' } });
        } else {
          new Notification(title, { body, icon: '/favicon.png', tag: 'bkz-kitchen-order' });
        }
      } catch (_) { /* ignore */ }
    }
  }

  async function api(url, opts = {}) {
    const isForm = opts.body instanceof FormData;
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: isForm ? {} : { 'Content-Type': 'application/json' },
      ...opts,
      body: isForm ? opts.body : (opts.body ? JSON.stringify(opts.body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || data.message || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function statusBadge(status) {
    const map = {
      pending: 'bg-amber-100 text-amber-800 border-amber-200',
      approved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      rejected: 'bg-rose-100 text-rose-800 border-rose-200',
      suspended: 'bg-rose-100 text-rose-800 border-rose-200',
      paid: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      open: 'bg-amber-100 text-amber-800 border-amber-200',
      in_progress: 'bg-blue-100 text-blue-800 border-blue-200',
      resolved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      new: 'bg-amber-100 text-amber-900 border-amber-300',
      confirmed: 'bg-blue-100 text-blue-800 border-blue-200',
      preparing: 'bg-purple-100 text-purple-800 border-purple-200',
      out_for_delivery: 'bg-indigo-100 text-indigo-800 border-indigo-200',
      delivered: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      cancelled: 'bg-gray-100 text-gray-600 border-gray-200',
      ACTIVE: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      PENDING_APPROVAL: 'bg-amber-100 text-amber-900 border-amber-300',
      SOLD_OUT: 'bg-blue-100 text-blue-800 border-blue-300',
      EXPIRED: 'bg-gray-100 text-gray-600 border-gray-200',
      DEACTIVATED: 'bg-gray-100 text-gray-600 border-gray-200',
      REJECTED: 'bg-rose-100 text-rose-800 border-rose-200',
    };
    const cls = map[status] || 'bg-gray-100 text-gray-700 border-gray-200';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${cls}">${esc(String(status).replace(/_/g, ' ').toUpperCase())}</span>`;
  }

  function fmtCountdown(expIso) {
    if (!expIso) return '—';
    const sec = Math.max(0, Math.floor((new Date(expIso).getTime() - Date.now()) / 1000));
    if (sec <= 0) return 'EXPIRED';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  setInterval(() => {
    document.querySelectorAll('[data-ff-exp]').forEach((el) => {
      el.textContent = fmtCountdown(el.dataset.ffExp);
    });
  }, 1000);

  function cancelledBasis(co) {
    const items = Array.isArray(co.items_snapshot) ? co.items_snapshot : [];
    if (items.length === 1) {
      const it = items[0];
      return {
        name: it.variant_label && it.variant_label !== 'Regular' ? `${it.product_name} (${it.variant_label})` : it.product_name,
        img: it.image_url || '/logo.jpg',
        unitOrig: Math.max(1, Number(it.unit_price || co.original_total)),
        maxQty: Math.max(1, Number(it.qty || 1)),
      };
    }
    return {
      name: items.map((i) => `${i.qty}× ${i.product_name}`).join(' + ') || 'Combo Pack',
      img: (items.find((i) => i.image_url) || {}).image_url || '/logo.jpg',
      unitOrig: Math.max(1, Number(co.original_total || 1)),
      maxQty: 1,
    };
  }

  function renderCancelledCard(co) {
    const b = cancelledBasis(co);
    const pending = co.is_eligible_hot_deal && co.owner_decision === 'PENDING';
    return `<div class="rounded-2xl border ${pending ? 'border-orange-300 bg-gradient-to-br from-orange-50/80 to-amber-50/60' : 'border-bhookzy-border bg-white'} p-3.5 space-y-2.5 text-xs">
      <div class="flex items-start gap-3">
        <img src="${esc(b.img)}" alt="" class="w-16 h-16 rounded-xl object-cover border border-bhookzy-border bg-orange-50 shrink-0">
        <div class="flex-1 min-w-0">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <span class="font-display font-extrabold text-sm">${esc(co.order_code)}</span>
            ${co.is_eligible_hot_deal
              ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">🔥 ELIGIBLE (PREPARED)</span>'
              : '<span class="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-[10px] font-extrabold">NOT PREPARED · SKIPPED</span>'}
          </div>
          <div class="font-extrabold text-bhookzy-charcoal mt-0.5 truncate">${esc(b.name)}</div>
          <div class="text-[11px] text-gray-600">Qty: <strong>${b.maxQty}</strong> · Orig Price: <strong>${rs(b.unitOrig)}</strong> · Status at cancel: <strong class="uppercase">${esc(String(co.prep_status_at_cancel).replace(/_/g, ' '))}</strong></div>
          <div class="text-[11px] text-gray-500">Cancelled by <strong>${esc(co.cancelled_by)}</strong> · ${dt(co.cancelled_at)}${co.cancel_reason ? ` · Reason: “${esc(co.cancel_reason)}”` : ''}</div>
        </div>
      </div>
      ${pending ? `<div class="flex gap-2 pt-1">
        <button type="button" data-act="ff-open-modal" data-id="${co.id}" class="flex-1 py-2 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold shadow">🔥 ADD TO HOT DEAL</button>
        <button type="button" data-act="ff-decline" data-id="${co.id}" class="px-3.5 py-2 rounded-xl bg-white border border-bhookzy-border text-gray-700 font-extrabold hover:bg-gray-50">Not Interested</button>
      </div>` : `<div class="text-[11px] font-bold text-gray-600 pt-1 border-t border-bhookzy-border/60">Decision: <span class="text-bhookzy-charcoal">${esc(String(co.owner_decision).replace(/_/g, ' '))}</span>${co.linked_deal_code ? ` · Deal <strong>${esc(co.linked_deal_code)}</strong> (${esc(co.linked_deal_status)})` : ''}</div>`}
    </div>`;
  }

  function renderHotDealModal() {
    const root = $('ffModalRoot');
    if (!root) return;
    const m = STATE.ffModal;
    if (!m) { root.innerHTML = ''; return; }
    const s = (STATE.ff && STATE.ff.settings) || { min_discount_pct: 20, max_discount_pct: 80, allowed_durations: [1, 2] };
    const minD = Number(s.min_discount_pct ?? 20);
    const maxD = Number(s.max_discount_pct ?? 80);
    const presets = [50, 60, 70, 80].filter((x) => x >= minD && x <= maxD);
    if (!presets.length) presets.push(maxD);
    const durations = Array.isArray(s.allowed_durations) && s.allowed_durations.length ? s.allowed_durations : [1, 2];
    const disc = Math.max(minD, Math.min(maxD, Number(m.discount_percent) || maxD));
    const hotPrice = Math.max(1, Math.round((m.unitOrig * (100 - disc)) / 100));
    const saved = Math.max(0, m.unitOrig - hotPrice);

    root.innerHTML = `<div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div class="bg-white w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 space-y-4">
        <div class="flex items-center justify-between gap-2 border-b border-bhookzy-border pb-3">
          <div>
            <h3 class="font-display font-extrabold text-base">🔥 Publish Flash Feast Hot Deal</h3>
            <p class="text-[11px] text-gray-500">From cancelled order ${esc(m.order_code)} · Admin limit: ${minD}%–${maxD}% OFF</p>
          </div>
          <button type="button" data-act="ff-close-modal" class="w-8 h-8 rounded-full bg-gray-100 font-bold text-xs">✕</button>
        </div>
        <div class="flex items-center gap-3 p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border">
          <img src="${esc(m.img)}" alt="" class="w-14 h-14 rounded-xl object-cover shrink-0">
          <div class="min-w-0 text-xs">
            <div class="font-extrabold text-sm truncate">${esc(m.name)}</div>
            <div class="text-gray-600">Original Price: <strong>${rs(m.unitOrig)}</strong> · Max Qty: <strong>${m.maxQty}</strong></div>
          </div>
        </div>
        <form data-submit="ff-publish" class="space-y-3.5 text-xs">
          <div>
            <span class="block font-bold text-gray-700 mb-1.5">Choose Discount % (${minD}% – ${maxD}%)</span>
            <div class="flex flex-wrap gap-1.5 mb-2">
              ${presets.map((p) => `<button type="button" data-act="ff-preset" data-pct="${p}" class="px-3 py-1.5 rounded-xl font-extrabold border ${disc === p ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white text-gray-700 border-bhookzy-border'}">${p}% OFF</button>`).join('')}
            </div>
            <input type="number" name="discount_percent" min="${minD}" max="${maxD}" value="${disc}" data-ff-input="discount" required class="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-extrabold text-sm">
          </div>
          <div class="rounded-2xl bg-gradient-to-r from-emerald-50 to-amber-50 border border-emerald-200 p-3 grid grid-cols-3 text-center">
            <div><div class="text-[10px] text-gray-500 font-bold">Original</div><div class="font-display font-extrabold text-sm line-through text-gray-500">${rs(m.unitOrig)}</div></div>
            <div><div class="text-[10px] text-emerald-700 font-bold">Hot Deal Price</div><div id="ffCalcPrice" class="font-display font-extrabold text-lg text-bhookzy-crimson">${rs(hotPrice)}</div></div>
            <div><div class="text-[10px] text-emerald-700 font-bold">Discount</div><div id="ffCalcPct" class="font-display font-extrabold text-sm text-emerald-800">${disc}% OFF (Save ${rs(saved)})</div></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="font-bold text-gray-700">Available Qty (1–${m.maxQty})</span>
              <input type="number" name="qty" min="1" max="${m.maxQty}" value="${m.maxQty}" required class="mt-1 w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
            </label>
            <label class="block"><span class="font-bold text-gray-700">Duration</span>
              <select name="duration_hours" class="mt-1 w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
                ${durations.map((h) => `<option value="${h}">${h} Hour${h > 1 ? 's' : ''}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3 space-y-2">
            <div class="font-extrabold text-amber-950">🛡️ Mandatory Food Safety Confirmation</div>
            <label class="flex items-start gap-2 cursor-pointer"><input type="checkbox" name="safety1" required class="mt-0.5 accent-emerald-600"><span class="font-semibold text-gray-800">I confirm this food was freshly prepared, never delivered or handed to any customer, and passes hygiene checks.</span></label>
            <label class="flex items-start gap-2 cursor-pointer"><input type="checkbox" name="safety2" required class="mt-0.5 accent-emerald-600"><span class="font-semibold text-gray-800">I confirm this food is stored safely and within safe holding time.</span></label>
            <input type="text" name="safety_notes" maxlength="250" placeholder="Optional storage note (e.g. Kept hot in sealed container)" class="w-full px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-[11px]">
          </div>
          <div class="flex gap-2">
            <button type="button" data-act="ff-close-modal" class="px-4 py-2.5 rounded-xl bg-gray-100 font-extrabold">Cancel</button>
            <button type="submit" class="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold shadow-md">🔥 Publish Hot Deal Live →</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function renderTermsHtml(text) {
    return String(text || '').split('\n').map((line) => {
      const t = line.trim();
      if (!t) return '<div class="h-2"></div>';
      if (/^\d+\.\s/.test(t)) return `<h4 class="font-display font-extrabold text-sm text-bhookzy-charcoal mt-3 mb-1">${esc(t)}</h4>`;
      return `<p class="text-xs text-gray-700 leading-relaxed font-medium">${esc(t)}</p>`;
    }).join('');
  }

  function renderGuestNav() {
    const v = STATE.guestView;
    const btn = (id, label) => `<button type="button" data-act="guest-tab" data-view="${id}" class="px-4 py-2 rounded-xl text-xs font-extrabold transition ${
      v === id ? 'bg-bhookzy-charcoal text-white shadow' : 'bg-white text-gray-700 border border-bhookzy-border hover:bg-gray-50'
    }">${label}</button>`;
    return `<div class="flex flex-wrap gap-2">${btn('overview', '📋 Overview & Terms')}${btn('register', '🏪 Register Restaurant')}${btn('login', '🔐 Kitchen Sign In')}</div>`;
  }

  function renderGuestOverview() {
    const prog = STATE.program || {};
    const share = Number(prog.partner_share_pct ?? 85);
    const fee = 100 - share;
    const reqDocs = [
      'Outlet / Stall / Restaurant Name',
      'Vendor Type (Restaurant, Local Stall, Food Cart, Outlet)',
      '14-Digit FSSAI Number (Optional for Street Stalls & Food Carts)',
      'Owner Name, Mobile Number, Email & Ranchi Locality',
      'Veg / Non-Veg Food Classification & Service Areas',
    ];
    return `
      <section class="rounded-3xl bg-gradient-to-br from-bhookzy-charcoal via-[#231917] to-[#3B1712] text-white p-5 sm:p-7 shadow-xl border border-amber-400/20">
        <div class="grid md:grid-cols-12 gap-6 items-center">
          <div class="md:col-span-7 space-y-3">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-extrabold">
              🏪 Vendor &amp; Restaurant Partner Program
            </span>
            <h1 class="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
              Keep <span class="text-amber-300">${share}% of Every Order</span> — Restaurants, Local Food &amp; Street Stalls
            </h1>
            <p class="text-xs sm:text-sm text-gray-200 leading-relaxed">
              Whether you run a full Restaurant, Cloud Kitchen, Street Food Stall, or Food Cart in Ranchi — publish your menu, accept orders in real time, and get direct payouts. On ₹100 net food value, <strong>₹${share} is yours</strong> and ₹${fee} platform fee applies.
            </p>
            <div class="flex flex-wrap gap-2.5 pt-1">
              <button type="button" data-act="guest-tab" data-view="register" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs sm:text-sm font-extrabold shadow-lg">Register Restaurant / Local Stall →</button>
              <button type="button" data-act="guest-tab" data-view="login" class="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-bold border border-white/20">Vendor Sign In</button>
            </div>
            <p class="text-[11px] text-amber-200/90 pt-1">ⓘ ${esc(prog.policy_notice || '')}</p>
          </div>
          <div class="md:col-span-5 grid grid-cols-2 gap-3">
            <div class="rounded-2xl bg-white/10 border border-emerald-400/40 p-4 text-center">
              <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-300">Vendor Share</div>
              <div class="font-display text-4xl font-extrabold text-white mt-1">${share}%</div>
              <div class="text-[11px] text-gray-200 mt-1">Net food value</div>
            </div>
            <div class="rounded-2xl bg-white/5 border border-white/15 p-4 text-center">
              <div class="text-[11px] font-bold uppercase tracking-wider text-gray-300">Platform Fee</div>
              <div class="font-display text-4xl font-extrabold text-amber-200 mt-1">${fee}%</div>
              <div class="text-[11px] text-gray-300 mt-1">Tech & operations</div>
            </div>
          </div>
        </div>
      </section>
      ${renderGuestNav()}
      <div class="grid md:grid-cols-12 gap-4">
        <section class="md:col-span-5 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3 shadow-sm">
          <h2 class="font-display font-extrabold text-base">Simple Vendor Onboarding</h2>
          <ul class="space-y-2">${reqDocs.map((d) => `<li class="flex items-start gap-2 text-xs font-semibold text-gray-700"><span class="text-emerald-600 font-extrabold">✓</span><span>${esc(d)}</span></li>`).join('')}</ul>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-[11px] text-emerald-900 font-semibold">⚡ Fast Local Onboarding: Street stalls &amp; food carts can register even without a 14-digit FSSAI certificate!</div>
          <button type="button" data-act="guest-tab" data-view="register" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold shadow">Register Your Outlet →</button>
        </section>
        <section class="md:col-span-7 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3 shadow-sm">
          <div class="flex items-center justify-between gap-2 border-b border-bhookzy-border pb-3">
            <div>
              <h2 class="font-display font-extrabold text-base">Vendor &amp; Restaurant Partner – Terms &amp; Conditions</h2>
              <p class="text-[11px] text-gray-500">Company Policy · Version ${esc(prog.policy_version || '1.0')}</p>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-extrabold">Veg &amp; Non-Veg</span>
          </div>
          <div class="max-h-[420px] overflow-y-auto pr-1">${renderTermsHtml(prog.terms_text)}</div>
        </section>
      </div>
    `;
  }

  function renderRegisterForm() {
    const prog = STATE.program || {};
    const areas = (STATE.areas || []).map((a) => String(a.short_name || a.name || '').replace(/,\s*ranchi$/i, '').trim()).filter(Boolean);
    const defaultAreas = areas.length ? areas : ['Morabadi', 'Lalpur', 'Kanke Road', 'Harmu', 'Main Road', 'Doranda'];
    const cls = 'mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';
    return `
      ${renderGuestNav()}
      <form data-submit="register" class="bg-white rounded-3xl border border-bhookzy-border p-5 sm:p-7 space-y-5 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-bhookzy-border pb-4">
          <div>
            <h2 class="font-display font-extrabold text-xl">Vendor &amp; Restaurant Registration</h2>
            <p class="text-xs text-gray-500 mt-0.5">Open for Restaurants, Local Restaurants, Street Food Stalls, Food Carts &amp; Outlets. Share: <strong>${Number(prog.partner_share_pct ?? 85)}%</strong> to your outlet.</p>
          </div>
          <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">⚡ Fast Approval</span>
        </div>

        <div class="grid sm:grid-cols-2 gap-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">Vendor / Outlet Type *</span>
            <select name="vendor_type" id="regVendorTypeSel" class="${cls}">${VENDOR_TYPES.map(([v, l]) => `<option value="${v}" ${STATE.defaultVendorType === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          </label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Food Menu Classification *</span>
            <select name="food_scope" class="${cls}"><option value="veg">🌿 Pure Veg Only</option><option value="non_veg">🍗 Non-Veg Only</option><option value="both">🌿🍗 Both Veg &amp; Non-Veg</option></select>
          </label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Outlet / Stall / Restaurant Name *</span><input name="restaurant_name" required minlength="2" maxlength="80" placeholder="e.g. Sharma Chaat Stall / Shudh Rasoi" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">FSSAI Licence Number <span id="fssaiHint" class="text-[11px] font-normal text-gray-500">(14 digits · Optional for stalls)</span></span><input name="fssai_number" id="regFssaiInput" inputmode="numeric" maxlength="14" placeholder="14-digit FSSAI (optional for street stalls)" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Owner Full Name *</span><input name="owner_name" required minlength="2" maxlength="80" placeholder="Owner name" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Mobile Number (10 digits) *</span><input name="phone" type="tel" required placeholder="9876543210" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Email ID *</span><input name="email" type="email" required placeholder="vendor@example.com" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Primary Ranchi Locality / Area *</span>
            <select name="city_area" class="${cls}">${defaultAreas.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}<option value="Other Ranchi">Other Ranchi Locality</option></select>
          </label>
          <div class="sm:col-span-2 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3 space-y-1.5">
            <span class="block text-xs font-bold text-gray-700">Areas Where Customers Can Discover &amp; Order From You (Optional)</span>
            <div class="flex flex-wrap gap-2.5">${defaultAreas.map((a) => `<label class="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer"><input type="checkbox" name="service_area_opt" value="${esc(a)}" class="w-4 h-4 accent-bhookzy-orange"> <span>${esc(a)}</span></label>`).join('')}</div>
          </div>
          <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Complete Stall / Kitchen Address *</span><input name="address" required minlength="5" maxlength="300" placeholder="Shop/Cart location, Road, Landmark, Ranchi" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Food Specialties (Optional)</span><input name="cuisine_text" maxlength="160" placeholder="Chaat, Momos, Rolls, Biryani, Thali" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">UPI ID for Payouts (Optional)</span><input name="upi_id" placeholder="vendor@okaxis (can add later)" class="${cls}"></label>
          <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Create Dashboard Password (min 8 chars, letters + number) *</span>
            <div class="relative mt-1"><input name="password" type="password" required minlength="8" class="w-full px-3 py-2.5 pr-16 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold"><button type="button" data-act="toggle-pw" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-gray-600 px-2 py-1">Show</button></div></label>
        </div>

        <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-4 space-y-3">
          <div class="text-xs font-extrabold">Vendor &amp; Restaurant Partner Terms &amp; Conditions (v${esc(prog.policy_version || '1.0')})</div>
          <div class="max-h-40 overflow-y-auto bg-white rounded-xl border border-bhookzy-border p-3">${renderTermsHtml(prog.terms_text)}</div>
          <label class="flex items-start gap-2.5 cursor-pointer">
            <input name="terms_accepted" type="checkbox" value="true" required class="mt-0.5 w-4 h-4 accent-bhookzy-crimson">
            <span class="text-xs font-bold text-gray-800">I confirm hygienic food preparation standards and accept the Partner Terms &amp; Conditions (${Number(prog.partner_share_pct ?? 85)}% Outlet Share).</span>
          </label>
        </div>

        <p id="regError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
        <button id="regSubmitBtn" type="submit" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-lg">Register Vendor / Kitchen Now →</button>
      </form>
    `;
  }

  function renderLoginForm() {
    return `
      ${renderGuestNav()}
      <div class="max-w-md mx-auto bg-white rounded-3xl border border-bhookzy-border p-6 space-y-5 shadow-sm">
        <div>
          <h2 class="font-display font-extrabold text-xl">Restaurant Partner Sign In</h2>
          <p class="text-xs text-gray-500 mt-0.5">Manage live orders, dishes, stock, and kitchen payouts.</p>
        </div>
        <form data-submit="login" class="space-y-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">Email ID or Mobile Number</span><input name="identifier" required class="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Password</span><div class="relative mt-1"><input name="password" type="password" required class="w-full px-3 py-2.5 pr-16 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold"><button type="button" data-act="toggle-pw" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-gray-600 px-2 py-1">Show</button></div></label>
          <p id="loginError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
          <button id="loginSubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-md">Sign In to Kitchen Dashboard →</button>
        </form>
      </div>
    `;
  }

  function renderDashboard() {
    const p = STATE.partner;
    const d = STATE.dash || { wallet: {}, orders: [], dishes: [], withdrawals: [], tickets: [], program: STATE.program || {} };
    const w = d.wallet || {};
    const prog = d.program || STATE.program || {};
    const share = Number(prog.partner_share_pct ?? 85);

    let alertBanner = '';
    if (p.status === 'pending') alertBanner = `<div class="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 font-semibold">⏳ <strong>KYC Verification Pending:</strong> Admin is verifying your FSSAI, PAN & Kitchen details. Once approved, your kitchen publishes live to Bhookzy!</div>`;
    else if (p.status === 'rejected') alertBanner = `<div class="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 font-semibold">✕ <strong>Rejected:</strong> ${esc(p.rejection_reason || '')}</div>`;
    else if (p.status === 'suspended') alertBanner = `<div class="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 font-semibold">⚠ <strong>Suspended:</strong> ${esc(p.rejection_reason || '')}</div>`;

    const ff = STATE.ff || { cancelled_orders: [], hot_deals: [], notifications: [], stats: {} };
    const eligPending = (ff.cancelled_orders || []).filter((co) => co.is_eligible_hot_deal && co.owner_decision === 'PENDING');
    const ffUnread = (ff.notifications || []).filter((n) => !n.is_read).length;

    const tabs = [
      ['orders', `📦 Live Orders (${(d.orders || []).length})`],
      ['flash', `🔥 Hot Deals${eligPending.length ? ` (${eligPending.length} new!)` : ff.stats?.active_deals ? ` (${ff.stats.active_deals})` : ''}`],
      ['menu', `🍽️ My Menu (${(d.dishes || []).length})`],
      ['reviews', `⭐ Reviews & Feedback (${(d.reviews_feedback || []).length})`],
      ['wallet', '🏦 Wallet & Withdrawals'],
      ['support', `🎧 Support (${(d.tickets || []).length})`],
      ['policies', '📜 Policies & KYC'],
    ];

    let tabBody = '';
    if (STATE.dashTab === 'orders') {
      const list = d.orders || [];
      tabBody = list.length ? `<div class="space-y-3">${list.map((o) => `
        <div class="rounded-2xl border ${['new', 'confirmed', 'preparing'].includes(o.status) ? 'border-amber-300 bg-amber-50/30' : 'border-bhookzy-border bg-white'} p-4 space-y-2 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap"><span class="font-display font-extrabold text-sm">${esc(o.order_code)}</span>${statusBadge(o.status)}</div>
            <div class="font-extrabold text-emerald-700">Your Share: ${rs(o.status === 'delivered' ? o.restaurant_net_earning : Math.round(((o.subtotal - (o.coupon_discount || 0)) * share) / 100))} <span class="text-gray-400 font-semibold">(${share}% of food ₹${o.subtotal - (o.coupon_discount || 0)})</span></div>
          </div>
          <div><strong>Customer:</strong> ${esc(o.customer_name)} · ${esc(o.address_area || '')}</div>
          <div class="bg-[#FAF8F5] rounded-xl p-2 border border-bhookzy-border/70 font-semibold">${esc(o.items_summary || '')}</div>
          ${o.rider_name ? `<div class="text-indigo-700 font-bold">🛵 Assigned Delivery Partner: ${esc(o.rider_name)} (${esc(o.rider_code)} · ${esc(o.rider_phone)})</div>` : '<div class="text-gray-400">Waiting for Delivery Partner claim…</div>'}
          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-bhookzy-border/60">
            <span class="text-[11px] text-gray-500">${dt(o.created_at)}</span>
            <div class="flex flex-wrap gap-1.5">
              ${p.status === 'approved' && o.status === 'new' ? `<button type="button" data-act="k-status" data-id="${o.id}" data-to="confirmed" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold">✓ Accept & Confirm</button>` : ''}
              ${p.status === 'approved' && o.status === 'confirmed' ? `<button type="button" data-act="k-status" data-id="${o.id}" data-to="preparing" class="px-3 py-1.5 rounded-xl bg-purple-600 text-white font-extrabold">🍳 Mark Preparing</button>` : ''}
              ${p.status === 'approved' && ['new', 'confirmed', 'preparing'].includes(o.status) ? `<button type="button" data-act="k-cancel" data-id="${o.id}" class="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">✖ Cancel</button>` : ''}
            </div>
          </div>
        </div>`).join('')}</div>` : '<div class="text-center py-8 text-xs text-gray-500">No orders yet for your kitchen.</div>';
    } else if (STATE.dashTab === 'flash') {
      const ffs = ff.stats || {};
      tabBody = `
        <div class="space-y-5">
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div class="rounded-2xl bg-orange-50 border border-orange-200 p-3"><div class="text-orange-800 font-bold">Eligible Cancelled</div><div class="font-display text-2xl font-extrabold text-orange-950">${Number(ffs.eligible_pending || 0)}</div></div>
            <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3"><div class="text-emerald-800 font-bold">Active Hot Deals</div><div class="font-display text-2xl font-extrabold text-emerald-950">${Number(ffs.active_deals || 0)}</div></div>
            <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3"><div class="text-amber-800 font-bold">Food Saved</div><div class="font-display text-2xl font-extrabold text-amber-950">${Number(ffs.portions_saved || 0)} qty</div></div>
            <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3"><div class="text-gray-600 font-bold">Hot Deal Sales</div><div class="font-display text-2xl font-extrabold">${rs(ffs.revenue || 0)}</div></div>
          </div>

          ${(ff.notifications || []).length ? `<div class="rounded-2xl border border-bhookzy-border bg-[#FAF8F5] p-3.5 space-y-2 text-xs">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display font-extrabold text-sm">🔔 Flash Feast Alerts ${ffUnread ? `<span class="px-2 py-0.5 rounded-full bg-bhookzy-crimson text-white text-[10px]">${ffUnread} UNREAD</span>` : ''}</h3>
              ${ffUnread ? '<button type="button" data-act="ff-read-notifs" class="text-[11px] font-extrabold text-bhookzy-crimson hover:underline">Mark all read</button>' : ''}
            </div>
            <div class="space-y-1.5 max-h-44 overflow-y-auto">${(ff.notifications || []).map((n) => `
              <div class="rounded-xl px-3 py-2 border ${n.is_read ? 'bg-white border-bhookzy-border/70 text-gray-600' : 'bg-amber-50 border-amber-300 text-bhookzy-charcoal'}">
                <div class="flex justify-between gap-2"><strong class="font-extrabold">${esc(n.title)}</strong><span class="text-[10px] text-gray-400 shrink-0">${dt(n.created_at)}</span></div>
                <div class="text-[11px]">${esc(n.message)}</div>
              </div>`).join('')}</div>
          </div>` : ''}

          <div class="space-y-2.5">
            <h3 class="font-display font-extrabold text-sm">Cancelled Orders (${(ff.cancelled_orders || []).length})</h3>
            ${(ff.cancelled_orders || []).length ? `<div class="grid md:grid-cols-2 gap-3">${(ff.cancelled_orders || []).map(renderCancelledCard).join('')}</div>` : '<div class="text-xs text-gray-500 py-4">No cancelled orders recorded for your kitchen yet.</div>'}
          </div>

          <div class="space-y-2.5">
            <h3 class="font-display font-extrabold text-sm">Published &amp; Past Hot Deals (${(ff.hot_deals || []).length})</h3>
            ${(ff.hot_deals || []).length ? `<div class="grid md:grid-cols-2 gap-3">${(ff.hot_deals || []).map((hd) => `
              <div class="rounded-2xl border ${hd.status === 'ACTIVE' ? 'border-emerald-300 bg-emerald-50/30' : 'border-bhookzy-border bg-white'} p-3.5 space-y-2 text-xs">
                <div class="flex items-start gap-3">
                  <img src="${esc(hd.food_image || '/logo.jpg')}" alt="" class="w-14 h-14 rounded-xl object-cover border border-bhookzy-border shrink-0">
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-1.5"><span class="font-display font-extrabold">${esc(hd.deal_code)}</span>${statusBadge(hd.status)}</div>
                    <div class="font-extrabold truncate mt-0.5">${esc(hd.food_name)}</div>
                    <div class="text-[11px]"><span class="line-through text-gray-400">${rs(hd.original_price)}</span> <strong class="text-bhookzy-crimson">${rs(hd.discounted_price)}</strong> <span class="font-extrabold text-emerald-700">(${hd.discount_percent}% OFF)</span></div>
                  </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-bhookzy-border/60 text-[11px]">
                  <span>Stock: <strong>${hd.available_qty}/${hd.initial_qty}</strong> · Sales: <strong>${rs(hd.revenue || 0)}</strong></span>
                  ${hd.status === 'ACTIVE' ? `<span class="font-extrabold text-bhookzy-crimson">⏳ <span data-ff-exp="${esc(hd.expires_at)}">${fmtCountdown(hd.expires_at)}</span></span>` : ''}
                </div>
                ${['ACTIVE', 'PENDING_APPROVAL'].includes(hd.status) ? `<button type="button" data-act="ff-deactivate" data-id="${hd.id}" class="w-full py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">Deactivate Deal</button>` : ''}
                ${hd.rejection_reason ? `<div class="text-[11px] text-rose-700 font-bold">Rejection reason: ${esc(hd.rejection_reason)}</div>` : ''}
              </div>`).join('')}</div>` : '<div class="text-xs text-gray-500 py-4">No Hot Deals published yet.</div>'}
          </div>
        </div>
      `;
    } else if (STATE.dashTab === 'menu') {
      const ed = STATE.editDish;
      const edVar = ed && ed.variants && ed.variants[0] ? ed.variants[0] : {};
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <form data-submit="${ed ? 'edit-dish' : 'add-dish'}" ${ed ? `data-id="${ed.id}"` : ''} class="md:col-span-5 rounded-2xl border ${ed ? 'border-amber-400 bg-amber-50/40' : 'border-bhookzy-border bg-[#FAF8F5]'} p-4 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display font-extrabold text-sm">${ed ? `Edit Dish: ${esc(ed.name)}` : 'Add New Dish (Veg or Non-Veg)'}</h3>
              ${ed ? '<button type="button" data-act="cancel-edit-dish" class="text-[11px] font-extrabold text-rose-600">✕ Cancel Edit</button>' : ''}
            </div>
            <label class="block"><span class="text-xs font-bold text-gray-700">Dish Name *</span><input name="name" required minlength="2" maxlength="120" value="${esc(ed ? ed.name : '')}" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></label>
            <div class="grid grid-cols-2 gap-2">
              <label class="block"><span class="text-xs font-bold text-gray-700">Category *</span><input name="category_name" required minlength="2" maxlength="60" value="${esc(ed ? ed.category_name : '')}" list="vendorCatsList" placeholder="e.g. Chaat / Momos / Chicken" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"><datalist id="vendorCatsList">${(d.categories || []).map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist></label>
              <label class="block"><span class="text-xs font-bold text-gray-700">Food Type *</span><select name="food_type" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${[['veg', '🌿 Veg'], ['non_veg', '🍗 Non-Veg'], ['egg', '🥚 Egg (Non-Veg)'], ['vegan', '🌱 Vegan']].map(([k, l]) => `<option value="${k}" ${(ed ? ed.food_type : (p.food_scope === 'non_veg' ? 'non_veg' : 'veg')) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <label class="block"><span class="text-xs font-bold text-gray-700">Selling Price (₹) *</span><input name="price" type="number" min="1" required value="${edVar.price || ''}" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"></label>
              <label class="block"><span class="text-xs font-bold text-gray-700">MRP (₹)</span><input name="mrp" type="number" min="1" value="${edVar.mrp || ''}" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"></label>
            </div>
            <label class="block"><span class="text-xs font-bold text-gray-700">Description</span><textarea name="description" rows="2" maxlength="500" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs">${esc(ed ? (ed.description || '') : '')}</textarea></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">${ed ? 'Replace Dish Photo (Optional)' : 'Dish Photo (Optional)'}</span><input name="image" type="file" accept="image/*" class="mt-1 block w-full text-xs"></label>
            <button type="submit" ${p.status !== 'approved' ? 'disabled' : ''} class="w-full py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold disabled:opacity-40">${ed ? 'Save Dish Changes →' : 'Add Dish to Website →'}</button>
          </form>
          <div class="md:col-span-7 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-display font-extrabold text-sm">Published Dishes (${(d.dishes || []).length})</h3>
              <form data-submit="add-cat" class="flex gap-1.5">
                <input name="name" required minlength="2" maxlength="60" placeholder="New category…" class="px-2.5 py-1 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold">
                <button type="submit" ${p.status !== 'approved' ? 'disabled' : ''} class="px-2.5 py-1 rounded-xl bg-bhookzy-charcoal text-white text-[11px] font-extrabold disabled:opacity-40">+ Cat</button>
              </form>
            </div>
            ${(d.dishes || []).length ? (d.dishes || []).map((dish) => `
              <div class="rounded-2xl border border-bhookzy-border p-3 flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0 flex-1">
                  <div class="font-extrabold truncate">${dish.food_type === 'non_veg' || dish.food_type === 'egg' ? '🍗' : '🌿'} ${esc(dish.name)}</div>
                  <div class="text-[11px] text-gray-500">${esc(dish.category_name)} · <strong>${dish.variants && dish.variants[0] ? rs(dish.variants[0].price) : ''}</strong></div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" data-act="edit-dish" data-id="${dish.id}" ${p.status !== 'approved' ? 'disabled' : ''} class="px-2.5 py-1.5 rounded-xl bg-gray-100 text-gray-800 text-[11px] font-extrabold">Edit</button>
                  <button type="button" data-act="toggle-stock" data-id="${dish.id}" data-stock="${dish.in_stock ? '0' : '1'}" ${p.status !== 'approved' ? 'disabled' : ''} class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold ${
                    dish.in_stock ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }">${dish.in_stock ? 'In Stock' : 'Out'}</button>
                  <button type="button" data-act="del-dish" data-id="${dish.id}" ${p.status !== 'approved' ? 'disabled' : ''} class="px-2 py-1.5 rounded-xl bg-rose-50 text-rose-700 text-[11px] font-extrabold">✕</button>
                </div>
              </div>`).join('') : '<div class="text-xs text-gray-500 py-6">No dishes yet. Add your first dish!</div>'}
          </div>
        </div>
      `;
    } else if (STATE.dashTab === 'wallet') {
      const minWd = Number(prog.min_withdrawal ?? 200);
      const canWd = p.status === 'approved' && (w.available_balance || 0) >= minWd;
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <div class="md:col-span-5 rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-[#FAF8F5]">
            <h3 class="font-display font-extrabold text-sm">Withdraw Kitchen Earnings</h3>
            <div class="space-y-1 text-xs">
              <div class="flex justify-between"><span class="text-gray-500">Total Net Earnings:</span><strong>${rs(w.total_earnings)}</strong></div>
              <div class="flex justify-between"><span class="text-gray-500">Paid Out:</span><strong>${rs(w.withdrawn_paid)}</strong></div>
              <div class="flex justify-between"><span class="text-gray-500">Pending Requests:</span><strong>${rs(w.withdrawn_pending)}</strong></div>
              <div class="flex justify-between border-t border-bhookzy-border pt-1.5 text-sm"><span class="font-bold">Available Balance:</span><strong class="text-emerald-700">${rs(w.available_balance)}</strong></div>
            </div>
            <form data-submit="withdraw" class="space-y-3">
              <label class="block"><span class="text-xs font-bold text-gray-700">Amount (Min ₹${minWd})</span><input name="amount" type="number" min="${minWd}" max="${Math.max(minWd, w.available_balance || 0)}" value="${Math.min(w.available_balance || minWd, w.available_balance || 0)}" required class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-bold"></label>
              <label class="block"><span class="text-xs font-bold text-gray-700">Payout Method</span><select name="payout_method" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold">${p.upi_id ? `<option value="upi">UPI (${esc(p.upi_id)})</option>` : ''}${p.bank_account_number ? `<option value="bank">Bank (${esc(p.bank_ifsc)} · ****${esc(String(p.bank_account_number).slice(-4))})</option>` : ''}</select></label>
              <button type="submit" ${canWd ? '' : 'disabled'} class="w-full py-2.5 rounded-xl bg-bhookzy-charcoal text-white text-xs font-extrabold disabled:opacity-40">Request Payout →</button>
            </form>
          </div>
          <div class="md:col-span-7 space-y-3">
            ${(w.daily || []).length ? `<div class="rounded-2xl border border-bhookzy-border p-3 bg-[#FAF8F5] space-y-1.5">
              <h3 class="font-display font-extrabold text-xs uppercase text-gray-600">📅 Daily Kitchen Earnings Breakdown</h3>
              <div class="overflow-x-auto"><table class="w-full text-left text-xs">
                <thead class="border-b border-bhookzy-border text-[11px] text-gray-500 uppercase"><tr><th class="py-1.5 pr-2">Date</th><th class="py-1.5 pr-2">Orders</th><th class="py-1.5 pr-2">Food Total</th><th class="py-1.5 pr-2">Fee (${100 - share}%)</th><th class="py-1.5 text-right">Kitchen (${share}%)</th></tr></thead>
                <tbody class="divide-y divide-bhookzy-border/50">${(w.daily || []).map((day) => `<tr><td class="py-1.5 pr-2 font-bold">${esc(day.date)}</td><td class="py-1.5 pr-2 font-extrabold">${day.orders}</td><td class="py-1.5 pr-2">${rs(day.food_total)}</td><td class="py-1.5 pr-2 text-gray-500">${rs(day.platform_fee)}</td><td class="py-1.5 text-right font-extrabold text-emerald-700">${rs(day.kitchen_earnings)}</td></tr>`).join('')}</tbody>
              </table></div>
            </div>` : ''}
            <h3 class="font-display font-extrabold text-sm">Payout History</h3>
            ${(d.withdrawals || []).length ? (d.withdrawals || []).map((wd) => `
              <div class="rounded-2xl border border-bhookzy-border p-3 flex items-center justify-between gap-2 text-xs">
                <div><div class="font-extrabold">${rs(wd.amount)} · ${esc(wd.payout_method.toUpperCase())}</div><div class="text-[11px] text-gray-500">${dt(wd.created_at)}${wd.transaction_ref ? ` · Ref: ${esc(wd.transaction_ref)}` : ''}</div></div>
                ${statusBadge(wd.status)}
              </div>`).join('') : '<div class="text-xs text-gray-500 py-6">No payout requests yet.</div>'}
          </div>
        </div>
      `;
    } else if (STATE.dashTab === 'reviews') {
      const revs = d.reviews_feedback || [];
      const avg = revs.length ? (revs.reduce((s, r) => s + Number(r.rating || 0), 0) / revs.length).toFixed(1) : '—';
      const privCount = revs.filter((r) => r.feedback_text).length;
      tabBody = `
        <div class="space-y-4">
          <div class="grid grid-cols-3 gap-2.5 text-xs">
            <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3"><div class="text-amber-900 font-bold">Kitchen Avg Rating</div><div class="font-display text-2xl font-extrabold text-bhookzy-charcoal">★ ${avg}</div></div>
            <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3"><div class="text-emerald-800 font-bold">Total Ratings</div><div class="font-display text-2xl font-extrabold text-emerald-950">${revs.length}</div></div>
            <div class="rounded-2xl bg-rose-50 border border-rose-200 p-3"><div class="text-rose-800 font-bold">Private Feedbacks</div><div class="font-display text-2xl font-extrabold text-rose-950">${privCount}</div></div>
          </div>
          ${revs.length ? `<div class="space-y-2.5">${revs.map((rv) => `
            <div class="rounded-2xl border border-bhookzy-border bg-white p-3.5 space-y-2 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-extrabold text-sm">${esc(rv.customer_name)}</span>
                  <span class="text-amber-500 font-extrabold">${'★'.repeat(rv.rating)}${'☆'.repeat(5 - rv.rating)}</span>
                  ${rv.order_code ? `<span class="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-bold text-[10px]">${esc(rv.order_code)}</span>` : ''}
                  ${rv.is_verified_order ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">✓ Delivered Order</span>' : ''}
                </div>
                <span class="text-[11px] text-gray-400">${dt(rv.created_at)}</span>
              </div>
              ${rv.comment ? `<div class="text-gray-800"><strong class="text-emerald-700">Public Review (on Bhookzy App):</strong> ${esc(rv.comment)}</div>` : ''}
              ${rv.feedback_text ? `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-950"><strong class="block text-[11px]">💬 Private Feedback for Your Kitchen:</strong>${esc(rv.feedback_text)}</div>` : ''}
              ${rv.partner_reply ? `<div class="rounded-xl bg-[#FAF8F5] border border-bhookzy-border p-2.5 text-gray-700"><strong>Your Reply:</strong> ${esc(rv.partner_reply)}</div>` : (p.status === 'approved' ? `
                <form data-submit="rev-reply" data-id="${rv.id}" class="flex gap-2 pt-1">
                  <input name="reply" required minlength="2" maxlength="500" placeholder="Reply to customer review / feedback..." class="flex-1 px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold">
                  <button type="submit" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-amber-300 font-extrabold text-xs shrink-0">Reply</button>
                </form>` : '')}
            </div>`).join('')}</div>` : '<div class="text-xs text-gray-500 py-8 text-center">No customer reviews or feedback yet. When delivered orders are rated by customers, their public review &amp; private kitchen feedback appear here!</div>'}
        </div>
      `;
    } else if (STATE.dashTab === 'support') {
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <form data-submit="ticket" class="md:col-span-5 rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-[#FAF8F5]">
            <h3 class="font-display font-extrabold text-sm">Raise Kitchen Support Ticket</h3>
            <label class="block"><span class="text-xs font-bold text-gray-700">Subject</span><input name="subject" required minlength="3" maxlength="120" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Message</span><textarea name="message" required minlength="5" maxlength="1000" rows="4" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs"></textarea></label>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold">Submit Ticket →</button>
          </form>
          <div class="md:col-span-7 space-y-2.5">
            <h3 class="font-display font-extrabold text-sm">Tickets</h3>
            ${(d.tickets || []).length ? (d.tickets || []).map((t) => `
              <div class="rounded-2xl border border-bhookzy-border p-3.5 space-y-1.5 text-xs">
                <div class="flex items-center justify-between"><span class="font-extrabold">${esc(t.subject)}</span>${statusBadge(t.status)}</div>
                <p class="text-gray-600">${esc(t.message)}</p>
                ${t.admin_reply ? `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-emerald-900"><strong>Admin:</strong> ${esc(t.admin_reply)}</div>` : ''}
              </div>`).join('') : '<div class="text-xs text-gray-500 py-6">No support tickets yet.</div>'}
          </div>
        </div>
      `;
    } else {
      const labels = { restaurant_photo: 'Kitchen Photo', owner_photo: 'Owner Photo', fssai: 'FSSAI', pan: 'PAN', aadhaar: 'Aadhaar' };
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <div class="md:col-span-5 space-y-3 text-xs">
            <div class="rounded-2xl border border-bhookzy-border p-4 bg-[#FAF8F5] space-y-1">
              <div><strong>Code:</strong> ${esc(p.partner_code)}</div>
              <div><strong>Kitchen:</strong> ${esc(p.restaurant_name)} (${esc(p.city_area)})</div>
              <div><strong>Owner:</strong> ${esc(p.owner_name)} · ${esc(p.phone)}</div>
              <div><strong>FSSAI Licence:</strong> ${esc(p.fssai_number)}</div>
              ${p.upi_id ? `<div><strong>UPI ID:</strong> ${esc(p.upi_id)}</div>` : ''}
            </div>
            ${(p.documents || []).length ? `<div class="grid grid-cols-2 gap-2">
              ${(p.documents || []).map((k) => `<a href="/api/restaurant-partner/documents/${k}" target="_blank" rel="noopener" class="block rounded-xl border border-bhookzy-border p-2 text-center bg-white"><img src="/api/restaurant-partner/documents/${k}" alt="" class="w-full h-20 object-cover rounded-lg mb-1"><span class="font-bold">${esc(labels[k] || k)}</span></a>`).join('')}
            </div>` : ''}
          </div>
          <div class="md:col-span-7 space-y-2">
            <h3 class="font-display font-extrabold text-sm">Updated Company Policies (v${esc(prog.policy_version || '1.0')})</h3>
            <div class="rounded-2xl border border-bhookzy-border p-4 max-h-[380px] overflow-y-auto bg-white">${renderTermsHtml(prog.terms_text)}</div>
          </div>
        </div>
      `;
    }

    return `
      <section class="rounded-3xl bg-white border border-bhookzy-border p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h1 class="font-display font-extrabold text-lg">${esc(p.restaurant_name)}</h1>
              <span class="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">${esc(vendorTypeLabel(p.vendor_type))}</span>
              ${statusBadge(p.status)}
            </div>
            <p class="text-xs text-gray-500 font-semibold">${esc(p.partner_code)} · ${esc(p.owner_name)} · ${esc(p.city_area)}${p.fssai_number ? ` · FSSAI: ${esc(p.fssai_number)}` : ''}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${p.status === 'approved' ? `
              <button type="button" data-act="toggle-online" class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 ${
                p.is_online ? 'bg-emerald-600 text-white border-emerald-700 shadow' : 'bg-white text-gray-700 border-bhookzy-border'
              }"><span class="w-2 h-2 rounded-full ${p.is_online ? 'bg-lime-300 animate-pulse' : 'bg-gray-400'}"></span>${p.is_online ? 'Kitchen Online · Orders ON' : 'Offline · Turn Kitchen ON'}</button>
              ${STATE.notifPerm !== 'granted' && STATE.notifPerm !== 'unsupported' ? `<button type="button" data-act="enable-alerts" class="px-3 py-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold">🔔 Enable Alerts</button>` : ''}
            ` : ''}
            <button type="button" data-act="test-sound" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-extrabold hover:bg-gray-100">🔊 Test Sound</button>
            <button type="button" data-act="refresh" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-extrabold">↻ Refresh</button>
          </div>
        </div>
        ${alertBanner}
        ${p.status === 'approved' && eligPending.length ? `
          <div class="rounded-2xl border border-orange-300 bg-gradient-to-r from-orange-50 to-amber-50 p-4 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-display font-extrabold text-sm flex items-center gap-1.5">🔥 Cancelled Food Ready for Flash Feast Hot Deal <span class="px-2 py-0.5 rounded-full bg-bhookzy-orange text-white text-[10px]">${eligPending.length} READY</span></h2>
              <button type="button" data-act="dash-tab" data-tab="flash" class="text-[11px] font-extrabold text-bhookzy-crimson hover:underline">Manage All →</button>
            </div>
            <div class="grid sm:grid-cols-2 gap-2.5">${eligPending.slice(0, 4).map(renderCancelledCard).join('')}</div>
          </div>
        ` : ''}
        ${p.status === 'approved' ? (() => {
          const incoming = (d.orders || []).filter((o) => ['new', 'pending_confirmation'].includes(o.status));
          return incoming.length ? `
            <div class="rounded-2xl border border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 p-4 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <h2 class="font-display font-extrabold text-sm flex items-center gap-1.5">🔔 Incoming New Kitchen Orders <span class="px-2 py-0.5 rounded-full bg-bhookzy-crimson text-white text-[10px]">${incoming.length} NEW</span></h2>
                <span class="text-[11px] text-gray-600 font-semibold">Selected for ${esc(p.restaurant_name)}</span>
              </div>
              <div class="grid sm:grid-cols-2 gap-2.5">
                ${incoming.map((io) => `
                  <div class="rounded-2xl bg-white border border-amber-300 p-3.5 shadow-sm space-y-2 text-xs">
                    <div class="flex items-center justify-between gap-2"><span class="font-display font-extrabold text-sm">${esc(io.order_code)}</span><span class="font-extrabold text-emerald-700">${rs(io.total)}</span></div>
                    <div class="font-bold text-gray-800">${esc(io.customer_name)} · ${esc(io.address_area || '')}</div>
                    <div class="text-[11px] text-gray-600 truncate">${esc(io.items_summary || '')}</div>
                    <button type="button" data-act="k-status" data-id="${io.id}" data-to="confirmed" class="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 text-white font-extrabold shadow">✅ Accept Order & Start →</button>
                  </div>`).join('')}
              </div>
            </div>
          ` : '';
        })() : ''}
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5"><div class="text-[11px] font-bold text-emerald-800">Today's Orders (Aaj)</div><div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${Number(w.today_orders || 0)} <span class="text-xs font-bold">· ${rs(w.today_earnings)}</span></div><div class="text-[10.5px] text-emerald-800 mt-0.5">Platform Fee: ${rs(w.today_platform_fee)}</div></div>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5"><div class="text-[11px] font-bold text-emerald-800">Wallet Balance Due</div><div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${rs(w.available_balance)}</div></div>
          <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Lifetime Earned (${Number(w.delivered_count || 0)})</div><div class="font-display text-2xl font-extrabold mt-0.5">${rs(w.total_earnings)}</div></div>
          <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3.5"><div class="text-[11px] font-bold text-amber-800">Kitchen Share</div><div class="font-display text-2xl font-extrabold text-amber-900 mt-0.5">${share}%</div></div>
        </div>
      </section>
      <section class="bg-white rounded-3xl border border-bhookzy-border p-4 sm:p-5 shadow-sm space-y-4">
        <div class="flex gap-2 overflow-x-auto pb-1">
          ${tabs.map(([id, label]) => `<button type="button" data-act="dash-tab" data-tab="${id}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition ${
            STATE.dashTab === id ? 'bg-bhookzy-charcoal text-white shadow' : 'bg-[#FAF8F5] text-gray-700 border border-bhookzy-border'
          }">${label}</button>`).join('')}
        </div>
        ${tabBody}
      </section>
    `;
  }

  function render() {
    const root = $('appRoot');
    const signOutBtn = $('hdrSignOutBtn');
    if (STATE.business?.name) $('hdrBrand').textContent = STATE.business.name;
    if (STATE.branding?.logo_url) $('hdrLogo').src = STATE.branding.logo_url;
    if (STATE.partner) {
      signOutBtn.classList.remove('hidden');
      root.innerHTML = renderDashboard();
      renderHotDealModal();
    } else {
      signOutBtn.classList.add('hidden');
      STATE.ffModal = null;
      renderHotDealModal();
      if (STATE.guestView === 'register') root.innerHTML = renderRegisterForm();
      else if (STATE.guestView === 'login') root.innerHTML = renderLoginForm();
      else root.innerHTML = renderGuestOverview();
    }
  }

  async function loadDashboard() {
    const [dash, ff] = await Promise.all([
      api('/api/restaurant-partner/dashboard'),
      api('/api/restaurant-partner/flash-feast').catch(() => null),
    ]);
    STATE.dash = dash;
    if (ff) {
      STATE.ff = ff;
      const topId = ff.notifications && ff.notifications[0] ? Number(ff.notifications[0].id) : 0;
      if (topId > STATE.knownNotifId) STATE.knownNotifId = topId;
    }
    STATE.knownOrderIds = new Set((STATE.dash.orders || []).filter((o) => ['new', 'pending_confirmation'].includes(o.status)).map((o) => o.id));
  }

  function stopPoll() {
    if (STATE.pollTimer) { clearInterval(STATE.pollTimer); STATE.pollTimer = null; }
  }

  function startPoll() {
    stopPoll();
    if (!STATE.partner || STATE.partner.status !== 'approved') return;
    STATE.pollTimer = setInterval(async () => {
      try {
        const res = await api('/api/restaurant-partner/orders/poll');
        const list = res.pending_orders || [];
        const newOnes = list.filter((x) => !STATE.knownOrderIds.has(x.id));
        const prevStr = [...STATE.knownOrderIds].sort().join(',');
        const nextStr = list.map((x) => x.id).sort().join(',');
        const latestNotif = res.flash_feast && res.flash_feast.latest_notif;
        const hasNewNotif = latestNotif && Number(latestNotif.id) > STATE.knownNotifId;
        if (newOnes.length || prevStr !== nextStr || hasNewNotif) {
          STATE.knownOrderIds = new Set(list.map((x) => x.id));
          await loadDashboard();
          render();
          if (newOnes.length) notifyNewKitchenOrders(newOnes);
          if (hasNewNotif) {
            playAlertRing();
            toast(latestNotif.title);
          }
        }
      } catch (_) { /* ignore */ }
    }, 5000);
  }

  async function boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/restaurant-partner/sw.js').then((r) => { STATE.swReg = r; }).catch(() => {});
    }
    try {
      const info = await api('/api/restaurant-partner/program-info');
      STATE.program = info.program;
      STATE.business = info.business;
      STATE.branding = info.branding;
      STATE.areas = Array.isArray(info.areas) ? info.areas : [];
    } catch (_) { /* ignore */ }

    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'register') STATE.guestView = 'register';
    else if (params.get('view') === 'login') STATE.guestView = 'login';
    if (params.get('vendor_type')) STATE.defaultVendorType = params.get('vendor_type');

    try {
      const me = await api('/api/restaurant-partner/me');
      STATE.partner = me.partner;
      if (me.program) STATE.program = me.program;
      await loadDashboard();
    } catch (_) {
      STATE.partner = null;
    }
    render();
    startPoll();
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'guest-tab') {
      STATE.guestView = btn.dataset.view || 'overview';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (act === 'dash-tab') {
      STATE.dashTab = btn.dataset.tab || 'orders';
      render();
    } else if (act === 'test-sound') {
      playAlertRing();
      toast('🔔 Kitchen order alert bell tested!');
    } else if (act === 'refresh') {
      await loadDashboard();
      render();
      startPoll();
      toast('Dashboard refreshed');
    } else if (act === 'toggle-pw') {
      const inp = btn.parentElement.querySelector('input');
      if (inp) {
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      }
    } else if (act === 'toggle-online') {
      try {
        btn.disabled = true;
        const r = await api('/api/restaurant-partner/online', { method: 'POST', body: { is_online: !STATE.partner.is_online } });
        STATE.partner.is_online = !!r.is_online;
        if (STATE.partner.is_online && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          try { STATE.notifPerm = await Notification.requestPermission(); } catch (_) { /* ignore */ }
        }
        render();
        startPoll();
        toast(STATE.partner.is_online ? '🟢 Kitchen Online! Accepting customer orders.' : '⚪ Kitchen set Offline.');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    } else if (act === 'enable-alerts') {
      if (typeof Notification !== 'undefined') {
        try {
          STATE.notifPerm = await Notification.requestPermission();
          playAlertRing();
          render();
        } catch (_) { /* ignore */ }
      }
    } else if (act === 'k-status') {
      try {
        btn.disabled = true;
        await api(`/api/restaurant-partner/orders/${btn.dataset.id}/status`, { method: 'POST', body: { to: btn.dataset.to } });
        await loadDashboard();
        render();
        toast('Order updated!');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    } else if (act === 'k-cancel') {
      const reason = prompt('Enter cancellation reason (shown to customer):');
      if (!reason || !reason.trim()) return;
      try {
        await api(`/api/restaurant-partner/orders/${btn.dataset.id}/status`, { method: 'POST', body: { to: 'cancelled', cancel_reason: reason.trim() } });
        await loadDashboard();
        render();
        toast('Order cancelled');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (act === 'toggle-stock') {
      try {
        await api(`/api/restaurant-partner/dishes/${btn.dataset.id}/toggle`, { method: 'POST', body: { in_stock: btn.dataset.stock === '1' } });
        await loadDashboard();
        render();
        toast('Dish stock updated on website!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (act === 'edit-dish') {
      const dish = ((STATE.dash && STATE.dash.dishes) || []).find((x) => String(x.id) === String(btn.dataset.id));
      if (dish) { STATE.editDish = dish; render(); }
    } else if (act === 'cancel-edit-dish') {
      STATE.editDish = null;
      render();
    } else if (act === 'del-dish') {
      if (!confirm('Remove this dish from your menu? Past order history stays intact.')) return;
      try {
        await api(`/api/restaurant-partner/dishes/${btn.dataset.id}`, { method: 'DELETE' });
        if (STATE.editDish && String(STATE.editDish.id) === String(btn.dataset.id)) STATE.editDish = null;
        await loadDashboard();
        render();
        toast('Dish removed');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (act === 'ff-open-modal') {
      const co = ((STATE.ff && STATE.ff.cancelled_orders) || []).find((x) => String(x.id) === String(btn.dataset.id));
      if (!co) return;
      const basis = cancelledBasis(co);
      const maxD = Number(STATE.ff?.settings?.max_discount_pct ?? 80);
      STATE.ffModal = { id: co.id, order_code: co.order_code, ...basis, discount_percent: Math.min(70, maxD) };
      renderHotDealModal();
    } else if (act === 'ff-close-modal') {
      STATE.ffModal = null;
      renderHotDealModal();
    } else if (act === 'ff-preset' && STATE.ffModal) {
      STATE.ffModal.discount_percent = Number(btn.dataset.pct);
      renderHotDealModal();
    } else if (act === 'ff-decline') {
      if (!confirm('Skip this cancelled food and mark Not Interested?')) return;
      try {
        btn.disabled = true;
        await api(`/api/restaurant-partner/cancelled-orders/${btn.dataset.id}/decline`, { method: 'POST', body: {} });
        await loadDashboard();
        render();
        toast('Marked Not Interested');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    } else if (act === 'ff-deactivate') {
      if (!confirm('Deactivate this Hot Deal so customers can no longer order it?')) return;
      try {
        btn.disabled = true;
        await api(`/api/restaurant-partner/hot-deals/${btn.dataset.id}/deactivate`, { method: 'POST', body: {} });
        await loadDashboard();
        render();
        toast('Hot Deal deactivated');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    } else if (act === 'ff-read-notifs') {
      await api('/api/restaurant-partner/flash-feast/notifications/read', { method: 'POST', body: {} }).catch(() => {});
      await loadDashboard();
      render();
    }
  });

  document.addEventListener('input', (e) => {
    const inp = e.target;
    if (inp.dataset.ffInput === 'discount' && STATE.ffModal) {
      const val = Number(inp.value);
      const calcP = $('ffCalcPrice');
      const calcPct = $('ffCalcPct');
      if (calcP && calcPct && val >= 1 && val <= 95) {
        const hp = Math.max(1, Math.round((STATE.ffModal.unitOrig * (100 - val)) / 100));
        calcP.textContent = rs(hp);
        calcPct.textContent = `${val}% OFF (Save ${rs(Math.max(0, STATE.ffModal.unitOrig - hp))})`;
      }
    }
  });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp.type === 'file' && inp.dataset.preview) {
      const img = $(inp.dataset.preview);
      const file = inp.files && inp.files[0];
      if (img && file) { img.src = URL.createObjectURL(file); img.classList.remove('hidden'); }
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-submit]');
    if (!form) return;
    e.preventDefault();
    const kind = form.dataset.submit;

    if (kind === 'register') {
      const errEl = $('regError');
      const btn = $('regSubmitBtn');
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Creating Kitchen Account…';
      try {
        const fd = new FormData(form);
        const body = Object.fromEntries(fd.entries());
        delete body.service_area_opt;
        body.service_areas = fd.getAll('service_area_opt');
        body.terms_accepted = fd.get('terms_accepted') === 'true';
        const res = await api('/api/restaurant-partner/register', { method: 'POST', body });
        STATE.partner = res.partner;
        await loadDashboard();
        render();
        toast('Outlet registered! Pending Admin verification.');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Register Vendor / Kitchen Now →';
      }
    } else if (kind === 'login') {
      const errEl = $('loginError');
      const btn = $('loginSubmitBtn');
      errEl.classList.add('hidden');
      btn.disabled = true;
      try {
        const fd = new FormData(form);
        const res = await api('/api/restaurant-partner/login', { method: 'POST', body: { identifier: fd.get('identifier'), password: fd.get('password') } });
        STATE.partner = res.partner;
        await loadDashboard();
        render();
        startPoll();
        toast(`Welcome back, ${res.partner.restaurant_name}!`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
      }
    } else if (kind === 'add-dish') {
      try {
        await api('/api/restaurant-partner/dishes', { method: 'POST', body: new FormData(form) });
        form.reset();
        await loadDashboard();
        render();
        toast('Dish published live to Bhookzy!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'edit-dish') {
      try {
        await api(`/api/restaurant-partner/dishes/${form.dataset.id}`, { method: 'PUT', body: new FormData(form) });
        STATE.editDish = null;
        await loadDashboard();
        render();
        toast('Dish changes saved!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'add-cat') {
      try {
        const fd = new FormData(form);
        await api('/api/restaurant-partner/categories', { method: 'POST', body: { name: fd.get('name') } });
        form.reset();
        await loadDashboard();
        render();
        toast('Category created!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'withdraw') {
      try {
        const fd = new FormData(form);
        await api('/api/restaurant-partner/withdrawals', { method: 'POST', body: { amount: Number(fd.get('amount')), payout_method: fd.get('payout_method') } });
        await loadDashboard();
        render();
        toast('Payout request submitted!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'ticket') {
      try {
        const fd = new FormData(form);
        await api('/api/restaurant-partner/tickets', { method: 'POST', body: { subject: fd.get('subject'), message: fd.get('message') } });
        await loadDashboard();
        render();
        toast('Ticket submitted');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'rev-reply') {
      try {
        const fd = new FormData(form);
        await api(`/api/restaurant-partner/reviews/${form.dataset.id}/reply`, { method: 'POST', body: { reply: fd.get('reply') } });
        await loadDashboard();
        render();
        toast('Reply posted!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'ff-publish' && STATE.ffModal) {
      try {
        const fd = new FormData(form);
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        const r = await api(`/api/restaurant-partner/cancelled-orders/${STATE.ffModal.id}/hot-deal`, {
          method: 'POST',
          body: {
            discount_percent: Number(fd.get('discount_percent')),
            duration_hours: Number(fd.get('duration_hours')),
            qty: Number(fd.get('qty')),
            safety_confirmed: !!fd.get('safety1') && !!fd.get('safety2'),
            safety_notes: fd.get('safety_notes') || '',
          },
        });
        STATE.ffModal = null;
        STATE.dashTab = 'flash';
        await loadDashboard();
        render();
        toast(r.deal?.status === 'PENDING_APPROVAL' ? 'Hot Deal submitted for Main Admin approval!' : `🔥 Hot Deal ${r.deal?.deal_code || ''} is LIVE!`);
      } catch (err) {
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = false;
        toast(err.message, true);
      }
    }
  });

  $('hdrSignOutBtn').addEventListener('click', async () => {
    stopPoll();
    await api('/api/restaurant-partner/logout', { method: 'POST' }).catch(() => {});
    STATE.partner = null;
    STATE.dash = null;
    STATE.guestView = 'overview';
    render();
    toast('Signed out');
  });

  boot();
})();
