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
    dashTab: 'deliveries', // 'deliveries' | 'earnings' | 'withdrawals' | 'support' | 'policies'
    knownAvailableIds: new Set(),
    pollTimer: null,
    swReg: null,
    notifPerm: (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'),
    gpsWatchId: null,
    gpsActive: false,
    lastGpsSentAt: 0,
  };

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
      const notes = [880, 1175, 1568, 880, 1175, 1568];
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
    } catch (_) { /* ignore autoplay restriction */ }
    try { if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]); } catch (_) { /* ignore */ }
  }

  async function notifyIncomingOrders(newOrders) {
    if (!newOrders.length) return;
    playAlertRing();
    const first = newOrders[0];
    const title = newOrders.length === 1
      ? `🛵 New Order ${first.order_code} · Earn ₹${first.estimated_earning}`
      : `🛵 ${newOrders.length} New Orders Waiting!`;
    const body = `${first.restaurant_name} → ${first.address_area || 'Delivery'} (Tap Accept before another partner claims it)`;
    toast(title);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        if (STATE.swReg && STATE.swReg.showNotification) {
          await STATE.swReg.showNotification(title, { body, icon: '/favicon.png', tag: 'bkz-new-order', renotify: true, data: { url: '/partner' } });
        } else {
          new Notification(title, { body, icon: '/favicon.png', tag: 'bkz-new-order' });
        }
      } catch (_) { /* ignore */ }
    }
  }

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
      err.code = data.code;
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
      out_for_delivery: 'bg-indigo-100 text-indigo-800 border-indigo-200',
      delivered: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      cancelled: 'bg-gray-100 text-gray-600 border-gray-200',
    };
    const labelMap = {
      pending: 'Pending Verification',
      approved: 'Verified Partner',
      rejected: 'Rejected',
      suspended: 'Suspended',
      paid: 'Paid',
      open: 'Open',
      in_progress: 'In Progress',
      resolved: 'Resolved',
      new: 'New',
      confirmed: 'Confirmed',
      preparing: 'Preparing',
      out_for_delivery: 'Out for Delivery',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
    };
    const cls = map[status] || 'bg-gray-100 text-gray-700 border-gray-200';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${cls}">${esc(labelMap[status] || status)}</span>`;
  }

  function renderTermsHtml(text) {
    const lines = String(text || '').split('\n');
    return lines.map((line) => {
      const t = line.trim();
      if (!t) return '<div class="h-2"></div>';
      if (/^\d+\.\s/.test(t)) return `<h4 class="font-display font-extrabold text-sm text-bhookzy-charcoal mt-3 mb-1">${esc(t)}</h4>`;
      if (t.startsWith('•') || t.startsWith('-')) return `<p class="text-xs text-gray-600 pl-3 leading-relaxed">${esc(t)}</p>`;
      return `<p class="text-xs text-gray-700 leading-relaxed font-medium">${esc(t)}</p>`;
    }).join('');
  }

  function renderCommissionHero(prog) {
    const pct = Number(prog?.commission_pct ?? 75);
    const comp = 100 - pct;
    const notice = prog?.policy_notice || `Policy changes include at least ${prog?.advance_notice_days ?? 7} days advance notice.`;
    return `
      <section class="rounded-3xl bg-gradient-to-br from-bhookzy-charcoal via-[#231917] to-[#3B1712] text-white p-5 sm:p-7 shadow-xl border border-amber-400/20">
        <div class="grid md:grid-cols-12 gap-6 items-center">
          <div class="md:col-span-7 space-y-3">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-extrabold">
              🛵 Delivery Partner Program – Join Our Network
            </span>
            <h1 class="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
              Earn <span class="text-amber-300">${pct}% of Delivery Charges</span> on Every Completed Order
            </h1>
            <p class="text-xs sm:text-sm text-gray-200 leading-relaxed">
              Transparent delivery-charge-based payouts. For example, on a ₹100 delivery charge, <strong>₹${pct} goes to you</strong> and ₹${comp} goes to the company. Product purchase value is never included in commission calculations.
            </p>
            <div class="flex flex-wrap gap-2.5 pt-1">
              <button type="button" data-act="guest-tab" data-view="register" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs sm:text-sm font-extrabold shadow-lg">
                Register as Partner →
              </button>
              <button type="button" data-act="guest-tab" data-view="login" class="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-bold border border-white/20">
                Partner Sign In
              </button>
            </div>
            <p class="text-[11px] text-amber-200/90 pt-1">ⓘ ${esc(notice)}</p>
          </div>
          <div class="md:col-span-5 grid grid-cols-2 gap-3">
            <div class="rounded-2xl bg-white/10 border border-emerald-400/40 p-4 text-center">
              <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-300">Delivery Partner</div>
              <div class="font-display text-4xl font-extrabold text-white mt-1">${pct}%</div>
              <div class="text-[11px] text-gray-200 mt-1">Share of delivery fee</div>
            </div>
            <div class="rounded-2xl bg-white/5 border border-white/15 p-4 text-center">
              <div class="text-[11px] font-bold uppercase tracking-wider text-gray-300">Company Share</div>
              <div class="font-display text-4xl font-extrabold text-amber-200 mt-1">${comp}%</div>
              <div class="text-[11px] text-gray-300 mt-1">Platform & operations</div>
            </div>
            <div class="col-span-2 rounded-2xl bg-black/30 border border-white/10 p-3 text-xs text-gray-200 flex items-center justify-between">
              <span>Example ₹100 Delivery Fee</span>
              <span class="font-extrabold text-emerald-300">Partner: ₹${pct} · Co: ₹${comp}</span>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderGuestNav() {
    const v = STATE.guestView;
    const tabBtn = (id, label) => `<button type="button" data-act="guest-tab" data-view="${id}" class="px-4 py-2 rounded-xl text-xs font-extrabold transition ${
      v === id ? 'bg-bhookzy-charcoal text-white shadow' : 'bg-white text-gray-700 border border-bhookzy-border hover:bg-gray-50'
    }">${label}</button>`;
    return `
      <div class="flex flex-wrap gap-2">
        ${tabBtn('overview', '📋 Overview & Terms')}
        ${tabBtn('register', '📝 Partner Registration')}
        ${tabBtn('login', '🔐 Partner Sign In')}
      </div>
    `;
  }

  function renderGuestOverview() {
    const prog = STATE.program || {};
    const docs = [
      'Full Name & Complete Address',
      'Mobile Number & Email ID',
      'Emergency Contact Number',
      'Profile Photograph (Live/Passport)',
      'Aadhaar Card (Identity Verification)',
      'PAN Card (Tax / Payout Compliance)',
      'Valid Driving Licence',
      'Vehicle Type & Registration Number',
      'Bank Account / UPI Payout Details',
    ];
    return `
      ${renderCommissionHero(prog)}
      ${renderGuestNav()}
      <div class="grid md:grid-cols-12 gap-4">
        <section class="md:col-span-5 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3 shadow-sm">
          <h2 class="font-display font-extrabold text-base">Required Documents & Details</h2>
          <p class="text-xs text-gray-500">Keep these ready before registering. Sensitive KYC docs (Aadhaar, PAN, Driving Licence) are stored privately and never displayed publicly.</p>
          <ul class="space-y-2">
            ${docs.map((d) => `<li class="flex items-start gap-2 text-xs font-semibold text-gray-700"><span class="text-emerald-600 font-extrabold">✓</span><span>${esc(d)}</span></li>`).join('')}
          </ul>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-[11px] text-emerald-900 font-semibold">
            🔒 Privacy Guarantee: Aadhaar numbers are masked (XXXX-XXXX-1234) and verified confidentially. Customers never see your KYC files.
          </div>
          <button type="button" data-act="guest-tab" data-view="register" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold shadow">
            Start Registration Now →
          </button>
        </section>
        <section class="md:col-span-7 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3 shadow-sm">
          <div class="flex items-center justify-between gap-2 border-b border-bhookzy-border pb-3">
            <div>
              <h2 class="font-display font-extrabold text-base">Delivery Partner – Terms & Conditions</h2>
              <p class="text-[11px] text-gray-500">Company Policy · Version ${esc(prog.policy_version || '1.0')}</p>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-extrabold">Mandatory Acceptance</span>
          </div>
          <div class="max-h-[420px] overflow-y-auto pr-1">
            ${renderTermsHtml(prog.terms_text)}
          </div>
        </section>
      </div>
    `;
  }

  function renderRegisterForm() {
    const prog = STATE.program || {};
    const inputCls = 'mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';
    const fileField = (name, label, hint) => `
      <label class="block rounded-2xl border border-dashed border-bhookzy-border bg-[#FAF8F5] p-3 hover:border-bhookzy-orange transition cursor-pointer">
        <span class="block text-xs font-extrabold text-gray-800">${label} *</span>
        <span class="block text-[11px] text-gray-500 mb-2">${hint}</span>
        <input name="${name}" type="file" accept="image/*" required data-preview="prev_${name}" class="block w-full text-xs text-gray-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-extrabold file:bg-bhookzy-charcoal file:text-white">
        <img id="prev_${name}" alt="" class="hidden mt-2 h-20 w-auto rounded-lg border border-bhookzy-border object-cover">
      </label>
    `;
    return `
      ${renderGuestNav()}
      <form id="partnerRegisterForm" data-submit="register" class="bg-white rounded-3xl border border-bhookzy-border p-5 sm:p-7 space-y-6 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-bhookzy-border pb-4">
          <div>
            <h2 class="font-display font-extrabold text-xl">Delivery Partner Registration</h2>
            <p class="text-xs text-gray-500 mt-0.5">All fields and KYC documents are compulsory for verification. You earn <strong>${Number(prog.commission_pct ?? 75)}%</strong> of delivery charges.</p>
          </div>
          <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">🔒 Private KYC Storage</span>
        </div>

        <div class="space-y-4">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-crimson">1. Personal & Contact Details</h3>
          <div class="grid sm:grid-cols-2 gap-3.5">
            <label class="block"><span class="text-xs font-bold text-gray-700">Full Name *</span>
              <input name="full_name" required minlength="2" maxlength="80" placeholder="As on Aadhaar / PAN" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Mobile Number (10 digits) *</span>
              <input name="phone" type="tel" required placeholder="9876543210" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Email ID *</span>
              <input name="email" type="email" required placeholder="partner@example.com" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Emergency Contact Number *</span>
              <input name="emergency_contact" type="tel" required placeholder="Family / alternate 10-digit number" class="${inputCls}"></label>
            <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Complete Current Address *</span>
              <input name="address" required minlength="10" maxlength="300" placeholder="House/Flat No, Street, Locality, City, PIN" class="${inputCls}"></label>
            <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Create Dashboard Password (min 8 chars, letters + number) *</span>
              <div class="relative mt-1">
                <input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="Create a strong password" class="w-full px-3 py-2.5 pr-16 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange">
                <button type="button" data-act="toggle-pw" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-gray-600 px-2 py-1">Show</button>
              </div></label>
          </div>
        </div>

        <div class="space-y-4">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-crimson">2. Identity & Vehicle Verification</h3>
          <div class="grid sm:grid-cols-2 gap-3.5">
            <label class="block"><span class="text-xs font-bold text-gray-700">Aadhaar Card Number (12 digits) *</span>
              <input name="aadhaar_number" required inputmode="numeric" maxlength="14" placeholder="12-digit Aadhaar (stored masked & hashed)" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">PAN Card Number *</span>
              <input name="pan_number" required maxlength="10" placeholder="ABCDE1234F" class="${inputCls} uppercase"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Driving Licence Number *</span>
              <input name="dl_number" required maxlength="25" placeholder="JH01 20200012345" class="${inputCls} uppercase"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Vehicle Type *</span>
              <select name="vehicle_type" required class="${inputCls}">
                <option value="Bike">Motorcycle / Bike</option>
                <option value="Scooter">Scooter</option>
                <option value="EV Scooter">EV Scooter</option>
                <option value="Cycle">Bicycle</option>
                <option value="Other">Other</option>
              </select></label>
            <label class="block sm:col-span-2"><span class="text-xs font-bold text-gray-700">Vehicle Registration Number *</span>
              <input name="vehicle_number" required maxlength="20" placeholder="JH01 AB 1234" class="${inputCls} uppercase"></label>
          </div>
        </div>

        <div class="space-y-4">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-crimson">3. Bank Account / UPI Payout Details</h3>
          <p class="text-[11px] text-gray-500">Provide your UPI ID and/or complete Bank Account details where delivery earnings will be transferred.</p>
          <div class="grid sm:grid-cols-2 gap-3.5">
            <label class="block"><span class="text-xs font-bold text-gray-700">UPI ID</span>
              <input name="upi_id" placeholder="yourname@okaxis / mobile@ybl" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Bank Account Holder Name</span>
              <input name="bank_account_holder" maxlength="80" placeholder="Account holder name" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Bank Account Number</span>
              <input name="bank_account_number" inputmode="numeric" maxlength="20" placeholder="Account number" class="${inputCls}"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Bank IFSC Code</span>
              <input name="bank_ifsc" maxlength="11" placeholder="SBIN0001234" class="${inputCls} uppercase"></label>
          </div>
        </div>

        <div class="space-y-4">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-crimson">4. Upload KYC Documents (Private & Confidential)</h3>
          <div class="grid sm:grid-cols-2 gap-3.5">
            ${fileField('photo', 'Profile Photograph', 'Clear front-facing photo (JPG/PNG/WebP)')}
            ${fileField('aadhaar', 'Aadhaar Card Image', 'Clear front photo for verification')}
            ${fileField('pan', 'PAN Card Image', 'Clear PAN card photo')}
            ${fileField('dl', 'Driving Licence Image', 'Clear valid Driving Licence photo')}
          </div>
        </div>

        <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-4 space-y-3">
          <div class="text-xs font-extrabold text-bhookzy-charcoal">Delivery Partner Terms & Conditions (v${esc(prog.policy_version || '1.0')})</div>
          <div class="max-h-48 overflow-y-auto bg-white rounded-xl border border-bhookzy-border p-3">
            ${renderTermsHtml(prog.terms_text)}
          </div>
          <label class="flex items-start gap-2.5 cursor-pointer">
            <input name="terms_accepted" type="checkbox" value="true" required class="mt-0.5 w-4 h-4 accent-bhookzy-crimson">
            <span class="text-xs font-bold text-gray-800 leading-snug">
              I have read, understood, and accept the Delivery Partner Terms & Conditions (${Number(prog.commission_pct ?? 75)}% share on delivery charges collected, KYC verification, and company policy rights).
            </span>
          </label>
        </div>

        <p id="regError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
        <button id="regSubmitBtn" type="submit" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-lg">
          Submit Registration & KYC Documents →
        </button>
      </form>
    `;
  }

  function renderLoginForm() {
    return `
      ${renderGuestNav()}
      <div class="max-w-md mx-auto bg-white rounded-3xl border border-bhookzy-border p-6 space-y-5 shadow-sm">
        <div>
          <h2 class="font-display font-extrabold text-xl">Delivery Partner Sign In</h2>
          <p class="text-xs text-gray-500 mt-0.5">Access your deliveries, 75% delivery fee earnings, wallet, and withdrawals.</p>
        </div>
        <form id="partnerLoginForm" data-submit="login" class="space-y-3.5">
          <label class="block"><span class="text-xs font-bold text-gray-700">Email ID or Mobile Number</span>
            <input name="identifier" required autocomplete="username" placeholder="Enter registered email or 10-digit phone" class="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange"></label>
          <label class="block"><span class="text-xs font-bold text-gray-700">Password</span>
            <div class="relative mt-1">
              <input name="password" type="password" required autocomplete="current-password" placeholder="Enter your password" class="w-full px-3 py-2.5 pr-16 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange">
              <button type="button" data-act="toggle-pw" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-gray-600 px-2 py-1">Show</button>
            </div></label>
          <p id="loginError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
          <button id="loginSubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-md">
            Sign In to Partner Dashboard →
          </button>
        </form>
        <div class="text-center text-xs text-gray-500 pt-1">
          New delivery partner? <button type="button" data-act="guest-tab" data-view="register" class="font-extrabold text-bhookzy-crimson hover:underline">Register here</button>
        </div>
      </div>
    `;
  }

  function renderDashboard() {
    const p = STATE.partner;
    const d = STATE.dash || { wallet: {}, deliveries: [], withdrawals: [], tickets: [], program: STATE.program || {} };
    const w = d.wallet || {};
    const prog = d.program || STATE.program || {};
    const pct = Number(prog.commission_pct ?? 75);

    let alertBanner = '';
    if (p.status === 'pending') {
      alertBanner = `<div class="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 font-semibold">⏳ <strong>KYC Verification Pending:</strong> Our admin team is reviewing your documents (Aadhaar, PAN, Driving Licence). Once approved, orders can be assigned to you and withdrawals unlocked.</div>`;
    } else if (p.status === 'rejected') {
      alertBanner = `<div class="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 font-semibold">✕ <strong>Registration Rejected:</strong> ${esc(p.rejection_reason || 'Please contact support for details.')}</div>`;
    } else if (p.status === 'suspended') {
      alertBanner = `<div class="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 font-semibold">⚠ <strong>Account Suspended:</strong> ${esc(p.rejection_reason || 'Contact Bhookzy Admin support.')}</div>`;
    }

    const tabs = [
      ['deliveries', `📦 My Deliveries (${(d.deliveries || []).length})`],
      ['earnings', '💰 My Earnings'],
      ['withdrawals', '🏦 Wallet & Withdrawal'],
      ['support', `🎧 Support (${(d.tickets || []).length})`],
      ['policies', '📜 Policies & KYC'],
    ];

    let tabBody = '';
    if (STATE.dashTab === 'deliveries') {
      const list = d.deliveries || [];
      tabBody = list.length ? `
        <div class="space-y-3">
          ${list.map((o) => {
            const active = !['delivered', 'cancelled'].includes(o.status);
            const canPickUp = p.status === 'approved' && ['confirmed', 'preparing'].includes(o.status);
            const canDeliver = p.status === 'approved' && o.status === 'out_for_delivery';
            const estEarn = Math.round(((o.delivery_fee || 0) * Number(o.commission_rate || pct)) / 100);
            return `
              <div class="rounded-2xl border ${active ? 'border-amber-300 bg-amber-50/30' : 'border-bhookzy-border bg-white'} p-4 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-display font-extrabold text-sm">${esc(o.order_code)}</span>
                    ${statusBadge(o.status)}
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-700">${o.payment_method === 'cod' ? 'Cash on Delivery' : 'UPI / Online'}</span>
                  </div>
                  <div class="text-xs font-extrabold text-emerald-700">
                    Your Share: ${rs(o.status === 'delivered' ? o.partner_earning : estEarn)} <span class="text-[10px] text-gray-500 font-semibold">(${Number(o.commission_rate || pct)}% of ₹${o.delivery_fee} fee)</span>
                  </div>
                </div>
                <div class="grid sm:grid-cols-2 gap-2 text-xs text-gray-700">
                  <div>
                    <div class="text-[10px] uppercase font-bold text-gray-400">Pickup Kitchen</div>
                    <div class="font-bold">${esc(o.restaurant_name)}</div>
                    ${o.restaurant_address ? `<div class="text-[11px] text-gray-500">${esc(o.restaurant_address)}</div>` : ''}
                    ${active ? `<a href="${esc(o.restaurant_maps_url || (o.restaurant_lat != null && o.restaurant_lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${o.restaurant_lat},${o.restaurant_lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((o.restaurant_name || '') + ' ' + (o.restaurant_address || 'Ranchi'))}`))}" target="_blank" rel="noopener" class="inline-block mt-1 text-[11px] font-extrabold text-blue-700 hover:underline">🗺️ Kitchen Map →</a>` : ''}
                  </div>
                  <div>
                    <div class="text-[10px] uppercase font-bold text-gray-400">Deliver To</div>
                    <div class="font-bold">${esc(o.customer_name)} · ${esc(o.customer_phone)}</div>
                    <div class="text-[11px] text-gray-500">${esc(o.delivery_address)}</div>
                    ${o.delivery_instructions ? `<div class="text-[11px] text-amber-700 font-semibold">Note: ${esc(o.delivery_instructions)}</div>` : ''}
                    ${active ? `<a href="${esc(o.customer_lat != null && o.customer_lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${o.customer_lat},${o.customer_lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((o.delivery_address || '') + ' Ranchi')}`)}" target="_blank" rel="noopener" class="inline-block mt-1 text-[11px] font-extrabold text-emerald-700 hover:underline">🗺️ Navigate to Customer →</a>` : ''}
                  </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-bhookzy-border/70 text-[11px] text-gray-500">
                  <span>Assigned: ${dt(o.partner_assigned_at || o.created_at)}${o.delivered_at ? ` · Delivered: ${dt(o.delivered_at)}` : ''}</span>
                  <div class="flex items-center gap-2">
                    ${canPickUp ? `<button type="button" data-act="order-status" data-id="${o.id}" data-to="out_for_delivery" class="px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-extrabold text-xs">Mark Picked Up / Out for Delivery</button>` : ''}
                    ${canDeliver ? `<button type="button" data-act="order-status" data-id="${o.id}" data-to="delivered" data-cod="${o.payment_method === 'cod' ? '1' : '0'}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold text-xs">Mark Delivered ✓</button>` : ''}
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : '<div class="text-center py-10 text-xs text-gray-500">No deliveries assigned yet. Once verified by Admin, orders assigned to you will appear here.</div>';
    } else if (STATE.dashTab === 'earnings') {
      const done = (d.deliveries || []).filter((x) => x.status === 'delivered');
      const daily = w.daily || [];
      tabBody = `
        <div class="space-y-4">
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900">
            <strong>Commission Formula:</strong> Partner earns <strong>${pct}%</strong> of eligible delivery charges collected (excluding product food value). Remaining <strong>${100 - pct}%</strong> is retained by the company.
          </div>
          ${daily.length ? `
            <div class="rounded-2xl border border-bhookzy-border p-3.5 bg-[#FAF8F5] space-y-2">
              <h3 class="font-display font-extrabold text-xs uppercase tracking-wider text-gray-600">📅 Daily Deliveries &amp; Settlement Breakdown</h3>
              <div class="overflow-x-auto"><table class="w-full text-left text-xs">
                <thead class="border-b border-bhookzy-border text-[11px] text-gray-500 uppercase"><tr><th class="py-1.5 pr-3">Date</th><th class="py-1.5 pr-3">Deliveries</th><th class="py-1.5 pr-3">Delivery Fee</th><th class="py-1.5 pr-3">Company (${100 - pct}%)</th><th class="py-1.5 text-right">Your Share (${pct}%)</th></tr></thead>
                <tbody class="divide-y divide-bhookzy-border/50">${daily.map((day) => `<tr><td class="py-2 pr-3 font-bold">${esc(day.date)}</td><td class="py-2 pr-3 font-extrabold">${day.deliveries}</td><td class="py-2 pr-3">${rs(day.delivery_fees)}</td><td class="py-2 pr-3 text-gray-500">${rs(day.company_share)}</td><td class="py-2 text-right font-extrabold text-emerald-700">${rs(day.partner_earnings)}</td></tr>`).join('')}</tbody>
              </table></div>
            </div>
          ` : ''}
          ${done.length ? `
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-bhookzy-border text-[11px] text-gray-500 uppercase">
                  <tr><th class="py-2 pr-3">Order</th><th class="py-2 pr-3">Delivered</th><th class="py-2 pr-3">Delivery Fee</th><th class="py-2 pr-3">Partner %</th><th class="py-2 text-right">Your Earning</th></tr>
                </thead>
                <tbody class="divide-y divide-bhookzy-border/60">
                  ${done.map((o) => `
                    <tr>
                      <td class="py-2.5 pr-3 font-extrabold">${esc(o.order_code)}</td>
                      <td class="py-2.5 pr-3 text-gray-500">${dt(o.delivered_at || o.created_at)}</td>
                      <td class="py-2.5 pr-3 font-semibold">${rs(o.delivery_fee)}</td>
                      <td class="py-2.5 pr-3 font-bold text-indigo-700">${Number(o.commission_rate || pct)}%</td>
                      <td class="py-2.5 text-right font-extrabold text-emerald-700">${rs(o.partner_earning)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="text-center py-8 text-xs text-gray-500">Complete your first delivery to view commission earnings here.</div>'}
        </div>
      `;
    } else if (STATE.dashTab === 'withdrawals') {
      const minWd = Number(prog.min_withdrawal ?? 100);
      const canWithdraw = p.status === 'approved' && (w.available_balance || 0) >= minWd;
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <div class="md:col-span-5 rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-[#FAF8F5]">
            <h3 class="font-display font-extrabold text-sm">Request Payout Withdrawal</h3>
            <div class="space-y-1 text-xs">
              <div class="flex justify-between"><span class="text-gray-500">Total Earned:</span><strong>${rs(w.total_earnings)}</strong></div>
              <div class="flex justify-between"><span class="text-gray-500">Paid Out:</span><strong>${rs(w.withdrawn_paid)}</strong></div>
              <div class="flex justify-between"><span class="text-gray-500">Pending Requests:</span><strong>${rs(w.withdrawn_pending)}</strong></div>
              <div class="flex justify-between border-t border-bhookzy-border pt-1.5 text-sm"><span class="font-bold">Available Wallet:</span><strong class="text-emerald-700">${rs(w.available_balance)}</strong></div>
            </div>
            <form data-submit="withdraw" class="space-y-3 pt-1">
              <label class="block"><span class="text-xs font-bold text-gray-700">Withdrawal Amount (Min ₹${minWd})</span>
                <input name="amount" type="number" min="${minWd}" max="${Math.max(minWd, w.available_balance || 0)}" value="${Math.min(w.available_balance || minWd, w.available_balance || 0)}" required class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-bold"></label>
              <label class="block"><span class="text-xs font-bold text-gray-700">Payout Method</span>
                <select name="payout_method" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold">
                  ${p.upi_id ? `<option value="upi">UPI (${esc(p.upi_id)})</option>` : ''}
                  ${p.bank_account_number ? `<option value="bank">Bank (${esc(p.bank_ifsc)} · ****${esc(String(p.bank_account_number).slice(-4))})</option>` : ''}
                </select></label>
              <button type="submit" ${canWithdraw ? '' : 'disabled'} class="w-full py-2.5 rounded-xl bg-bhookzy-charcoal text-white text-xs font-extrabold disabled:opacity-40">
                ${p.status !== 'approved' ? 'Account Verification Required' : (w.available_balance < minWd ? `Minimum ₹${minWd} Required` : 'Request Withdrawal →')}
              </button>
            </form>
          </div>
          <div class="md:col-span-7 space-y-2">
            <h3 class="font-display font-extrabold text-sm">Payout History</h3>
            ${(d.withdrawals || []).length ? (d.withdrawals || []).map((wd) => `
              <div class="rounded-2xl border border-bhookzy-border p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div class="font-extrabold">${rs(wd.amount)} via ${esc(wd.payout_method.toUpperCase())}</div>
                  <div class="text-[11px] text-gray-500">${dt(wd.created_at)}${wd.transaction_ref ? ` · Ref: ${esc(wd.transaction_ref)}` : ''}</div>
                  ${wd.admin_note ? `<div class="text-[11px] text-gray-600 mt-0.5">Note: ${esc(wd.admin_note)}</div>` : ''}
                </div>
                ${statusBadge(wd.status)}
              </div>
            `).join('') : '<div class="text-xs text-gray-500 py-6">No payout requests yet.</div>'}
          </div>
        </div>
      `;
    } else if (STATE.dashTab === 'support') {
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <form data-submit="ticket" class="md:col-span-5 rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-[#FAF8F5]">
            <h3 class="font-display font-extrabold text-sm">Raise Complaint / Support Ticket</h3>
            <label class="block"><span class="text-xs font-bold text-gray-700">Subject</span>
              <input name="subject" required minlength="3" maxlength="120" placeholder="e.g. Payout delay / Order issue / KYC update" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></label>
            <label class="block"><span class="text-xs font-bold text-gray-700">Describe Your Issue</span>
              <textarea name="message" required minlength="5" maxlength="1000" rows="4" placeholder="Include Order ID or payout details if applicable" class="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold"></textarea></label>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold">Submit Ticket →</button>
          </form>
          <div class="md:col-span-7 space-y-2.5">
            <h3 class="font-display font-extrabold text-sm">Your Tickets</h3>
            ${(d.tickets || []).length ? (d.tickets || []).map((t) => `
              <div class="rounded-2xl border border-bhookzy-border p-3.5 space-y-1.5 text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-extrabold">${esc(t.subject)}</span>
                  ${statusBadge(t.status)}
                </div>
                <p class="text-gray-600">${esc(t.message)}</p>
                ${t.admin_reply ? `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-emerald-900"><strong>Admin Reply:</strong> ${esc(t.admin_reply)}</div>` : ''}
                <div class="text-[10px] text-gray-400">Submitted ${dt(t.created_at)}</div>
              </div>
            `).join('') : '<div class="text-xs text-gray-500 py-6">No support tickets yet.</div>'}
          </div>
        </div>
      `;
    } else {
      const docLabels = { photo: 'Profile Photo', aadhaar: 'Aadhaar Card', pan: 'PAN Card', dl: 'Driving Licence' };
      tabBody = `
        <div class="grid md:grid-cols-12 gap-4">
          <div class="md:col-span-5 space-y-3">
            <h3 class="font-display font-extrabold text-sm">Your Verified Profile & Private KYC</h3>
            <div class="rounded-2xl border border-bhookzy-border p-4 space-y-1.5 text-xs bg-[#FAF8F5]">
              <div><span class="text-gray-500">Partner Code:</span> <strong>${esc(p.partner_code)}</strong></div>
              <div><span class="text-gray-500">Phone:</span> <strong>${esc(p.phone)}</strong> · <span class="text-gray-500">Emergency:</span> <strong>${esc(p.emergency_contact)}</strong></div>
              <div><span class="text-gray-500">Email:</span> <strong>${esc(p.email)}</strong></div>
              <div><span class="text-gray-500">Vehicle:</span> <strong>${esc(p.vehicle_type)} (${esc(p.vehicle_number)})</strong></div>
              <div><span class="text-gray-500">Aadhaar (Masked):</span> <strong>${esc(p.aadhaar_masked)}</strong></div>
              <div><span class="text-gray-500">PAN:</span> <strong>${esc(p.pan_number)}</strong> · <span class="text-gray-500">DL:</span> <strong>${esc(p.dl_number)}</strong></div>
              <div><span class="text-gray-500">Terms Accepted:</span> <strong>v${esc(p.terms_version)} on ${dt(p.terms_accepted_at)}</strong></div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              ${(p.documents || []).map((k) => `
                <a href="/api/partner/documents/${k}" target="_blank" rel="noopener" class="block rounded-xl border border-bhookzy-border p-2 text-center hover:border-bhookzy-orange bg-white">
                  <img src="/api/partner/documents/${k}" alt="${esc(docLabels[k] || k)}" class="w-full h-20 object-cover rounded-lg mb-1">
                  <span class="text-[11px] font-bold text-gray-700">${esc(docLabels[k] || k)}</span>
                </a>
              `).join('')}
            </div>
          </div>
          <div class="md:col-span-7 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display font-extrabold text-sm">Updated Company Policies & Terms (v${esc(prog.policy_version || '1.0')})</h3>
              <span class="text-[11px] font-bold text-emerald-700">Share: ${pct}% / ${100 - pct}%</span>
            </div>
            <div class="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900">
              ${esc(prog.policy_notice || '')}
            </div>
            <div class="rounded-2xl border border-bhookzy-border p-4 max-h-[380px] overflow-y-auto bg-white">
              ${renderTermsHtml(prog.terms_text)}
            </div>
          </div>
        </div>
      `;
    }

    return `
      <section class="rounded-3xl bg-white border border-bhookzy-border p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <img src="/api/partner/documents/photo" alt="" class="w-12 h-12 rounded-2xl object-cover border border-bhookzy-border bg-gray-100">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h1 class="font-display font-extrabold text-lg">${esc(p.full_name)}</h1>
                ${statusBadge(p.status)}
              </div>
              <p class="text-xs text-gray-500 font-semibold">${esc(p.partner_code)} · ${esc(p.vehicle_type)} (${esc(p.vehicle_number)})</p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${p.status === 'approved' ? `
              <button type="button" data-act="toggle-online" class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 ${
                p.is_online ? 'bg-emerald-600 text-white border-emerald-700 shadow' : 'bg-white text-gray-700 border-bhookzy-border'
              }">
                <span class="w-2 h-2 rounded-full ${p.is_online ? 'bg-lime-300 animate-pulse' : 'bg-gray-400'}"></span>
                ${p.is_online ? 'Connected / Online' : 'Offline · Go Online'}
              </button>
              <button type="button" data-act="share-gps" class="px-3 py-2 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 ${
                STATE.gpsActive ? 'bg-blue-600 text-white border-blue-700' : 'bg-white text-gray-700 border-bhookzy-border'
              }">📍 ${STATE.gpsActive ? 'Live GPS ON' : 'Share Live GPS'}</button>
              ${STATE.notifPerm !== 'granted' && STATE.notifPerm !== 'unsupported' ? `<button type="button" data-act="enable-alerts" class="px-3 py-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold">🔔 Enable Phone Alerts</button>` : ''}
            ` : ''}
            <button type="button" data-act="test-sound" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-extrabold hover:bg-gray-100">🔊 Test Sound</button>
            <button type="button" data-act="refresh" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-extrabold hover:bg-gray-100">↻ Refresh</button>
          </div>
        </div>

        ${alertBanner}

        ${p.status === 'approved' ? `
          <div class="rounded-2xl border ${p.is_online ? 'border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50' : 'border-bhookzy-border bg-[#FAF8F5]'} p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="font-display font-extrabold text-sm flex items-center gap-1.5">⚡ Incoming Available Orders ${(d.available_orders || []).length ? `<span class="px-2 py-0.5 rounded-full bg-bhookzy-crimson text-white text-[10px]">${(d.available_orders || []).length} LIVE</span>` : ''}</h2>
                <p class="text-[11px] text-gray-600">${p.is_online ? 'Connected partners get notified instantly. First partner to tap Accept claims the order — others stop seeing it.' : 'Tap "Offline · Go Online" above to connect and receive live order alerts on your mobile.'}</p>
              </div>
            </div>
            ${(d.available_orders || []).length ? `<div class="grid sm:grid-cols-2 gap-2.5">${(d.available_orders || []).map((ao) => `
              <div class="rounded-2xl bg-white border border-amber-300 p-3.5 shadow-sm space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-display font-extrabold text-sm">${esc(ao.order_code)}</span>
                  <span class="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">Earn ${rs(ao.estimated_earning)} (${Number(ao.commission_rate)}% fee share)</span>
                </div>
                <div class="text-xs text-gray-700 space-y-0.5">
                  <div><strong>Pickup:</strong> ${esc(ao.restaurant_name)}</div>
                  <div><strong>Drop Area:</strong> ${esc(ao.address_area || 'Local Area')} · ${ao.payment_method === 'cod' ? 'Cash on Delivery' : 'Paid UPI'}</div>
                </div>
                <button type="button" data-act="accept-order" data-id="${ao.id}" class="w-full py-2 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold shadow">⚡ Accept Order Now →</button>
              </div>
            `).join('')}</div>` : (p.is_online ? '<div class="text-xs text-gray-500 font-semibold">Listening for new customer orders every 5 seconds…</div>' : '')}
          </div>
        ` : ''}

        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div class="text-[11px] font-bold text-emerald-800">Today's Deliveries (Aaj)</div>
            <div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${Number(w.today_deliveries || 0)} <span class="text-xs font-bold">· ${rs(w.today_earnings)}</span></div>
            <div class="text-[10.5px] text-emerald-800 mt-0.5">Co Share: ${rs(w.today_company_share)}</div>
          </div>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div class="text-[11px] font-bold text-emerald-800">Wallet Balance Due</div>
            <div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${rs(w.available_balance)}</div>
          </div>
          <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3.5">
            <div class="text-[11px] font-bold text-gray-500">Lifetime Earned (${Number(w.delivered_count || 0)} rides)</div>
            <div class="font-display text-2xl font-extrabold mt-0.5">${rs(w.total_earnings)}</div>
          </div>
          <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3.5">
            <div class="text-[11px] font-bold text-amber-800">Commission Share</div>
            <div class="font-display text-2xl font-extrabold text-amber-900 mt-0.5">${pct}%</div>
          </div>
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
    STATE.dash = await api('/api/partner/dashboard');
    const av = STATE.dash.available_orders || [];
    STATE.knownAvailableIds = new Set(av.map((x) => x.id));
  }

  function stopBroadcastPoll() {
    if (STATE.pollTimer) { clearInterval(STATE.pollTimer); STATE.pollTimer = null; }
  }

  function stopGpsWatch() {
    if (STATE.gpsWatchId != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(STATE.gpsWatchId);
    }
    STATE.gpsWatchId = null;
    STATE.gpsActive = false;
  }

  function startGpsWatch(userTriggered = false) {
    if (!navigator.geolocation || !STATE.partner || STATE.partner.status !== 'approved') {
      if (userTriggered) toast('GPS is not supported on this browser.', true);
      return;
    }
    if (STATE.gpsWatchId != null) return;
    STATE.gpsActive = true;
    STATE.gpsWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - STATE.lastGpsSentAt < 9000) return;
        STATE.lastGpsSentAt = now;
        try {
          await api('/api/partner/location', {
            method: 'POST',
            body: { lat: pos.coords.latitude, lng: pos.coords.longitude },
          });
        } catch (_) { /* ignore transient network error */ }
      },
      () => {
        if (userTriggered) toast('Allow Location permission on your mobile to broadcast live GPS.', true);
        stopGpsWatch();
        render();
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  }

  function startBroadcastPoll() {
    stopBroadcastPoll();
    if (!STATE.partner || STATE.partner.status !== 'approved' || !STATE.partner.is_online) return;
    STATE.pollTimer = setInterval(async () => {
      if (!STATE.partner || STATE.partner.status !== 'approved' || !STATE.partner.is_online) return;
      try {
        const res = await api('/api/partner/available');
        const list = res.available_orders || [];
        const newOnes = list.filter((x) => !STATE.knownAvailableIds.has(x.id));
        const prevStr = [...STATE.knownAvailableIds].sort().join(',');
        const nextStr = list.map((x) => x.id).sort().join(',');
        STATE.knownAvailableIds = new Set(list.map((x) => x.id));
        if (!STATE.dash) STATE.dash = {};
        STATE.dash.available_orders = list;
        if (prevStr !== nextStr) render();
        if (newOnes.length) notifyIncomingOrders(newOnes);
      } catch (_) { /* ignore transient network blips */ }
    }, 5000);
  }

  async function boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/partner/sw.js').then((r) => { STATE.swReg = r; }).catch(() => {});
    }
    try {
      const info = await api('/api/partner/program-info');
      STATE.program = info.program;
      STATE.business = info.business;
      STATE.branding = info.branding;
    } catch (_) { /* ignore */ }

    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'register') STATE.guestView = 'register';
    else if (params.get('view') === 'login') STATE.guestView = 'login';

    try {
      const me = await api('/api/partner/me');
      STATE.partner = me.partner;
      if (me.program) STATE.program = me.program;
      await loadDashboard();
    } catch (_) {
      STATE.partner = null;
    }
    render();
    startBroadcastPoll();
    if (STATE.partner && STATE.partner.status === 'approved' && STATE.partner.is_online) startGpsWatch(false);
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
      STATE.dashTab = btn.dataset.tab || 'deliveries';
      render();
    } else if (act === 'test-sound') {
      playAlertRing();
      toast('🔔 Order alert bell tested!');
    } else if (act === 'refresh') {
      await loadDashboard();
      render();
      startBroadcastPoll();
      toast('Dashboard refreshed');
    } else if (act === 'toggle-online') {
      try {
        btn.disabled = true;
        const next = !STATE.partner.is_online;
        const r = await api('/api/partner/online', { method: 'POST', body: { is_online: next } });
        STATE.partner.is_online = !!r.is_online;
        if (STATE.partner.is_online && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          try { STATE.notifPerm = await Notification.requestPermission(); } catch (_) { /* ignore */ }
        }
        await loadDashboard();
        render();
        startBroadcastPoll();
        if (STATE.partner.is_online) startGpsWatch(true); else stopGpsWatch();
        toast(STATE.partner.is_online ? '🟢 You are Online! You will receive incoming order alerts.' : '⚪ You are now Offline.');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    } else if (act === 'share-gps') {
      if (STATE.gpsActive) {
        stopGpsWatch();
        render();
        toast('Live GPS sharing paused');
      } else {
        startGpsWatch(true);
        render();
        toast('📍 Live GPS sharing enabled for customer tracking!');
      }
    } else if (act === 'enable-alerts') {
      if (typeof Notification !== 'undefined') {
        try {
          STATE.notifPerm = await Notification.requestPermission();
          playAlertRing();
          render();
          toast(STATE.notifPerm === 'granted' ? '🔔 Mobile & Browser order alerts enabled!' : 'Notifications blocked in browser settings.');
        } catch (_) { /* ignore */ }
      }
    } else if (act === 'accept-order') {
      try {
        btn.disabled = true;
        btn.textContent = 'Claiming order…';
        const r = await api(`/api/partner/orders/${btn.dataset.id}/accept`, { method: 'POST', body: {} });
        await loadDashboard();
        STATE.dashTab = 'deliveries';
        render();
        toast(`✅ Order ${r.order?.order_code || ''} accepted! Pickup & customer details unlocked in My Deliveries.`);
      } catch (err) {
        await loadDashboard();
        render();
        toast(err.message, true);
      }
    } else if (act === 'toggle-pw') {
      const inp = btn.parentElement.querySelector('input');
      if (inp) {
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      }
    } else if (act === 'order-status') {
      try {
        btn.disabled = true;
        await api(`/api/partner/deliveries/${btn.dataset.id}/status`, {
          method: 'POST',
          body: { to: btn.dataset.to, collect_cod: btn.dataset.cod === '1' && btn.dataset.to === 'delivered' },
        });
        await loadDashboard();
        render();
        toast(btn.dataset.to === 'delivered' ? 'Order marked delivered & commission credited!' : 'Order marked Out for Delivery!');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, true);
      }
    }
  });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp.type === 'file' && inp.dataset.preview) {
      const img = $(inp.dataset.preview);
      const file = inp.files && inp.files[0];
      if (img && file) {
        const url = URL.createObjectURL(file);
        img.src = url;
        img.classList.remove('hidden');
      }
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
      btn.textContent = 'Uploading KYC & Creating Partner Account…';
      try {
        const fd = new FormData(form);
        const res = await api('/api/partner/register', { method: 'POST', body: fd });
        STATE.partner = res.partner;
        await loadDashboard();
        render();
        toast('Registration submitted! Your KYC verification is pending admin approval.');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Submit Registration & KYC Documents →';
      }
    } else if (kind === 'login') {
      const errEl = $('loginError');
      const btn = $('loginSubmitBtn');
      errEl.classList.add('hidden');
      btn.disabled = true;
      try {
        const fd = new FormData(form);
        const res = await api('/api/partner/login', {
          method: 'POST',
          body: { identifier: fd.get('identifier'), password: fd.get('password') },
        });
        STATE.partner = res.partner;
        await loadDashboard();
        render();
        startBroadcastPoll();
        toast(`Welcome back, ${res.partner.full_name}!`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
      }
    } else if (kind === 'withdraw') {
      try {
        const fd = new FormData(form);
        await api('/api/partner/withdrawals', {
          method: 'POST',
          body: { amount: Number(fd.get('amount')), payout_method: fd.get('payout_method') },
        });
        await loadDashboard();
        render();
        toast('Withdrawal request submitted!');
      } catch (err) {
        toast(err.message, true);
      }
    } else if (kind === 'ticket') {
      try {
        const fd = new FormData(form);
        await api('/api/partner/tickets', {
          method: 'POST',
          body: { subject: fd.get('subject'), message: fd.get('message') },
        });
        await loadDashboard();
        render();
        toast('Support ticket submitted');
      } catch (err) {
        toast(err.message, true);
      }
    }
  });

  $('hdrSignOutBtn').addEventListener('click', async () => {
    stopBroadcastPoll();
    stopGpsWatch();
    await api('/api/partner/logout', { method: 'POST' }).catch(() => {});
    STATE.partner = null;
    STATE.dash = null;
    STATE.guestView = 'overview';
    render();
    toast('Signed out');
  });

  boot();
})();
