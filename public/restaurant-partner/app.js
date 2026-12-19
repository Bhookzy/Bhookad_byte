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
    partner: null,
    dash: null,
    guestView: 'overview', // 'overview' | 'register' | 'login'
    dashTab: 'orders', // 'orders' | 'menu' | 'wallet' | 'support' | 'policies'
    knownOrderIds: new Set(),
    pollTimer: null,
    swReg: null,
    notifPerm: (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'),
  };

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

  function playAlertRing() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      [0, 0.2].forEach((offset, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(idx === 0 ? 784 : 1046.5, now + offset);
        gain.gain.setValueAtTime(0.24, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.22);
      });
    } catch (_) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate([300, 120, 300]); } catch (_) { /* ignore */ }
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
    };
    const cls = map[status] || 'bg-gray-100 text-gray-700 border-gray-200';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${cls}">${esc(String(status).replace(/_/g, ' ').toUpperCase())}</span>`;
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
      'Restaurant / Kitchen Name, Address & City Area',
      'Owner Full Name, Mobile Number & Email ID',
      'Google Maps Location Link & Cuisine Details',
      '14-Digit FSSAI Registration / Licence Number + Photo',
      'Restaurant Front / Kitchen Photo & Owner Photo',
      'PAN Card & Owner Aadhaar Card (Private KYC)',
      'Bank Account / UPI Payout Details',
    ];
    return `
      <section class="rounded-3xl bg-gradient-to-br from-bhookzy-charcoal via-[#231917] to-[#3B1712] text-white p-5 sm:p-7 shadow-xl border border-amber-400/20">
        <div class="grid md:grid-cols-12 gap-6 items-center">
          <div class="md:col-span-7 space-y-3">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-extrabold">
              🏪 Restaurant Partner Program – List Your Kitchen
            </span>
            <h1 class="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
              Keep <span class="text-amber-300">${share}% of Every Order</span> & Reach Pure-Veg Customers Online
            </h1>
            <p class="text-xs sm:text-sm text-gray-200 leading-relaxed">
              Manage your dishes, toggle stock live, receive instant mobile order alerts, and withdraw earnings directly to your Bank or UPI. On ₹100 net food value, <strong>₹${share} is yours</strong> and ₹${fee} platform fee applies.
            </p>
            <div class="flex flex-wrap gap-2.5 pt-1">
              <button type="button" data-act="guest-tab" data-view="register" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs sm:text-sm font-extrabold shadow-lg">Register Your Kitchen →</button>
              <button type="button" data-act="guest-tab" data-view="login" class="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-bold border border-white/20">Kitchen Sign In</button>
            </div>
            <p class="text-[11px] text-amber-200/90 pt-1">ⓘ ${esc(prog.policy_notice || '')}</p>
          </div>
          <div class="md:col-span-5 grid grid-cols-2 gap-3">
            <div class="rounded-2xl bg-white/10 border border-emerald-400/40 p-4 text-center">
              <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-300">Kitchen Share</div>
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
          <h2 class="font-display font-extrabold text-base">Required Restaurant KYC & Details</h2>
          <ul class="space-y-2">${reqDocs.map((d) => `<li class="flex items-start gap-2 text-xs font-semibold text-gray-700"><span class="text-emerald-600 font-extrabold">✓</span><span>${esc(d)}</span></li>`).join('')}</ul>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-[11px] text-emerald-900 font-semibold">🔒 Aadhaar, PAN & FSSAI images stay strictly confidential inside Admin verification storage.</div>
          <button type="button" data-act="guest-tab" data-view="register" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold shadow">Register Your Restaurant →</button>
        </section>
        <section class="md:col-span-7 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3 shadow-sm">
          <div class="flex items-center justify-between gap-2 border-b border-bhookzy-border pb-3">
            <div>
              <h2 class="font-display font-extrabold text-base">Restaurant Partner – Terms & Conditions</h2>
              <p class="text-[11px] text-gray-500">Company Policy · Version ${esc(prog.policy_version || '1.0')}</p>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-extrabold">Pure-Veg Standard</span>
          </div>
          <div class="max-h-[420px] overflow-y-auto pr-1">${renderTermsHtml(prog.terms_text)}</div>
        </section>
      </div>
    `;
  }

  function renderRegisterForm() {
    const prog = STATE.program || {};
    const cls = 'mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';
    const fileField = (name, label, hint) => `
      <label class="block rounded-2xl border border-dashed border-bhookzy-border bg-[#FAF8F5] p-3 hover:border-bhookzy-orange transition cursor-pointer">
        <span class="block text-xs font-extrabold text-gray-800">${label} *</span>
        <span class="block text-[11px] text-gray-500 mb-2">${hint}</span>
        <input name="${name}" type="file" accept="image/*" required data-preview="rprev_${name}" class="block w-full text-xs text-gray-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-extrabold file:bg-bhookzy-charcoal file:text-white">
        <img id="rprev_${name}" alt="" class="hidden mt-2 h-20 w-auto rounded-lg border border-bhookzy-border object-cover">
      </label>
    `;
    return `
      ${renderGuestNav()}
      <form data-submit="register" class="bg-white rounded-3xl border border-bhookzy-border p-5 sm:p-7 space-y-6 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-bhookzy-border pb-4">
          <div>
            <h2 class="font-display font-extrabold text-xl">Restaurant Partner Registration</h2>
            <p class="text-xs text-gray-500 mt-0.5">Submit your kitchen KYC details to go live on Bhookzy. Share: <strong>${Number(prog.partner_share_pct ?? 85)}%</strong> to your kitchen.</p>
          </div>
          <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">🔒 Confidential KYC</span>
        </div>

        <div class="grid sm:grid-cols-2 gap-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">Restaurant / Cloud Kitchen Name *</span><input name="restaurant_name" required minlength="2" maxlength="80" placeholder="e.g. Shudh Rasoi Kitchen" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Owner Full Name *</span><input name="owner_name" required minlength="2" maxlength="80" placeholder="Legal owner name" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Mobile Number (10 digits) *</span><input name="phone" type="tel" required placeholder="9876543210" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Email ID *</span><input name="email" type="email" required placeholder="kitchen@example.com" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Locality / Area *</span><input name="city_area" required minlength="2" maxlength="80" placeholder="e.g. Kanke Road, Ranchi" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Cuisine Specialties</span><input name="cuisine_text" maxlength="160" placeholder="North Indian, Pure Veg Thali, Chinese" class="${cls}"></label>
          <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Complete Kitchen Address *</span><input name="address" required minlength="10" maxlength="300" placeholder="Shop/Floor, Building, Road, Landmark, City, PIN" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Google Maps Link (https://)</span><input name="maps_url" type="url" placeholder="https://maps.google.com/..." class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Short Kitchen Description</span><input name="description" maxlength="400" placeholder="Pure-veg homemade hygienic dishes..." class="${cls}"></label>
          <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Create Dashboard Password (min 8 chars, letters + number) *</span>
            <div class="relative mt-1"><input name="password" type="password" required minlength="8" class="w-full px-3 py-2.5 pr-16 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold"><button type="button" data-act="toggle-pw" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-gray-600 px-2 py-1">Show</button></div></label>
        </div>

        <div class="grid sm:grid-cols-2 gap-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">14-Digit FSSAI Licence Number *</span><input name="fssai_number" required inputmode="numeric" maxlength="14" placeholder="14-digit FSSAI number" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">GSTIN (Optional)</span><input name="gst_number" maxlength="20" placeholder="If GST registered" class="${cls} uppercase"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Business / Owner PAN Card *</span><input name="pan_number" required maxlength="10" placeholder="ABCDE1234F" class="${cls} uppercase"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Owner 12-Digit Aadhaar Number *</span><input name="aadhaar_number" required inputmode="numeric" maxlength="14" placeholder="Stored masked & hashed" class="${cls}"></label>
        </div>

        <div class="grid sm:grid-cols-2 gap-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">UPI ID</span><input name="upi_id" placeholder="kitchen@okaxis" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Bank Account Holder</span><input name="bank_account_holder" maxlength="80" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Bank Account Number</span><input name="bank_account_number" inputmode="numeric" maxlength="20" class="${cls}"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Bank IFSC Code</span><input name="bank_ifsc" maxlength="11" class="${cls} uppercase"></label>
        </div>

        <div class="grid sm:grid-cols-2 gap-3.5">
          ${fileField('restaurant_photo', 'Restaurant / Kitchen Photo', 'Shown on storefront after approval')}
          ${fileField('owner_photo', 'Owner Photograph', 'Clear front-facing photo')}
          ${fileField('fssai', 'FSSAI Certificate Image', 'Clear FSSAI certificate photo')}
          ${fileField('pan', 'PAN Card Image', 'Clear PAN photo')}
          ${fileField('aadhaar', 'Owner Aadhaar Image', 'Clear Aadhaar photo')}
        </div>

        <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-4 space-y-3">
          <div class="text-xs font-extrabold">Restaurant Partner Terms & Conditions (v${esc(prog.policy_version || '1.0')})</div>
          <div class="max-h-44 overflow-y-auto bg-white rounded-xl border border-bhookzy-border p-3">${renderTermsHtml(prog.terms_text)}</div>
          <label class="flex items-start gap-2.5 cursor-pointer">
            <input name="terms_accepted" type="checkbox" value="true" required class="mt-0.5 w-4 h-4 accent-bhookzy-crimson">
            <span class="text-xs font-bold text-gray-800">I confirm 100% pure-veg compliance and accept the Restaurant Partner Terms & Conditions (${Number(prog.partner_share_pct ?? 85)}% Kitchen Share).</span>
          </label>
        </div>

        <p id="regError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
        <button id="regSubmitBtn" type="submit" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-lg">Submit Kitchen Registration →</button>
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

    const tabs = [
      ['orders', `📦 Live Orders (${(d.orders || []).length})`],
      ['menu', `🍽️ My Menu (${(d.dishes || []).length})`],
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
    } else if (STATE.dashTab === 'menu') {
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <form data-submit="add-dish" class="md:col-span-5 rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-[#FAF8F5]">
            <h3 class="font-display font-extrabold text-sm">Add New Pure-Veg Dish</h3>
            <label class="block"><span class="text-xs font-bold text-gray-700">Dish Name *</span><input name="name" required minlength="2" maxlength="120" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Category *</span><input name="category_name" required minlength="2" maxlength="60" placeholder="e.g. Paneer Specials / Thali" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></label>
            <div class="grid grid-cols-2 gap-2">
              <label class="block"><span class="text-xs font-bold text-gray-700">Selling Price (₹) *</span><input name="price" type="number" min="1" required class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"></label>
              <label class="block"><span class="text-xs font-bold text-gray-700">MRP (₹)</span><input name="mrp" type="number" min="1" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"></label>
            </div>
            <label class="block"><span class="text-xs font-bold text-gray-700">Description</span><textarea name="description" rows="2" maxlength="500" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs"></textarea></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Dish Photo (Optional)</span><input name="image" type="file" accept="image/*" class="mt-1 block w-full text-xs"></label>
            <button type="submit" ${p.status !== 'approved' ? 'disabled' : ''} class="w-full py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold disabled:opacity-40">Add Dish to Website →</button>
          </form>
          <div class="md:col-span-7 space-y-2">
            <h3 class="font-display font-extrabold text-sm">Published Dishes</h3>
            ${(d.dishes || []).length ? (d.dishes || []).map((dish) => `
              <div class="rounded-2xl border border-bhookzy-border p-3 flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                  <div class="font-extrabold truncate">${esc(dish.name)}</div>
                  <div class="text-[11px] text-gray-500">${esc(dish.category_name)} · <strong>${dish.variants && dish.variants[0] ? rs(dish.variants[0].price) : ''}</strong></div>
                </div>
                <button type="button" data-act="toggle-stock" data-id="${dish.id}" data-stock="${dish.in_stock ? '0' : '1'}" ${p.status !== 'approved' ? 'disabled' : ''} class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold ${
                  dish.in_stock ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                }">${dish.in_stock ? 'In Stock ✓' : 'Out of Stock'}</button>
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
          <div class="md:col-span-7 space-y-2">
            <h3 class="font-display font-extrabold text-sm">Payout History</h3>
            ${(d.withdrawals || []).length ? (d.withdrawals || []).map((wd) => `
              <div class="rounded-2xl border border-bhookzy-border p-3 flex items-center justify-between gap-2 text-xs">
                <div><div class="font-extrabold">${rs(wd.amount)} · ${esc(wd.payout_method.toUpperCase())}</div><div class="text-[11px] text-gray-500">${dt(wd.created_at)}${wd.transaction_ref ? ` · Ref: ${esc(wd.transaction_ref)}` : ''}</div></div>
                ${statusBadge(wd.status)}
              </div>`).join('') : '<div class="text-xs text-gray-500 py-6">No payout requests yet.</div>'}
          </div>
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
              <div><strong>FSSAI:</strong> ${esc(p.fssai_number)} · <strong>PAN:</strong> ${esc(p.pan_number)}</div>
              <div><strong>Aadhaar:</strong> ${esc(p.aadhaar_masked)}</div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              ${(p.documents || []).map((k) => `<a href="/api/restaurant-partner/documents/${k}" target="_blank" rel="noopener" class="block rounded-xl border border-bhookzy-border p-2 text-center bg-white"><img src="/api/restaurant-partner/documents/${k}" alt="" class="w-full h-20 object-cover rounded-lg mb-1"><span class="font-bold">${esc(labels[k] || k)}</span></a>`).join('')}
            </div>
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
              ${statusBadge(p.status)}
            </div>
            <p class="text-xs text-gray-500 font-semibold">${esc(p.partner_code)} · ${esc(p.owner_name)} · FSSAI: ${esc(p.fssai_number)}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${p.status === 'approved' ? `
              <button type="button" data-act="toggle-online" class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 ${
                p.is_online ? 'bg-emerald-600 text-white border-emerald-700 shadow' : 'bg-white text-gray-700 border-bhookzy-border'
              }"><span class="w-2 h-2 rounded-full ${p.is_online ? 'bg-lime-300 animate-pulse' : 'bg-gray-400'}"></span>${p.is_online ? 'Kitchen Online · Orders ON' : 'Offline · Turn Kitchen ON'}</button>
              ${STATE.notifPerm !== 'granted' && STATE.notifPerm !== 'unsupported' ? `<button type="button" data-act="enable-alerts" class="px-3 py-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold">🔔 Enable Alerts</button>` : ''}
            ` : ''}
            <button type="button" data-act="refresh" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-extrabold">↻ Refresh</button>
          </div>
        </div>
        ${alertBanner}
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
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5"><div class="text-[11px] font-bold text-emerald-800">Available Wallet</div><div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${rs(w.available_balance)}</div></div>
          <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Total Kitchen Earnings</div><div class="font-display text-2xl font-extrabold mt-0.5">${rs(w.total_earnings)}</div></div>
          <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Delivered Orders</div><div class="font-display text-2xl font-extrabold mt-0.5">${Number(w.delivered_count || 0)}</div></div>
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
    } else {
      signOutBtn.classList.add('hidden');
      if (STATE.guestView === 'register') root.innerHTML = renderRegisterForm();
      else if (STATE.guestView === 'login') root.innerHTML = renderLoginForm();
      else root.innerHTML = renderGuestOverview();
    }
  }

  async function loadDashboard() {
    STATE.dash = await api('/api/restaurant-partner/dashboard');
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
        if (newOnes.length || prevStr !== nextStr) {
          STATE.knownOrderIds = new Set(list.map((x) => x.id));
          await loadDashboard();
          render();
          if (newOnes.length) notifyNewKitchenOrders(newOnes);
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
    } catch (_) { /* ignore */ }

    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'register') STATE.guestView = 'register';
    else if (params.get('view') === 'login') STATE.guestView = 'login';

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
      btn.textContent = 'Submitting Kitchen KYC…';
      try {
        const res = await api('/api/restaurant-partner/register', { method: 'POST', body: new FormData(form) });
        STATE.partner = res.partner;
        await loadDashboard();
        render();
        toast('Kitchen registration submitted! Pending Admin verification.');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Submit Kitchen Registration →';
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
