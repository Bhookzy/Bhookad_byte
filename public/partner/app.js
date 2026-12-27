/* Bhookzy Delivery Partner Portal — 3-Step Conditional KYC, Looping New Order Alert,
   6-Stage Workflow, Exact 75/25 Ledger, ₹700 Min Withdrawal & Live GPS Tracking. (Zero inline scripts/handlers) */
'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(Number(n || 0) % 1) > 0.001 ? 2 : 0,
    maximumFractionDigits: 2,
  });
  const fmtDt = (iso) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    } catch { return String(iso); }
  };

  let state = {
    partner: null,
    program: null,
    vehicleCategories: [],
    dashboard: null,
    authMode: 'login',
    regStep: 1,
    regDraft: {
      full_name: '', phone: '', email: '', password: '', emergency_contact: '',
      address: '', city: '', pin_code: '',
      vehicle_category: 'other', vehicle_type: 'Bike', vehicle_ev_exempt: true,
      vehicle_number: '', dl_number: '', aadhaar_number: '', pan_number: '',
      bank_account_holder: '', bank_account_number: '', bank_ifsc: '', upi_id: '',
      terms_accepted: false,
    },
    regFiles: {},
    tab: 'overview',
    orderFilter: 'all',
    earningsView: 'ledger',
    gpsWatchId: null,
    pollTimer: null,
    audioState: 'unknown',
    notifPerm: typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  };

  const DECLINED_KEY = 'bkz_dp_declined';
  const NOTIFIED_KEY = 'bkz_dp_notified';
  const readIdSet = (key) => {
    try { return new Set(JSON.parse(sessionStorage.getItem(key) || '[]').map(Number)); } catch { return new Set(); }
  };
  const writeIdSet = (key, set) => {
    try { sessionStorage.setItem(key, JSON.stringify([...set].slice(-80))); } catch { /* ignore */ }
  };
  const declinedIds = readIdSet(DECLINED_KEY);
  const browserNotifiedIds = readIdSet(NOTIFIED_KEY);

  /* ------------------------- Mobile Phone-Call Continuous Ring Engine ------------------------- */
  let audioCtx = null;
  let ringLoopTimer = null;
  let ringAudioEl = null;
  let ringAudioUrl = null;
  let ringAudioBlocked = false;
  let wakeLock = null;
  let activePopupOrder = null;

  function buildPhoneRingWavUrl() {
    if (ringAudioUrl) return ringAudioUrl;
    try {
      const sampleRate = 16000;
      const durationSec = 2.2;
      const numSamples = Math.floor(sampleRate * durationSec);
      const buffer = new ArrayBuffer(44 + numSamples * 2);
      const view = new DataView(buffer);
      const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + numSamples * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, numSamples * 2, true);

      // Authentic urgent double-burst mobile telephone ringtone: 0.00-0.42s & 0.60-1.05s per 2.2s cycle
      for (let i = 0; i < numSamples; i++) {
        const t = i / sampleRate;
        const inBurst1 = t >= 0.0 && t <= 0.42;
        const inBurst2 = t >= 0.60 && t <= 1.05;
        let sample = 0;
        if (inBurst1 || inBurst2) {
          const localT = inBurst1 ? t : (t - 0.60);
          const burstLen = inBurst1 ? 0.42 : 0.45;
          const env = Math.min(1, localT / 0.015) * Math.min(1, (burstLen - localT) / 0.025);
          const trill = 0.68 + 0.32 * Math.sin(2 * Math.PI * 22 * localT);
          const tone =
            0.48 * Math.sin(2 * Math.PI * 880 * t) +
            0.34 * Math.sin(2 * Math.PI * 1174.66 * t) +
            0.22 * Math.sin(2 * Math.PI * 1567.98 * t);
          sample = Math.max(-1, Math.min(1, tone * env * trill * 0.92));
        }
        view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
      }
      const blob = new Blob([buffer], { type: 'audio/wav' });
      ringAudioUrl = URL.createObjectURL(blob);
      return ringAudioUrl;
    } catch {
      return null;
    }
  }

  function ensureRingAudio() {
    if (ringAudioEl) return ringAudioEl;
    const url = buildPhoneRingWavUrl();
    if (!url) return null;
    ringAudioEl = new Audio(url);
    ringAudioEl.loop = true;
    ringAudioEl.preload = 'auto';
    ringAudioEl.volume = 1.0;
    return ringAudioEl;
  }

  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { state.audioState = 'unsupported'; return null; }
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(() => {
        state.audioState = audioCtx.state;
        updateSoundBadge();
      }).catch(() => {});
    } else {
      state.audioState = audioCtx.state;
    }
    return audioCtx;
  }

  function unlockAudioOnGesture() {
    const ctx = ensureAudioCtx();
    if (ctx && ctx.state === 'running') {
      state.audioState = 'running';
    }
    const el = ensureRingAudio();
    if (el && !activePopupOrder && el.paused && !el.dataset.primed) {
      el.dataset.primed = '1';
      el.muted = true;
      el.play().then(() => {
        if (!activePopupOrder) {
          el.pause();
          el.currentTime = 0;
        }
        el.muted = false;
        ringAudioBlocked = false;
        updateSoundBadge();
      }).catch(() => {
        el.muted = false;
      });
    } else if (el && activePopupOrder && el.paused) {
      el.muted = false;
      el.volume = 1.0;
      el.play().then(() => {
        ringAudioBlocked = false;
        updateSoundBadge();
        renderNewOrderPopup(activePopupOrder);
      }).catch(() => {});
    }
    updateSoundBadge();
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => {
    document.addEventListener(ev, unlockAudioOnGesture, { passive: true });
  });

  function playWebAudioFallbackBurst() {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx || ctx.state !== 'running') return false;
      const now = ctx.currentTime;
      const playBurst = (offset) => {
        [880, 1174.66, 1567.98].forEach((freq) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + offset);
          gain.gain.setValueAtTime(0.001, now + offset);
          gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.38);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + offset);
          osc.stop(now + offset + 0.4);
        });
      };
      playBurst(0);
      playBurst(0.55);
      return true;
    } catch {
      return false;
    }
  }

  function startAudioRingNow() {
    const el = ensureRingAudio();
    if (el) {
      el.loop = true;
      el.muted = false;
      el.volume = 1.0;
      if (el.paused) {
        el.play().then(() => {
          ringAudioBlocked = false;
          updateSoundBadge();
        }).catch(() => {
          ringAudioBlocked = true;
          playWebAudioFallbackBurst();
          if (activePopupOrder) renderNewOrderPopup(activePopupOrder);
        });
      }
    } else {
      playWebAudioFallbackBurst();
    }
    if (navigator.vibrate) navigator.vibrate([480, 180, 480]);
  }

  function stopRingingPopup() {
    if (ringLoopTimer) {
      clearInterval(ringLoopTimer);
      ringLoopTimer = null;
    }
    if (ringAudioEl) {
      try {
        ringAudioEl.pause();
        ringAudioEl.currentTime = 0;
      } catch { /* ignore */ }
    }
    if (navigator.vibrate) {
      try { navigator.vibrate(0); } catch { /* ignore */ }
    }
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'none'; } catch { /* ignore */ }
    }
    activePopupOrder = null;
    const host = $('partnerPopupHost');
    if (host) host.innerHTML = '';
  }

  function startRingingPopup(order) {
    if (!order || !order.id) return;
    const alreadySame = activePopupOrder && Number(activePopupOrder.id) === Number(order.id);
    activePopupOrder = order;
    renderNewOrderPopup(order);

    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `🔔 New Order ${order.order_code} (${inr2(order.partner_earning)})`,
          artist: `Pickup: ${order.pickup_name || 'Kitchen'}`,
          album: 'Bhookzy Delivery Ringing',
        });
        navigator.mediaSession.playbackState = 'playing';
      } catch { /* ignore */ }
    }

    if (!alreadySame || (ringAudioEl && ringAudioEl.paused && !ringAudioBlocked)) {
      startAudioRingNow();
    }
    if (!ringLoopTimer) {
      ringLoopTimer = setInterval(() => {
        if (!activePopupOrder || !state.partner || !state.partner.is_online) {
          stopRingingPopup();
          return;
        }
        if (navigator.vibrate) navigator.vibrate([480, 180, 480]);
        if (ringAudioEl && ringAudioEl.paused) {
          startAudioRingNow();
        }
      }, 2200);
    }
  }

  async function syncWakeLock(shouldKeepAwake) {
    if (!('wakeLock' in navigator)) return;
    try {
      if (shouldKeepAwake && !document.hidden) {
        if (!wakeLock) {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => { wakeLock = null; });
        }
      } else if (wakeLock) {
        await wakeLock.release().catch(() => {});
        wakeLock = null;
      }
    } catch { /* unsupported or low battery */ }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.partner && state.partner.status === 'approved') {
      syncWakeLock(!!state.partner.is_online);
      pollFastAvailable();
    }
  });

  function updateSoundBadge() {
    const btn = $('soundStatusBtn');
    if (!btn) return;
    const ready = (ringAudioEl && ringAudioEl.dataset.primed === '1' && !ringAudioBlocked) || (audioCtx && audioCtx.state === 'running');
    if (ready) {
      btn.textContent = '🔊 Ring Ready';
      btn.className = 'px-2.5 py-1.5 rounded-xl bg-emerald-600/20 text-emerald-300 border border-emerald-400/30 text-[11px] font-bold';
    } else {
      btn.textContent = '🔔 Tap to Test Ring';
      btn.className = 'px-2.5 py-1.5 rounded-xl bg-amber-500 text-bhookzy-charcoal text-[11px] font-extrabold animate-pulse';
    }
  }

  function ensurePopupHost() {
    let host = $('partnerPopupHost');
    if (!host) {
      host = document.createElement('div');
      host.id = 'partnerPopupHost';
      document.body.appendChild(host);
    }
    return host;
  }

  function renderNewOrderPopup(o) {
    const host = ensurePopupHost();
    const soundBlocked = ringAudioBlocked && (!audioCtx || audioCtx.state !== 'running');
    host.innerHTML = `
      <div class="fixed inset-0 z-50 bg-bhookzy-charcoal/95 sm:bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Incoming Delivery Call">
        <div class="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden border-2 border-amber-400">
          <div class="bg-gradient-to-br from-emerald-900 via-[#15281C] to-bhookzy-charcoal text-white px-5 py-5 text-center space-y-2 relative">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-600 text-white text-[10.5px] font-extrabold uppercase tracking-wider animate-pulse shadow">
              📞 Incoming Delivery Ringing
            </div>
            <div class="flex items-center justify-center gap-3 pt-1">
              <div class="w-12 h-12 rounded-full bg-emerald-500/25 border-2 border-emerald-400 flex items-center justify-center text-2xl animate-bounce">🛵</div>
              <div class="text-left">
                <div class="font-display text-2xl font-black tracking-tight">${esc(o.order_code)}</div>
                <div class="text-xs text-emerald-300 font-extrabold">Earn ${inr2(o.partner_earning)} (${esc(o.partner_commission_rate || 75)}% share)</div>
              </div>
            </div>
          </div>

          <div class="p-5 space-y-3 text-xs">
            ${soundBlocked ? `
              <button type="button" data-act="enable-sound" class="w-full py-3 rounded-2xl bg-rose-600 text-white font-extrabold text-xs animate-pulse shadow">
                🔇 TAP HERE TO UNMUTE LOUD RING SOUND
              </button>
            ` : `
              <div class="text-center text-[11px] font-extrabold text-emerald-700">🔊 Ringing continuously until you Accept or Decline…</div>
            `}
            <div class="grid grid-cols-2 gap-2.5">
              <div class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border">
                <div class="text-[10px] font-bold text-gray-500 uppercase">Pickup From</div>
                <div class="font-extrabold text-gray-900 mt-0.5">${esc(o.pickup_name || o.restaurant_name || 'Kitchen')}</div>
                <div class="text-[11px] text-gray-600 mt-0.5">${esc(o.pickup_address || 'See order details')}</div>
              </div>
              <div class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border">
                <div class="text-[10px] font-bold text-gray-500 uppercase">Deliver To</div>
                <div class="font-extrabold text-gray-900 mt-0.5">${esc(o.customer_name)}</div>
                <div class="text-[11px] text-gray-600 mt-0.5">${esc(o.address_house)}, ${esc(o.address_area)}</div>
              </div>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 font-bold">
              <span>📏 Distance: <strong>${o.distance_km != null ? `${o.distance_km} km` : 'GPS ready'}</strong></span>
              <span>🛵 Fee: <strong>${inr2(o.delivery_fee)}</strong></span>
              <span>📦 Items: <strong>${o.item_count || (o.items ? o.items.length : 1)}</strong></span>
            </div>
            ${o.items_summary ? `<div class="text-[11px] text-gray-600 bg-gray-50 rounded-xl px-3 py-2"><strong>Items:</strong> ${esc(o.items_summary)}</div>` : ''}
            <div class="grid grid-cols-2 gap-3 pt-1">
              <button type="button" data-act="reject-order" data-id="${o.id}" class="py-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-700 font-extrabold text-sm hover:bg-rose-100">
                ✖ DECLINE
              </button>
              <button type="button" data-act="accept-order" data-id="${o.id}" class="py-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-extrabold text-sm shadow-xl hover:brightness-105 animate-pulse">
                ✓ ACCEPT ORDER
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function showBrowserNotification(o) {
    if (!o || browserNotifiedIds.has(o.id)) return;
    browserNotifiedIds.add(o.id);
    writeIdSet(NOTIFIED_KEY, browserNotifiedIds);
    const title = `📞 Incoming Delivery: ${o.order_code} (${inr2(o.partner_earning)})`;
    const body = `Pickup: ${o.pickup_name || 'Kitchen'} → Drop: ${o.address_area || 'Customer'}${o.distance_km ? ` (${o.distance_km} km)` : ''}`;
    if (navigator.serviceWorker && navigator.serviceWorker.controller && state.notifPerm === 'granted') {
      navigator.serviceWorker.ready.then((reg) => {
        if (reg && reg.showNotification) {
          reg.showNotification(title, {
            body, icon: '/logo.jpg', badge: '/logo.jpg', tag: `order-${o.id}`,
            vibrate: [500, 200, 500, 200, 500], renotify: true, requireInteraction: true,
          });
        }
      }).catch(() => {});
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const n = new Notification(title, { body, icon: '/logo.jpg', tag: `order-${o.id}` });
        n.onclick = () => { window.focus(); n.close(); };
      } catch { /* ignore */ }
    }
  }

  function processIncomingOrders(available) {
    const online = !!(state.partner && state.partner.is_online);
    if (!online || !Array.isArray(available) || !available.length) {
      if (activePopupOrder) stopRingingPopup();
      return;
    }
    const candidates = available.filter((o) => !declinedIds.has(Number(o.id)));
    if (!candidates.length) {
      if (activePopupOrder) stopRingingPopup();
      return;
    }
    const stillActive = activePopupOrder && candidates.find((c) => Number(c.id) === Number(activePopupOrder.id));
    const chosen = stillActive || candidates[0];
    startRingingPopup(chosen);
    candidates.forEach(showBrowserNotification);
  }

  /* ------------------------- Helpers ------------------------- */
  function toast(msg, isError) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = `fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-bold shadow-xl ${isError ? 'bg-rose-600 text-white' : 'bg-bhookzy-charcoal text-amber-300 border border-amber-400/30'}`;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), isError ? 4500 : 2800);
  }

  async function api(path, opts = {}) {
    const isForm = opts.body instanceof FormData;
    const headers = isForm ? {} : { 'Content-Type': 'application/json' };
    const res = await fetch('/api/partner' + path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers,
      body: isForm ? opts.body : (opts.body ? JSON.stringify(opts.body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || 'Request failed. Please try again.';
      const err = new Error(msg);
      err.code = data?.error?.code;
      err.details = data?.error?.details;
      throw err;
    }
    return data;
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/partner/sw.js').catch(() => {});
    }
  }

  /* ------------------------- GPS & Live Polling ------------------------- */
  function toggleGpsTracking(enable) {
    if (!enable) {
      if (state.gpsWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(state.gpsWatchId);
        state.gpsWatchId = null;
      }
      render();
      return;
    }
    if (!navigator.geolocation) { toast('GPS is not supported on this device.', true); return; }
    let lastSentAt = 0;
    state.gpsWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastSentAt < 10000) return;
        lastSentAt = now;
        try {
          await api('/location', { method: 'POST', body: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
        } catch { /* ignore transient GPS errors */ }
      },
      (err) => { toast(err.message || 'Location permission denied.', true); },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
    toast('Live GPS tracking active!');
    render();
  }

  let pollCycleCount = 0;

  async function pollFastAvailable() {
    if (!state.partner || state.partner.status !== 'approved') return;
    try {
      pollCycleCount++;
      const prevSig = (state.dashboard?.available_orders || []).map((o) => o.id).join(',');
      if (state.partner.is_online && pollCycleCount % 5 !== 0) {
        const res = await api('/available');
        const nextAvail = res.available_orders || [];
        if (state.dashboard) state.dashboard.available_orders = nextAvail;
        processIncomingOrders(nextAvail);
        const nextSig = nextAvail.map((o) => o.id).join(',');
        if (prevSig !== nextSig) {
          const ae = document.activeElement;
          const isTyping = ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName);
          if (!isTyping) render();
        }
        return;
      }
      const dash = await api('/dashboard');
      state.partner = dash.partner;
      state.program = dash.program;
      state.dashboard = dash;
      processIncomingOrders(dash.available_orders || []);
      const ae = document.activeElement;
      const isTyping = ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName);
      if (!isTyping) render();
    } catch { /* silent background retry */ }
  }

  function startLivePolling() {
    stopLivePolling();
    pollCycleCount = 0;
    syncWakeLock(!!(state.partner && state.partner.is_online));
    state.pollTimer = setInterval(pollFastAvailable, 3500);
  }

  function stopLivePolling() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    syncWakeLock(false);
  }

  /* ------------------------- Boot ------------------------- */
  async function boot() {
    registerServiceWorker();
    try {
      const [progInfo, meRes] = await Promise.all([
        api('/program-info').catch(() => ({ program: { commission_pct: 75, min_withdrawal: 700, terms_text: '' }, vehicle_categories: [] })),
        api('/me').catch(() => null),
      ]);
      state.program = progInfo.program || { commission_pct: 75, min_withdrawal: 700, terms_text: '' };
      state.vehicleCategories = progInfo.vehicle_categories || [];
      if (meRes && meRes.partner) {
        state.partner = meRes.partner;
        state.program = meRes.program || state.program;
        if (state.partner.status === 'approved') {
          state.dashboard = await api('/dashboard');
          processIncomingOrders(state.dashboard.available_orders || []);
          startLivePolling();
        }
      }
    } catch { /* public auth landing */ }
    render();
  }

  /* ------------------------- Render Root ------------------------- */
  function render() {
    const signOutBtn = $('hdrSignOutBtn');
    if (signOutBtn) signOutBtn.classList.toggle('hidden', !state.partner);

    const root = $('appRoot');
    if (!root) return;

    if (!state.partner) {
      root.innerHTML = renderAuthLanding();
      return;
    }
    if (state.partner.status !== 'approved') {
      stopRingingPopup();
      root.innerHTML = renderPreApprovalView();
      return;
    }
    root.innerHTML = renderDashboardView();
    updateSoundBadge();
  }

  /* ------------------------- Landing & 3-Step Registration ------------------------- */
  function isVehicleDlRcRequired() {
    const d = state.regDraft;
    const evMandatory = Boolean(state.program?.ev_requires_license_rc);
    if (d.vehicle_category === 'bicycle') return false;
    if (d.vehicle_category === 'e_vehicle') return !d.vehicle_ev_exempt || evMandatory;
    return true;
  }

  function renderAuthLanding() {
    const prog = state.program || { commission_pct: 75, min_withdrawal: 700 };
    const compPct = 100 - (prog.commission_pct || 75);
    return `
      <section class="rounded-3xl bg-gradient-to-br from-bhookzy-charcoal via-[#29170D] to-[#4A1C12] text-white p-6 sm:p-8 shadow-xl overflow-hidden relative">
        <div class="grid md:grid-cols-5 gap-6 items-center">
          <div class="md:col-span-3 space-y-3">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 text-amber-300 text-[11px] font-extrabold tracking-wide uppercase">
              🛵 Delivery Partner Program – Join Our Network
            </span>
            <h1 class="font-display text-2xl sm:text-4xl font-extrabold leading-tight">
              Earn <span class="text-amber-400">${prog.commission_pct}% Commission</span> on Every Delivery Charge
            </h1>
            <p class="text-xs sm:text-sm text-gray-200 max-w-xl leading-relaxed">
              Partner share is calculated strictly on collected delivery fees (${prog.commission_pct}% to you, ${compPct}% to company — e.g. ₹30 fee → ₹22.50 yours). Fast bank/UPI withdrawals once balance reaches ₹${prog.min_withdrawal || 700}.
            </p>
            <div class="grid grid-cols-3 gap-2 pt-1 max-w-md text-center">
              <div class="rounded-2xl bg-white/10 p-2.5 border border-white/10">
                <div class="text-lg sm:text-2xl font-extrabold text-amber-400">${prog.commission_pct}%</div>
                <div class="text-[10px] text-gray-300">Delivery Fee Share</div>
              </div>
              <div class="rounded-2xl bg-white/10 p-2.5 border border-white/10">
                <div class="text-lg sm:text-2xl font-extrabold text-emerald-400">₹${prog.min_withdrawal || 700}</div>
                <div class="text-[10px] text-gray-300">Min Withdrawal</div>
              </div>
              <div class="rounded-2xl bg-white/10 p-2.5 border border-white/10">
                <div class="text-lg sm:text-2xl font-extrabold text-sky-300">3-Step</div>
                <div class="text-[10px] text-gray-300">Quick KYC Setup</div>
              </div>
            </div>
          </div>
          <div class="md:col-span-2 bg-white/10 backdrop-blur rounded-2xl p-4 border border-white/15 space-y-2 text-xs">
            <div class="font-display font-bold text-amber-300 text-sm">Supported Vehicles &amp; KYC</div>
            <ul class="space-y-1.5 text-gray-200">
              <li>🚲 <strong>Bicycle:</strong> Aadhaar, PAN &amp; Bank only (No DL/RC!)</li>
              <li>⚡ <strong>E-Vehicle:</strong> Exempt low-speed EVs need Aadhaar, PAN &amp; Bank</li>
              <li>🏍️ <strong>Motorcycle / Scooter / Car:</strong> Aadhaar, PAN, DL, RC &amp; Bank</li>
              <li>🔔 <strong>Live Sound Alerts:</strong> Instant new delivery popups</li>
            </ul>
          </div>
        </div>
      </section>

      <div class="flex gap-2 bg-white p-1.5 rounded-2xl border border-bhookzy-border max-w-md mx-auto shadow-sm">
        <button type="button" data-act="auth-mode" data-mode="login" class="flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition ${state.authMode === 'login' ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'text-gray-600'}">
          Partner Sign In
        </button>
        <button type="button" data-act="auth-mode" data-mode="register" class="flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition ${state.authMode === 'register' ? 'bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white shadow' : 'text-gray-600'}">
          Become a Partner
        </button>
      </div>

      ${state.authMode === 'login' ? renderLoginBox() : renderThreeStepRegisterBox()}
    `;
  }

  function renderLoginBox() {
    return `
      <div class="max-w-md mx-auto bg-white rounded-3xl border border-bhookzy-border p-6 shadow-sm space-y-4">
        <div>
          <h2 class="font-display text-xl font-extrabold text-bhookzy-charcoal">Delivery Partner Login</h2>
          <p class="text-xs text-gray-500 mt-0.5">Sign in with your registered mobile number or email address.</p>
        </div>
        <form id="partnerLoginForm" data-submit="login" class="space-y-3.5">
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1">Mobile Number or Email *</label>
            <input name="identifier" type="text" required placeholder="e.g. 9876543210 or rider@email.com" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1">Password *</label>
            <input name="password" type="password" required placeholder="Enter your password" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange">
          </div>
          <p id="loginError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
          <button id="loginSubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-md">
            Sign In to Partner Dashboard →
          </button>
        </form>
      </div>
    `;
  }

  function renderFileTile(name, label, requiredTag) {
    const picked = state.regFiles[name];
    return `
      <label class="block rounded-2xl border-2 border-dashed ${picked ? 'border-emerald-400 bg-emerald-50/40' : 'border-bhookzy-border bg-[#FAF8F5]'} p-3 cursor-pointer hover:border-bhookzy-orange transition">
        <span class="block text-xs font-extrabold text-gray-800">${esc(label)} ${requiredTag ? '<span class="text-rose-600">*</span>' : '<span class="text-gray-400 font-normal">(Optional)</span>'}</span>
        <span class="block text-[11px] ${picked ? 'text-emerald-700 font-bold' : 'text-gray-500'} mt-0.5 truncate">
          ${picked ? `✓ Selected: ${esc(picked.name)}` : 'Tap to upload JPG / PNG photo'}
        </span>
        <input type="file" name="${name}" accept="image/*" data-file="${name}" class="hidden">
        <img id="prev_${name}" alt="" class="${picked && picked.previewUrl ? '' : 'hidden '}mt-2 h-20 w-auto rounded-lg border border-bhookzy-border object-cover" ${picked && picked.previewUrl ? `src="${picked.previewUrl}"` : ''}>
      </label>
    `;
  }

  function renderThreeStepRegisterBox() {
    const d = state.regDraft;
    const prog = state.program || {};
    const step = state.regStep || 1;
    const reqDlRc = isVehicleDlRcRequired();
    const inp = 'w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';

    return `
      <form id="partnerRegisterForm" data-submit="register" novalidate class="bg-white rounded-3xl border border-bhookzy-border p-5 sm:p-7 space-y-6 shadow-sm">
        <div class="border-b border-bhookzy-border pb-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="font-display text-xl font-extrabold text-bhookzy-charcoal">Become a Delivery Partner</h2>
              <p class="text-xs text-gray-500 mt-0.5">Simple 3-step registration. Documents stay strictly confidential with Admin.</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">Step ${step} of 3</span>
          </div>

          <div class="grid grid-cols-3 gap-2 text-[11px] font-extrabold">
            <button type="button" data-act="reg-goto" data-step="1" class="py-2 px-2 rounded-xl border ${step === 1 ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : step > 1 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200'}">
              1. Personal Info
            </button>
            <button type="button" data-act="reg-goto" data-step="2" class="py-2 px-2 rounded-xl border ${step === 2 ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : step > 2 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200'}">
              2. Vehicle Type
            </button>
            <button type="button" data-act="reg-goto" data-step="3" class="py-2 px-2 rounded-xl border ${step === 3 ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-gray-50 text-gray-400 border-gray-200'}">
              3. Docs &amp; Bank
            </button>
          </div>
        </div>

        <!-- STEP 1: PERSONAL INFORMATION -->
        <div class="${step === 1 ? 'space-y-4' : 'hidden'}">
          <h3 class="text-sm font-extrabold text-bhookzy-charcoal">Step 1: Personal Information</h3>
          <div class="grid sm:grid-cols-2 gap-3.5">
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Full Name *</label><input data-draft="full_name" name="full_name" value="${esc(d.full_name)}" placeholder="As on Aadhaar / PAN" class="${inp}"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Mobile Number *</label><input data-draft="phone" name="phone" value="${esc(d.phone)}" inputmode="tel" placeholder="10-digit mobile" class="${inp}"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Email Address *</label><input data-draft="email" name="email" type="email" value="${esc(d.email)}" placeholder="name@gmail.com" class="${inp}"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Create Password *</label><input data-draft="password" name="password" type="password" value="${esc(d.password)}" placeholder="Min 8 chars, include letter + number" class="${inp}"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Emergency Contact Number *</label><input data-draft="emergency_contact" name="emergency_contact" value="${esc(d.emergency_contact)}" inputmode="tel" placeholder="Family / backup phone" class="${inp}"></div>
            <div class="grid grid-cols-2 gap-2">
              <div><label class="block text-xs font-bold text-gray-700 mb-1">City *</label><input data-draft="city" name="city" value="${esc(d.city)}" placeholder="e.g. Ranchi" class="${inp}"></div>
              <div><label class="block text-xs font-bold text-gray-700 mb-1">PIN Code *</label><input data-draft="pin_code" name="pin_code" value="${esc(d.pin_code)}" inputmode="numeric" maxlength="6" placeholder="834001" class="${inp}"></div>
            </div>
            <div class="sm:col-span-2"><label class="block text-xs font-bold text-gray-700 mb-1">Complete Address *</label><input data-draft="address" name="address" value="${esc(d.address)}" placeholder="House/Flat No, Street, Locality, Landmark" class="${inp}"></div>
            <div class="sm:col-span-2">${renderFileTile('photo', 'Profile Photograph (Clear selfie / passport photo)', true)}</div>
          </div>
          <div class="flex justify-end pt-2">
            <button type="button" data-act="reg-next" data-next="2" class="px-6 py-3 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-xs sm:text-sm shadow">
              Continue to Step 2: Vehicle Category →
            </button>
          </div>
        </div>

        <!-- STEP 2: VEHICLE CATEGORY -->
        <div class="${step === 2 ? 'space-y-4' : 'hidden'}">
          <h3 class="text-sm font-extrabold text-bhookzy-charcoal">Step 2: Select Your Vehicle Category</h3>
          <div class="grid sm:grid-cols-3 gap-3">
            ${[
              ['bicycle', '🚲 Bicycle', 'No Driving Licence or Vehicle RC required. Aadhaar, PAN & Bank only.'],
              ['e_vehicle', '⚡ E-Vehicle (EV)', prog.ev_requires_license_rc ? 'Admin policy requires DL & RC for EVs.' : 'Low-speed exempt EVs need NO Licence or RC!'],
              ['other', '🏍️ Other Vehicles', 'Motorcycle, Scooter, or Car. Requires Vehicle RC & Driving Licence.'],
            ].map(([cat, title, desc]) => `
              <button type="button" data-act="pick-veh-cat" data-cat="${cat}" class="text-left p-4 rounded-2xl border-2 transition ${d.vehicle_category === cat ? 'border-bhookzy-orange bg-amber-50/70 shadow-sm' : 'border-bhookzy-border bg-[#FAF8F5] hover:border-gray-400'}">
                <div class="font-display text-base font-extrabold text-bhookzy-charcoal">${title}</div>
                <p class="text-[11px] text-gray-600 mt-1.5 leading-relaxed">${desc}</p>
              </button>
            `).join('')}
          </div>

          ${d.vehicle_category === 'other' ? `
            <div class="p-4 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border space-y-2">
              <label class="block text-xs font-bold text-gray-700">Select Specific Vehicle Type *</label>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                ${['Bike', 'Scooter', 'Car', 'Other'].map((vt) => `
                  <button type="button" data-act="pick-veh-type" data-type="${vt}" class="py-2 rounded-xl border text-xs font-extrabold ${d.vehicle_type === vt ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white text-gray-700 border-bhookzy-border'}">${vt}</button>
                `).join('')}
              </div>
            </div>
          ` : ''}

          ${d.vehicle_category === 'e_vehicle' ? `
            <div class="p-4 rounded-2xl bg-sky-50 border border-sky-200 space-y-2">
              <label class="flex items-start gap-2.5 cursor-pointer">
                <input type="checkbox" data-draft-check="vehicle_ev_exempt" ${d.vehicle_ev_exempt ? 'checked' : ''} class="mt-0.5 w-4 h-4 accent-bhookzy-orange">
                <span class="text-xs text-sky-950 leading-relaxed">
                  <strong>Legally Exempt E-Vehicle (≤ 25 km/h / ≤ 250W e-bike):</strong>
                  No Vehicle Registration Number or Driving Licence required${prog.ev_requires_license_rc ? ' (Admin currently overrides to require EV documents)' : ''}. Uncheck if your EV requires RTO registration.
                </span>
              </label>
            </div>
          ` : ''}

          <div class="flex items-center justify-between pt-2">
            <button type="button" data-act="reg-goto" data-step="1" class="px-4 py-2.5 rounded-xl bg-gray-100 text-gray-700 font-extrabold text-xs">← Back</button>
            <button type="button" data-act="reg-next" data-next="3" class="px-6 py-3 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-xs sm:text-sm shadow">
              Continue to Step 3: Documents &amp; Bank →
            </button>
          </div>
        </div>

        <!-- STEP 3: CONDITIONAL DOCUMENTS + BANK + TERMS -->
        <div class="${step === 3 ? 'space-y-5' : 'hidden'}">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-extrabold text-bhookzy-charcoal">Step 3: Identity, Conditional Vehicle Docs &amp; Bank Details</h3>
            <span class="px-2.5 py-1 rounded-full ${reqDlRc ? 'bg-indigo-100 text-indigo-800' : 'bg-emerald-100 text-emerald-800'} text-[11px] font-extrabold">
              ${reqDlRc ? 'Motorcycle / Registered Vehicle Docs Active' : 'Simplified KYC (No DL / RC Needed)'}
            </span>
          </div>

          <div class="grid sm:grid-cols-2 gap-3.5">
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Aadhaar Number (12 digits) *</label><input data-draft="aadhaar_number" name="aadhaar_number" value="${esc(d.aadhaar_number)}" inputmode="numeric" maxlength="14" placeholder="1234 5678 9012" class="${inp}"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">PAN Number *</label><input data-draft="pan_number" name="pan_number" value="${esc(d.pan_number)}" maxlength="10" placeholder="ABCDE1234F" class="${inp} uppercase"></div>
            ${reqDlRc ? `
              <div><label class="block text-xs font-bold text-gray-700 mb-1">Vehicle Registration Number *</label><input data-draft="vehicle_number" name="vehicle_number" value="${esc(d.vehicle_number)}" placeholder="e.g. JH01AB1234" class="${inp} uppercase"></div>
              <div><label class="block text-xs font-bold text-gray-700 mb-1">Driving Licence Number *</label><input data-draft="dl_number" name="dl_number" value="${esc(d.dl_number)}" placeholder="DL Number" class="${inp} uppercase"></div>
            ` : ''}
          </div>

          <div class="grid sm:grid-cols-2 gap-3">
            ${renderFileTile('aadhaar', 'Aadhaar Card Photo (Identity Verification)', true)}
            ${renderFileTile('pan', 'PAN Card Photo', true)}
            ${reqDlRc ? `
              ${renderFileTile('dl', 'Driving Licence Front Photo', true)}
              ${renderFileTile('dl_back', 'Driving Licence Back Photo', false)}
              <div class="sm:col-span-2">${renderFileTile('rc', 'Vehicle RC Photo (Registration Certificate)', true)}</div>
            ` : ''}
          </div>

          <div class="border-t border-bhookzy-border pt-4 space-y-3">
            <h4 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-orange">Bank Account Details (Required for ₹${prog.min_withdrawal || 700}+ Payouts)</h4>
            <div class="grid sm:grid-cols-2 gap-3.5">
              <div><label class="block text-xs font-bold text-gray-700 mb-1">Account Holder Name *</label><input data-draft="bank_account_holder" name="bank_account_holder" value="${esc(d.bank_account_holder)}" placeholder="Name as per bank passbook" class="${inp}"></div>
              <div><label class="block text-xs font-bold text-gray-700 mb-1">IFSC Code *</label><input data-draft="bank_ifsc" name="bank_ifsc" value="${esc(d.bank_ifsc)}" maxlength="11" placeholder="e.g. SBIN0001234" class="${inp} uppercase"></div>
              <div><label class="block text-xs font-bold text-gray-700 mb-1">Bank Account Number *</label><input data-draft="bank_account_number" name="bank_account_number" value="${esc(d.bank_account_number)}" inputmode="numeric" placeholder="9-20 digits" class="${inp}"></div>
              <div><label class="block text-xs font-bold text-gray-700 mb-1">UPI ID (Optional for instant transfer)</label><input data-draft="upi_id" name="upi_id" value="${esc(d.upi_id)}" placeholder="e.g. mobile@ybl" class="${inp}"></div>
            </div>
          </div>

          <div class="border-t border-bhookzy-border pt-4 space-y-3">
            <div class="flex items-center justify-between">
              <h4 class="text-xs font-extrabold uppercase tracking-wider text-bhookzy-charcoal">Delivery Partner – Terms &amp; Conditions</h4>
              <span class="text-[11px] font-bold text-gray-500">Policy v${esc(prog.policy_version || '1.1')}</span>
            </div>
            <div class="max-h-48 overflow-y-auto rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3.5 text-xs text-gray-700 whitespace-pre-line leading-relaxed">${esc(prog.terms_text || '')}</div>
            <label class="flex items-start gap-2.5 cursor-pointer select-none">
              <input type="checkbox" data-draft-check="terms_accepted" name="terms_accepted" ${d.terms_accepted ? 'checked' : ''} class="mt-0.5 w-4 h-4 accent-bhookzy-orange">
              <span class="text-xs font-bold text-gray-800">
                I confirm my documents are genuine and I agree to the <strong class="text-bhookzy-orange">Delivery Partner Terms &amp; Conditions</strong> (${prog.commission_pct || 75}% delivery charge commission, ₹${prog.min_withdrawal || 700} min withdrawal). *
              </span>
            </label>
          </div>

          <p id="regError" role="alert" class="hidden rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700"></p>
          <div class="flex items-center justify-between gap-3">
            <button type="button" data-act="reg-goto" data-step="2" class="px-4 py-3 rounded-xl bg-gray-100 text-gray-700 font-extrabold text-xs">← Back</button>
            <button id="regSubmitBtn" type="submit" class="flex-1 py-3.5 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-sm shadow-lg">
              Submit Partner Application →
            </button>
          </div>
        </div>
      </form>
    `;
  }

  /* ------------------------- Pre-Approval / Doc Correction View ------------------------- */
  function renderPreApprovalView() {
    const p = state.partner;
    const isCorr = p.status === 'correction_requested';
    const isRej = p.status === 'rejected' || p.status === 'suspended';
    const needsDlRc = p.vehicle_category === 'other' || (p.vehicle_category === 'e_vehicle' && !p.vehicle_ev_exempt);

    return `
      <div class="max-w-2xl mx-auto bg-white rounded-3xl border border-bhookzy-border p-6 sm:p-8 shadow-sm space-y-5">
        <div class="text-center space-y-2.5">
          <div class="text-4xl">${isCorr ? '📝' : isRej ? '⚠️' : '⏳'}</div>
          <span class="inline-block px-3 py-1 rounded-full text-xs font-extrabold ${isCorr ? 'bg-orange-100 text-orange-800' : isRej ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}">
            ${isCorr ? 'Document Correction Requested' : isRej ? `Application ${p.status.toUpperCase()}` : 'Pending Admin Verification'}
          </span>
          <h2 class="font-display text-2xl font-extrabold text-bhookzy-charcoal">Welcome, ${esc(p.full_name)}!</h2>
          <p class="text-xs text-gray-600 max-w-md mx-auto">
            Partner ID: <strong>${esc(p.partner_code)}</strong>.
            ${isCorr ? `Admin note: <strong class="text-orange-700">${esc(p.correction_note || p.rejection_reason)}</strong>`
              : isRej ? `Reason: <strong class="text-rose-700">${esc(p.rejection_reason || 'Verification declined')}</strong>`
              : 'Our team is verifying your KYC documents and bank details. Once approved, live order assignments will activate here.'}
          </p>
        </div>

        <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-4 text-xs grid sm:grid-cols-2 gap-2">
          <div><span class="text-gray-500">Mobile:</span> <strong>${esc(p.phone)}</strong></div>
          <div><span class="text-gray-500">Category:</span> <strong>${esc(p.vehicle_category)} (${esc(p.vehicle_type)})</strong></div>
          <div><span class="text-gray-500">Vehicle No:</span> <strong>${esc(p.vehicle_number || 'Not required')}</strong></div>
          <div><span class="text-gray-500">Aadhaar:</span> <strong>${esc(p.aadhaar_masked)}</strong></div>
          <div><span class="text-gray-500">PAN:</span> <strong>${esc(p.pan_number)}</strong></div>
          <div><span class="text-gray-500">Bank:</span> <strong>${esc(p.bank_account_number || 'Saved')} (${esc(p.bank_ifsc || '-')})</strong></div>
        </div>

        ${isCorr || p.status === 'pending' ? `
          <form data-submit="resubmit-docs" class="rounded-2xl border border-bhookzy-border p-4 space-y-3 bg-orange-50/40">
            <div class="font-extrabold text-xs text-bhookzy-charcoal">${isCorr ? '📤 Re-upload Corrected Documents / Bank Info' : '📤 Need to replace any uploaded photo before review?'}</div>
            <div class="grid sm:grid-cols-2 gap-2.5 text-xs">
              ${[['photo', 'Profile Photo'], ['aadhaar', 'Aadhaar Photo'], ['pan', 'PAN Photo'], ...(needsDlRc ? [['dl', 'DL Front'], ['dl_back', 'DL Back'], ['rc', 'Vehicle RC']] : [])].map(([k, lbl]) => `
                <label class="block p-2.5 rounded-xl bg-white border border-bhookzy-border">
                  <span class="block font-bold text-gray-700">${esc(lbl)}</span>
                  <input type="file" name="${k}" accept="image/*" class="mt-1 text-[11px] w-full">
                </label>
              `).join('')}
            </div>
            <div class="grid sm:grid-cols-3 gap-2 text-xs">
              <input name="bank_account_holder" placeholder="Bank Holder Name (optional)" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border font-semibold">
              <input name="bank_account_number" placeholder="Bank Account No (optional)" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border font-semibold">
              <input name="bank_ifsc" placeholder="IFSC Code (optional)" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border font-semibold uppercase">
            </div>
            <button type="submit" class="px-4 py-2.5 rounded-xl bg-bhookzy-charcoal text-amber-300 font-extrabold text-xs">Submit Updated Documents for Review →</button>
          </form>
        ` : ''}

        <div class="text-center">
          <button type="button" data-act="refresh" class="px-5 py-2.5 rounded-xl bg-bhookzy-orange text-white text-xs font-extrabold">↻ Check Verification Status</button>
        </div>
      </div>
    `;
  }

  /* ------------------------- Approved Partner Dashboard ------------------------- */
  function renderDashboardView() {
    const d = state.dashboard;
    if (!d) return '<div class="py-12 text-center text-sm font-bold text-gray-500">Loading your partner dashboard…</div>';
    const p = d.partner;
    const s = d.stats || {};
    const prog = d.program || { commission_pct: 75, min_withdrawal: 700 };
    const avail = d.available_orders || [];

    return `
      <!-- Top Control Strip -->
      <section class="rounded-3xl bg-gradient-to-r from-bhookzy-charcoal via-[#29170D] to-[#3B1810] text-white p-5 shadow-lg space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-[11px] font-bold text-amber-300 uppercase tracking-wide">${esc(p.partner_code)} · ${esc(p.vehicle_category)} (${esc(p.vehicle_type)})</div>
            <h2 class="font-display text-xl sm:text-2xl font-extrabold">${esc(p.full_name)}</h2>
            <p class="text-[11px] text-gray-300">${prog.commission_pct}% of delivery charges · ${p.bank_verified ? 'Bank Verified ✓' : 'Bank Verification Pending'}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="soundStatusBtn" type="button" data-act="enable-sound" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold">🔔 Sound</button>
            ${typeof Notification !== 'undefined' && state.notifPerm !== 'granted' ? `
              <button type="button" data-act="enable-notif" class="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold border border-white/15">
                📲 Enable Push Alerts
              </button>
            ` : ''}
            <button type="button" data-act="toggle-gps" class="px-3 py-2 rounded-xl text-xs font-extrabold border ${state.gpsWatchId !== null ? 'bg-sky-600 border-sky-400 text-white' : 'bg-white/10 border-white/15 text-gray-200'}">
              ${state.gpsWatchId !== null ? '📍 GPS Live' : '📍 Start GPS'}
            </button>
            <button type="button" data-act="toggle-online" class="px-4 py-2 rounded-xl text-xs font-extrabold shadow ${p.is_online ? 'bg-emerald-500 text-white' : 'bg-white/15 text-gray-200 border border-white/20'}">
              ${p.is_online ? '🟢 ONLINE — Receiving Orders' : '⚫ OFFLINE — Go Online'}
            </button>
          </div>
        </div>
        ${avail.length ? `
          <div class="rounded-2xl bg-amber-400/20 border border-amber-300/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-amber-200">⚡ ${avail.length} New Delivery Request${avail.length > 1 ? 's' : ''} Waiting!</span>
            <button type="button" data-act="open-first-popup" class="px-3 py-1.5 rounded-xl bg-amber-400 text-bhookzy-charcoal text-xs font-extrabold">View Request Popup →</button>
          </div>
        ` : ''}
      </section>

      <!-- Navigation Tabs -->
      <nav class="flex gap-1.5 overflow-x-auto pb-1">
        ${[
          ['overview', '📊 Overview'],
          ['orders', `🛵 My Orders${s.active_deliveries ? ` (${s.active_deliveries})` : ''}`],
          ['earnings', '💰 Earnings & Ledger'],
          ['wallet', '🏦 Wallet & Withdraw'],
          ['support', '🎧 Support & Terms'],
        ].map(([k, lbl]) => `
          <button type="button" data-act="tab" data-tab="${k}" class="shrink-0 px-4 py-2.5 rounded-2xl text-xs font-extrabold transition ${state.tab === k ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'bg-white border border-bhookzy-border text-gray-700 hover:border-bhookzy-orange'}">
            ${lbl}
          </button>
        `).join('')}
      </nav>

      ${state.tab === 'overview' ? renderOverviewTab(d) : ''}
      ${state.tab === 'orders' ? renderOrdersTab(d) : ''}
      ${state.tab === 'earnings' ? renderEarningsTab(d) : ''}
      ${state.tab === 'wallet' ? renderWalletTab(d) : ''}
      ${state.tab === 'support' ? renderSupportTab(d) : ''}
    `;
  }

  function renderOverviewTab(d) {
    const s = d.stats || {};
    const avail = (d.available_orders || []).filter((o) => !declinedIds.has(Number(o.id)));
    const activeOrders = (d.orders || []).filter((o) => !['delivered', 'cancelled'].includes(o.status));

    return `
      <div class="space-y-5">
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-gray-500 uppercase">Total Earnings</div><div class="text-lg font-extrabold text-bhookzy-charcoal mt-0.5">${inr2(s.total_earnings)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-emerald-700 uppercase">Today's Earnings</div><div class="text-lg font-extrabold text-emerald-700 mt-0.5">${inr2(s.today_earnings)}</div><div class="text-[10px] text-gray-500">${s.today_deliveries || 0} trips today</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-blue-700 uppercase">Available Wallet</div><div class="text-lg font-extrabold text-blue-700 mt-0.5">${inr2(s.available_balance)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-purple-700 uppercase">Withdrawable</div><div class="text-lg font-extrabold text-purple-700 mt-0.5">${inr2(s.withdrawable_balance)}</div><div class="text-[10px] text-gray-500">Min ₹${s.min_withdrawal || 700}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-amber-700 uppercase">Pending Payout</div><div class="text-lg font-extrabold text-amber-600 mt-0.5">${inr2(s.pending_withdrawal)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-emerald-700 uppercase">Completed</div><div class="text-lg font-extrabold text-emerald-700 mt-0.5">${s.completed_deliveries || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-rose-700 uppercase">Cancelled</div><div class="text-lg font-extrabold text-rose-600 mt-0.5">${s.cancelled_deliveries || 0}</div></div>
        </div>

        ${avail.length ? `
          <div class="bg-white rounded-3xl border-2 border-amber-400 p-4 sm:p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="font-display font-extrabold text-base text-bhookzy-charcoal">⚡ Live New Delivery Requests (${avail.length})</h3>
              <span class="text-[11px] text-amber-800 font-bold">First online partner to accept gets it!</span>
            </div>
            <div class="grid sm:grid-cols-2 gap-3">
              ${avail.map((o) => `
                <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-4 space-y-2.5 text-xs">
                  <div class="flex items-start justify-between gap-2">
                    <div>
                      <div class="font-extrabold text-sm text-gray-900">${esc(o.order_code)}</div>
                      <div class="text-[11px] text-gray-500">From <strong>${esc(o.pickup_name || 'Kitchen')}</strong> · ${o.distance_km != null ? `${o.distance_km} km` : 'Local'}</div>
                    </div>
                    <div class="text-right">
                      <div class="font-extrabold text-emerald-700 text-sm">+${inr2(o.partner_earning)}</div>
                      <div class="text-[10px] text-gray-500">Fee ${inr2(o.delivery_fee)}</div>
                    </div>
                  </div>
                  <div class="text-[11px] text-gray-700"><strong>Pickup:</strong> ${esc(o.pickup_address || '—')}</div>
                  <div class="text-[11px] text-gray-700"><strong>Drop:</strong> ${esc(o.customer_name)} — ${esc(o.address_house)}, ${esc(o.address_area)}</div>
                  <div class="grid grid-cols-2 gap-2 pt-1">
                    <button type="button" data-act="reject-order" data-id="${o.id}" class="py-2 rounded-xl bg-white border border-rose-200 text-rose-700 font-extrabold">Reject</button>
                    <button type="button" data-act="accept-order" data-id="${o.id}" class="py-2 rounded-xl bg-emerald-600 text-white font-extrabold shadow">Accept →</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : `
          <div class="bg-white rounded-2xl border border-bhookzy-border p-5 text-center text-xs text-gray-500">
            ${d.partner.is_online ? '🟢 You are Online. Keep this tab open — loud notifications + popups appear automatically when a new order arrives.' : '⚫ Switch to <strong>ONLINE</strong> above to receive new delivery requests.'}
          </div>
        `}

        ${activeOrders.length ? `
          <div class="space-y-3">
            <h3 class="font-display font-extrabold text-base text-bhookzy-charcoal">🚀 Active Deliveries In Progress</h3>
            ${activeOrders.map(renderOrderCard).join('')}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderOrderCard(o) {
    const stage = o.delivery_stage || 'assigned';
    const stageSteps = [
      ['accepted', 'Accepted', o.partner_accepted_at],
      ['reached_pickup', 'At Pickup', o.partner_reached_pickup_at],
      ['picked_up', 'Picked Up', o.partner_picked_up_at],
      ['out_for_delivery', 'On Way', o.out_for_delivery_at],
      ['delivered', 'Delivered', o.delivered_at],
    ];
    const currentIdx = stageSteps.findIndex(([k]) => k === stage);
    const isFinished = o.status === 'delivered' || o.status === 'cancelled';

    let nextActionHtml = '';
    if (!isFinished) {
      if (stage === 'assigned') {
        nextActionHtml = `
          <button type="button" data-act="order-stage" data-id="${o.id}" data-stage="accepted" class="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-extrabold">✓ Accept Assignment</button>
          <button type="button" data-act="reject-order" data-id="${o.id}" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold">Decline</button>
        `;
      } else if (stage === 'accepted') {
        nextActionHtml = `<button type="button" data-act="order-stage" data-id="${o.id}" data-stage="reached_pickup" class="px-4 py-2 rounded-xl bg-amber-500 text-bhookzy-charcoal text-xs font-extrabold shadow">📍 Reached Pickup Location</button>`;
      } else if (stage === 'reached_pickup') {
        nextActionHtml = `<button type="button" data-act="order-stage" data-id="${o.id}" data-stage="picked_up" class="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-extrabold shadow">📦 Confirm Order Picked Up</button>`;
      } else if (stage === 'picked_up') {
        nextActionHtml = `<button type="button" data-act="order-stage" data-id="${o.id}" data-stage="out_for_delivery" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold shadow">🛵 Start Out for Delivery</button>`;
      } else if (stage === 'out_for_delivery') {
        nextActionHtml = `<button type="button" data-act="order-stage" data-id="${o.id}" data-stage="delivered" data-cod="${o.payment_method === 'cod' ? '1' : '0'}" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow">✓ Mark Delivered</button>`;
      }
    }

    const pickupMaps = o.restaurant_maps_url || (o.restaurant_lat && o.restaurant_lng ? `https://maps.google.com/?q=${o.restaurant_lat},${o.restaurant_lng}` : null);
    const dropMaps = o.customer_lat && o.customer_lng ? `https://maps.google.com/?q=${o.customer_lat},${o.customer_lng}` : null;

    return `
      <div class="bg-white rounded-3xl border border-bhookzy-border p-4 sm:p-5 space-y-3.5 text-xs shadow-sm">
        <div class="flex flex-wrap items-start justify-between gap-2 border-b border-bhookzy-border pb-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-display font-extrabold text-base text-bhookzy-charcoal">${esc(o.order_code)}</span>
              <span class="px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${o.status === 'delivered' ? 'bg-emerald-100 text-emerald-800' : o.status === 'cancelled' ? 'bg-rose-100 text-rose-800' : 'bg-blue-100 text-blue-800'}">
                ${esc(stage.replace(/_/g, ' ').toUpperCase())}
              </span>
            </div>
            <div class="text-[11px] text-gray-500 mt-0.5">
              ${esc(o.vendor_type === 'street_food' ? 'Street Food Vendor' : 'Kitchen')}: <strong>${esc(o.restaurant_name || 'Bhookzy')}</strong>
              ${o.distance_km != null ? ` · 📏 <strong>${o.distance_km} km</strong>` : ''}
            </div>
          </div>
          <div class="text-right">
            <div class="text-[10px] text-gray-500 font-bold uppercase">Your Share (${o.partner_commission_rate || 75}%)</div>
            <div class="text-base font-extrabold text-emerald-700">${inr2(o.partner_earning)}</div>
            <div class="text-[10px] text-gray-500">Fee: ${inr2(o.delivery_fee)}${o.free_delivery_incentive > 0 ? ` + ₹${o.free_delivery_incentive} bonus` : ''}</div>
          </div>
        </div>

        ${o.status !== 'cancelled' ? `
          <div class="grid grid-cols-5 gap-1 text-center text-[10px]">
            ${stageSteps.map(([k, lbl, at], idx) => {
              const done = currentIdx >= idx;
              return `
                <div class="p-1.5 rounded-xl border ${done ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-bold' : 'bg-gray-50 border-gray-200 text-gray-400'}">
                  <div>${done ? '✓' : '○'} ${lbl}</div>
                  ${at ? `<div class="text-[9px] text-emerald-700 truncate">${fmtDt(at)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}

        <div class="grid sm:grid-cols-2 gap-3">
          <div class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border space-y-1">
            <div class="font-extrabold text-gray-800">🏪 Pickup: ${esc(o.restaurant_name || 'Kitchen')}</div>
            <div class="text-[11px] text-gray-600">${esc(o.restaurant_address || o.restaurant_area || '—')}</div>
            <div class="flex flex-wrap gap-2 pt-1">
              ${!isFinished && o.restaurant_phone ? `<a href="tel:${esc(o.restaurant_phone)}" class="px-2.5 py-1 rounded-lg bg-white border border-bhookzy-border font-bold text-gray-800">📞 Call Kitchen</a>` : ''}
              ${pickupMaps ? `<a href="${esc(pickupMaps)}" target="_blank" rel="noopener" class="px-2.5 py-1 rounded-lg bg-white border border-bhookzy-border font-bold text-blue-700">🗺 Map ↗</a>` : ''}
            </div>
          </div>
          <div class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border space-y-1">
            <div class="font-extrabold text-gray-800">🏠 Customer: ${esc(o.customer_name)}</div>
            <div class="text-[11px] text-gray-600">${esc(o.address_house)}, ${esc(o.address_area)}${o.address_landmark ? ` (${esc(o.address_landmark)})` : ''}</div>
            ${o.delivery_instructions ? `<div class="text-[11px] text-amber-800 font-bold">Note: ${esc(o.delivery_instructions)}</div>` : ''}
            <div class="flex flex-wrap gap-2 pt-1">
              ${!isFinished && o.customer_phone && !o.customer_phone.startsWith('X')
                ? `<a href="tel:${esc(o.customer_phone)}" class="px-2.5 py-1 rounded-lg bg-white border border-bhookzy-border font-bold text-emerald-700">📞 Call Customer</a>`
                : `<span class="text-[11px] text-gray-500">Contact: ${esc(o.customer_phone || 'Protected')}</span>`}
              ${dropMaps ? `<a href="${esc(dropMaps)}" target="_blank" rel="noopener" class="px-2.5 py-1 rounded-lg bg-white border border-bhookzy-border font-bold text-blue-700">🗺 Map ↗</a>` : ''}
            </div>
          </div>
        </div>

        ${(o.items || []).length ? `
          <div class="rounded-xl bg-gray-50 px-3 py-2 text-[11px] text-gray-700">
            <strong>Items:</strong> ${(o.items || []).map((i) => `${esc(i.name)}${i.variant ? ` (${esc(i.variant)})` : ''} ×${i.qty}`).join(', ')}
          </div>
        ` : ''}

        ${o.payment_method === 'cod' && !isFinished ? `
          <div class="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-extrabold text-amber-900">
            💵 Collect Cash on Delivery: ${inr2(o.total)} (Order Total)
          </div>
        ` : ''}

        ${nextActionHtml ? `<div class="flex flex-wrap gap-2 pt-1">${nextActionHtml}</div>` : ''}
      </div>
    `;
  }

  function renderOrdersTab(d) {
    const orders = d.orders || [];
    const avail = (d.available_orders || []).filter((o) => !declinedIds.has(Number(o.id)));
    const f = state.orderFilter;

    let filtered = orders;
    if (f === 'incoming') filtered = [];
    else if (f === 'accepted') filtered = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status) && o.delivery_stage === 'accepted');
    else if (f === 'pickup_pending') filtered = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status) && ['assigned', 'accepted', 'reached_pickup'].includes(o.delivery_stage));
    else if (f === 'picked_up') filtered = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status) && o.delivery_stage === 'picked_up');
    else if (f === 'out_for_delivery') filtered = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status) && o.delivery_stage === 'out_for_delivery');
    else if (f === 'completed') filtered = orders.filter((o) => o.status === 'delivered');
    else if (f === 'cancelled') filtered = orders.filter((o) => o.status === 'cancelled');

    const pills = [
      ['all', `All (${orders.length})`],
      ['incoming', `Incoming (${avail.length})`],
      ['pickup_pending', 'Pickup Pending'],
      ['picked_up', 'Picked Up'],
      ['out_for_delivery', 'Out for Delivery'],
      ['completed', 'Completed'],
      ['cancelled', 'Cancelled'],
    ];

    return `
      <div class="space-y-4">
        <div class="flex gap-1.5 overflow-x-auto pb-1 text-xs">
          ${pills.map(([k, lbl]) => `
            <button type="button" data-act="order-filter" data-f="${k}" class="shrink-0 px-3 py-1.5 rounded-xl font-extrabold ${f === k ? 'bg-bhookzy-orange text-white' : 'bg-white border border-bhookzy-border text-gray-700'}">${lbl}</button>
          `).join('')}
        </div>

        ${(f === 'incoming' || (f === 'all' && avail.length)) ? `
          <div class="space-y-2.5">
            ${avail.map((o) => `
              <div class="bg-amber-50/70 rounded-2xl border-2 border-amber-300 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div class="font-extrabold text-sm">${esc(o.order_code)} · ${esc(o.pickup_name || 'Kitchen')}</div>
                  <div class="text-gray-600">${esc(o.pickup_address)} → ${esc(o.address_area)} (${o.distance_km != null ? `${o.distance_km} km` : 'Local'})</div>
                </div>
                <div class="flex items-center gap-2">
                  <span class="font-extrabold text-emerald-700 text-sm">${inr2(o.partner_earning)}</span>
                  <button type="button" data-act="reject-order" data-id="${o.id}" class="px-3 py-2 rounded-xl bg-white border border-rose-200 text-rose-700 font-extrabold">Reject</button>
                  <button type="button" data-act="accept-order" data-id="${o.id}" class="px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold">Accept ✓</button>
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}

        ${f !== 'incoming' ? (filtered.length ? `<div class="space-y-3">${filtered.map(renderOrderCard).join('')}</div>` : '<div class="bg-white rounded-2xl border border-bhookzy-border p-8 text-center text-xs text-gray-500">No deliveries found under this filter.</div>') : ''}
      </div>
    `;
  }

  function renderEarningsTab(d) {
    const prog = d.program || { commission_pct: 75 };
    const daily = d.daily_earnings || [];
    const monthly = d.monthly_earnings || [];
    const ledger = d.ledger || [];
    const view = state.earningsView;

    return `
      <div class="space-y-4">
        <div class="rounded-2xl bg-gradient-to-r from-emerald-900 to-bhookzy-charcoal text-white p-4 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-extrabold text-sm text-amber-300">Automatic ${prog.commission_pct}% / ${100 - prog.commission_pct}% Delivery Fee Split</div>
            <div class="text-gray-200 mt-0.5">Calculated purely on collected delivery charges: ₹30 → ${inr2(30 * prog.commission_pct / 100)} · ₹40 → ${inr2(40 * prog.commission_pct / 100)} · ₹50 → ${inr2(50 * prog.commission_pct / 100)}. Free-delivery ₹0 orders generate ₹0 fee share.</div>
          </div>
        </div>

        <div class="flex gap-1.5 text-xs">
          ${[['ledger', 'Immutable Ledger'], ['daily', 'Daily Reports'], ['monthly', 'Monthly Reports']].map(([k, lbl]) => `
            <button type="button" data-act="earn-view" data-v="${k}" class="px-3.5 py-2 rounded-xl font-extrabold ${view === k ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">${lbl}</button>
          `).join('')}
        </div>

        <div class="bg-white rounded-2xl border border-bhookzy-border p-4 overflow-x-auto text-xs">
          ${view === 'ledger' ? (!ledger.length ? '<div class="py-8 text-center text-gray-500">Completed deliveries will appear in your immutable ledger here.</div>' : `
            <table class="w-full text-left">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr><th class="py-2 pr-3">Date</th><th class="py-2 pr-3">Order</th><th class="py-2 pr-3">Type</th><th class="py-2 pr-3">Delivery Fee</th><th class="py-2 pr-3">Partner (${prog.commission_pct}%)</th><th class="py-2 pr-3">Company (${100 - prog.commission_pct}%)</th></tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${ledger.map((l) => `
                  <tr>
                    <td class="py-2.5 pr-3 text-gray-600">${fmtDt(l.created_at)}</td>
                    <td class="py-2.5 pr-3 font-extrabold">${esc(l.order_code || '—')}</td>
                    <td class="py-2.5 pr-3">${esc(l.entry_type.replace(/_/g, ' '))}</td>
                    <td class="py-2.5 pr-3">${inr2(l.delivery_charge)}</td>
                    <td class="py-2.5 pr-3 font-extrabold ${l.partner_amount < 0 ? 'text-rose-600' : 'text-emerald-700'}">${l.partner_amount >= 0 ? '+' : ''}${inr2(l.partner_amount)}</td>
                    <td class="py-2.5 pr-3 text-gray-500">${inr2(l.company_amount)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `) : ''}

          ${view === 'daily' ? (!daily.length ? '<div class="py-8 text-center text-gray-500">No daily reports yet.</div>' : `
            <table class="w-full text-left">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr><th class="py-2 pr-3">Date</th><th class="py-2 pr-3">Deliveries</th><th class="py-2 pr-3">Delivery Charges</th><th class="py-2 pr-3">Your 75% Share</th><th class="py-2 pr-3">Company 25% Share</th></tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${daily.map((r) => `
                  <tr>
                    <td class="py-2.5 pr-3 font-bold">${esc(r.date)}</td>
                    <td class="py-2.5 pr-3">${r.deliveries}</td>
                    <td class="py-2.5 pr-3">${inr2(r.delivery_fees)}</td>
                    <td class="py-2.5 pr-3 font-extrabold text-emerald-700">${inr2(r.partner_earnings)}</td>
                    <td class="py-2.5 pr-3 text-gray-500">${inr2(r.company_share)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `) : ''}

          ${view === 'monthly' ? (!monthly.length ? '<div class="py-8 text-center text-gray-500">No monthly reports yet.</div>' : `
            <table class="w-full text-left">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr><th class="py-2 pr-3">Month</th><th class="py-2 pr-3">Deliveries</th><th class="py-2 pr-3">Delivery Charges</th><th class="py-2 pr-3">Your 75% Share</th><th class="py-2 pr-3">Company 25% Share</th></tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${monthly.map((r) => `
                  <tr>
                    <td class="py-2.5 pr-3 font-bold">${esc(r.month)}</td>
                    <td class="py-2.5 pr-3">${r.deliveries}</td>
                    <td class="py-2.5 pr-3">${inr2(r.delivery_fees)}</td>
                    <td class="py-2.5 pr-3 font-extrabold text-emerald-700">${inr2(r.partner_earnings)}</td>
                    <td class="py-2.5 pr-3 text-gray-500">${inr2(r.company_share)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `) : ''}
        </div>
      </div>
    `;
  }

  function renderWalletTab(d) {
    const p = d.partner;
    const s = d.stats || {};
    const wds = d.withdrawals || [];
    const minWd = s.min_withdrawal || 700;
    const pctFill = Math.min(100, Math.round(((s.available_balance || 0) / minWd) * 100));

    return `
      <div class="grid md:grid-cols-5 gap-4">
        <div class="md:col-span-2 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-4">
          <div>
            <div class="text-[11px] font-bold uppercase text-gray-500">Available Wallet Balance</div>
            <div class="text-3xl font-black text-bhookzy-charcoal mt-0.5">${inr2(s.available_balance)}</div>
            <div class="text-[11px] text-gray-500 mt-1">
              Pending Withdrawal: <strong>${inr2(s.pending_withdrawal)}</strong> · Total Paid: <strong>${inr2(s.paid_out)}</strong>
            </div>
          </div>

          <div class="space-y-1.5">
            <div class="flex justify-between text-[11px] font-bold">
              <span>Minimum Withdrawal Goal (₹${minWd})</span>
              <span>${pctFill}%</span>
            </div>
            <div class="h-2.5 rounded-full bg-gray-100 overflow-hidden">
              <div class="h-full ${s.can_withdraw ? 'bg-emerald-500' : 'bg-bhookzy-orange'}" style="width:${pctFill}%"></div>
            </div>
            <p class="text-[11px] ${s.can_withdraw ? 'text-emerald-700 font-bold' : 'text-amber-800 font-semibold'}">
              ${s.can_withdraw
                ? `✓ Eligible! You can withdraw up to ${inr2(s.withdrawable_balance)}.`
                : `Earn ${inr2(s.shortfall_to_withdraw)} more to unlock withdrawals (Minimum ₹${minWd}).`}
            </p>
          </div>

          <div class="rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3 text-[11px] space-y-1">
            <div class="font-bold text-gray-800">Registered Bank Account ${p.bank_verified ? '<span class="text-emerald-700">(Verified ✓)</span>' : '<span class="text-amber-700">(Pending Admin Check)</span>'}</div>
            <div class="text-gray-600">${esc(p.bank_account_holder || '-')} · ${esc(p.bank_account_number || '-')} (${esc(p.bank_ifsc || '-')})</div>
            ${p.upi_id ? `<div class="text-gray-600">UPI: ${esc(p.upi_id)}</div>` : ''}
          </div>

          <form data-submit="withdraw" class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-gray-700 mb-1">Withdrawal Amount (₹${minWd} min)</label>
              <input name="amount" type="number" step="0.01" min="${minWd}" max="${s.available_balance || minWd}" value="${s.can_withdraw ? s.available_balance : ''}" ${!s.can_withdraw ? 'disabled' : ''} placeholder="Enter amount" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-sm font-bold disabled:opacity-50">
            </div>
            <div>
              <label class="block text-xs font-bold text-gray-700 mb-1">Payout Method</label>
              <select name="payout_method" ${!s.can_withdraw ? 'disabled' : ''} class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-bold disabled:opacity-50">
                <option value="bank">Bank Account Transfer (${esc(p.bank_account_number || 'Saved')})</option>
                ${p.upi_id ? `<option value="upi">UPI (${esc(p.upi_id)})</option>` : ''}
              </select>
            </div>
            <button type="submit" ${!s.can_withdraw ? 'disabled' : ''} class="w-full py-3 rounded-xl font-extrabold text-xs ${s.can_withdraw ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow' : 'bg-gray-200 text-gray-500 cursor-not-allowed'}">
              ${s.can_withdraw ? 'Request Withdrawal →' : `Locked Below ₹${minWd} Minimum`}
            </button>
          </form>
        </div>

        <div class="md:col-span-3 bg-white rounded-3xl border border-bhookzy-border p-5 space-y-3">
          <h3 class="font-display font-extrabold text-base text-bhookzy-charcoal">Payout History (${wds.length})</h3>
          ${!wds.length ? '<div class="py-10 text-center text-xs text-gray-500">No withdrawal requests submitted yet.</div>' : `
            <div class="overflow-x-auto text-xs">
              <table class="w-full text-left">
                <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                  <tr><th class="py-2 pr-3">Date</th><th class="py-2 pr-3">Amount</th><th class="py-2 pr-3">Method</th><th class="py-2 pr-3">Status</th><th class="py-2">UTR / Note</th></tr>
                </thead>
                <tbody class="divide-y divide-bhookzy-border">
                  ${wds.map((w) => `
                    <tr>
                      <td class="py-2.5 pr-3 text-gray-600">${fmtDt(w.created_at)}</td>
                      <td class="py-2.5 pr-3 font-extrabold">${inr2(w.amount)}</td>
                      <td class="py-2.5 pr-3 uppercase">${esc(w.payout_method)}</td>
                      <td class="py-2.5 pr-3">
                        <span class="px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${w.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : w.status === 'rejected' ? 'bg-rose-100 text-rose-800' : w.status === 'processing' ? 'bg-violet-100 text-violet-800' : w.status === 'approved' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-900'}">
                          ${esc(w.status.toUpperCase())}
                        </span>
                      </td>
                      <td class="py-2.5 text-[11px] text-gray-600">${esc(w.transaction_ref || w.admin_note || '—')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;
  }

  function renderSupportTab(d) {
    const tickets = d.tickets || [];
    const prog = d.program || {};
    return `
      <div class="grid md:grid-cols-2 gap-4">
        <div class="bg-white rounded-3xl border border-bhookzy-border p-5 space-y-4">
          <h3 class="font-display font-extrabold text-base">Raise Complaint / Support Ticket</h3>
          <form data-submit="ticket" class="space-y-3">
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Subject *</label><input name="subject" required maxlength="120" placeholder="e.g. Payout query / order adjustment" class="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold"></div>
            <div><label class="block text-xs font-bold text-gray-700 mb-1">Message *</label><textarea name="message" rows="3" required maxlength="1500" placeholder="Describe your issue with Order ID if applicable…" class="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold"></textarea></div>
            <button type="submit" class="px-5 py-2.5 rounded-xl bg-bhookzy-charcoal text-amber-300 text-xs font-extrabold">Submit Ticket →</button>
          </form>
          ${tickets.length ? `
            <div class="space-y-2 pt-2 border-t border-bhookzy-border">
              ${tickets.map((t) => `
                <div class="rounded-xl bg-[#FAF8F5] border border-bhookzy-border p-3 text-xs space-y-1">
                  <div class="flex justify-between"><strong>${esc(t.subject)}</strong><span class="uppercase font-extrabold text-[10px] text-bhookzy-orange">${esc(t.status)}</span></div>
                  <p class="text-gray-600">${esc(t.message)}</p>
                  ${t.admin_reply ? `<p class="text-emerald-800 bg-emerald-50 rounded-lg px-2 py-1 font-semibold">Admin: ${esc(t.admin_reply)}</p>` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
        <div class="bg-white rounded-3xl border border-bhookzy-border p-5 space-y-2">
          <div class="flex justify-between items-center">
            <h3 class="font-display font-extrabold text-base">Partner Policies &amp; Terms</h3>
            <span class="text-[11px] font-bold text-gray-500">v${esc(prog.policy_version || '1.1')}</span>
          </div>
          <div class="text-xs text-gray-700 whitespace-pre-line leading-relaxed max-h-[380px] overflow-y-auto">${esc(prog.terms_text || '')}</div>
        </div>
      </div>
    `;
  }

  /* ------------------------- Event Delegation ------------------------- */
  function validateRegStep(step) {
    const d = state.regDraft;
    const f = state.regFiles;
    if (step === 1) {
      if (d.full_name.trim().length < 2) return 'Enter your full name.';
      if (!/^[6-9]\d{9}$/.test(d.phone.replace(/\D/g, '').slice(-10))) return 'Enter a valid 10-digit Indian mobile number.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return 'Enter a valid email address.';
      if (d.password.length < 8) return 'Password must be at least 8 characters long.';
      if (!/^[6-9]\d{9}$/.test(d.emergency_contact.replace(/\D/g, '').slice(-10))) return 'Enter a valid 10-digit emergency contact number.';
      if (d.city.trim().length < 2) return 'Enter your city name.';
      if (!/^\d{6}$/.test(d.pin_code.trim())) return 'Enter a valid 6-digit PIN code.';
      if (d.address.trim().length < 8) return 'Enter your complete residential address.';
      if (!f.photo) return 'Please upload your Profile Photograph.';
    }
    if (step === 3) {
      if (d.aadhaar_number.replace(/\D/g, '').length !== 12) return 'Enter a valid 12-digit Aadhaar number.';
      if (!/^[A-Z]{5}\d{4}[A-Z]$/i.test(d.pan_number.trim())) return 'Enter a valid 10-character PAN number (e.g. ABCDE1234F).';
      if (!f.aadhaar) return 'Please upload your Aadhaar Card photo.';
      if (!f.pan) return 'Please upload your PAN Card photo.';
      if (isVehicleDlRcRequired()) {
        if (!d.vehicle_number.trim() || d.vehicle_number.trim().length < 4) return 'Enter your Vehicle Registration Number.';
        if (!d.dl_number.trim() || d.dl_number.trim().length < 6) return 'Enter your Driving Licence Number.';
        if (!f.dl) return 'Please upload your Driving Licence Front photo.';
        if (!f.rc) return 'Please upload your Vehicle RC photo.';
      }
      if (d.bank_account_holder.trim().length < 2) return 'Enter Bank Account Holder Name.';
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(d.bank_ifsc.trim())) return 'Enter a valid 11-character Bank IFSC code.';
      if (!/^\d{9,20}$/.test(d.bank_account_number.replace(/\s+/g, ''))) return 'Enter a valid 9-20 digit Bank Account Number.';
      if (!d.terms_accepted) return 'You must accept the Delivery Partner Terms & Conditions.';
    }
    return null;
  }

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.draft) {
      state.regDraft[el.dataset.draft] = el.value;
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.draftCheck) {
      state.regDraft[el.dataset.draftCheck] = !!el.checked;
      if (el.dataset.draftCheck === 'vehicle_ev_exempt') render();
    }
    if (el.dataset && el.dataset.file && el.files && el.files[0]) {
      const file = el.files[0];
      const url = URL.createObjectURL(file);
      state.regFiles[el.dataset.file] = { file, name: file.name, previewUrl: url };
      render();
    }
  });

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act], #hdrSignOutBtn');
    if (!btn) return;
    if (btn.id === 'hdrSignOutBtn') {
      await api('/logout', { method: 'POST' }).catch(() => {});
      stopRingingPopup();
      stopLivePolling();
      toggleGpsTracking(false);
      state.partner = null;
      state.dashboard = null;
      render();
      return;
    }

    const act = btn.dataset.act;
    if (act === 'auth-mode') {
      state.authMode = btn.dataset.mode;
      render();
    } else if (act === 'reg-goto') {
      const target = Number(btn.dataset.step || 1);
      if (target > state.regStep && state.regStep === 1) {
        const err = validateRegStep(1);
        if (err) { toast(err, true); return; }
      }
      state.regStep = target;
      render();
    } else if (act === 'reg-next') {
      const err = validateRegStep(state.regStep);
      if (err) { toast(err, true); return; }
      state.regStep = Number(btn.dataset.next || 2);
      render();
    } else if (act === 'pick-veh-cat') {
      state.regDraft.vehicle_category = btn.dataset.cat;
      if (btn.dataset.cat === 'bicycle') state.regDraft.vehicle_type = 'Bicycle';
      else if (btn.dataset.cat === 'e_vehicle') state.regDraft.vehicle_type = 'EV Scooter';
      else state.regDraft.vehicle_type = 'Bike';
      render();
    } else if (act === 'pick-veh-type') {
      state.regDraft.vehicle_type = btn.dataset.type;
      render();
    } else if (act === 'enable-sound') {
      unlockAudioOnGesture();
      const ctx = ensureAudioCtx();
      if (ctx && ctx.state === 'suspended') await ctx.resume().catch(() => {});
      const el = ensureRingAudio();
      if (el) {
        el.dataset.primed = '1';
        el.muted = false;
        el.volume = 1.0;
        if (!activePopupOrder) {
          el.currentTime = 0;
          el.play().then(() => {
            ringAudioBlocked = false;
            updateSoundBadge();
            setTimeout(() => { if (!activePopupOrder && el && !el.paused) { el.pause(); el.currentTime = 0; } }, 1100);
          }).catch(() => { playWebAudioFallbackBurst(); });
        } else {
          startAudioRingNow();
        }
      } else {
        playWebAudioFallbackBurst();
      }
      if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
      ringAudioBlocked = false;
      updateSoundBadge();
      if (activePopupOrder) renderNewOrderPopup(activePopupOrder);
      toast('Phone ring alert active & tested!');
    } else if (act === 'enable-notif') {
      if (typeof Notification !== 'undefined') {
        const perm = await Notification.requestPermission().catch(() => 'denied');
        state.notifPerm = perm;
        toast(perm === 'granted' ? 'Push notifications enabled!' : 'Browser notification permission denied.', perm !== 'granted');
        render();
      }
    } else if (act === 'open-first-popup') {
      const avail = (state.dashboard?.available_orders || []).filter((o) => !declinedIds.has(Number(o.id)));
      if (avail.length) startRingingPopup(avail[0]);
    } else if (act === 'refresh') {
      await boot();
    } else if (act === 'tab') {
      state.tab = btn.dataset.tab;
      render();
    } else if (act === 'order-filter') {
      state.orderFilter = btn.dataset.f;
      render();
    } else if (act === 'earn-view') {
      state.earningsView = btn.dataset.v;
      render();
    } else if (act === 'toggle-gps') {
      toggleGpsTracking(state.gpsWatchId === null);
    } else if (act === 'toggle-online') {
      try {
        unlockAudioOnGesture();
        const nextOnline = !state.partner.is_online;
        if (nextOnline && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          Notification.requestPermission().then((p) => { state.notifPerm = p; }).catch(() => {});
        }
        const r = await api('/online', { method: 'POST', body: { is_online: nextOnline } });
        state.partner.is_online = r.is_online;
        syncWakeLock(!!r.is_online);
        if (!r.is_online) stopRingingPopup();
        state.dashboard = await api('/dashboard');
        processIncomingOrders(state.dashboard.available_orders || []);
        toast(r.is_online ? 'You are now ONLINE — mobile ring alerts armed!' : 'You are now OFFLINE.');
        render();
      } catch (err) { toast(err.message, true); }
    } else if (act === 'accept-order') {
      try {
        stopRingingPopup();
        const res = await api(`/orders/${btn.dataset.id}/accept`, { method: 'POST' });
        toast(`Order ${res.order_code} accepted! Earning ${inr2(res.partner_earning)}`);
        state.dashboard = await api('/dashboard');
        state.tab = 'orders';
        state.orderFilter = 'all';
        render();
      } catch (err) {
        toast(err.message, true);
        state.dashboard = await api('/dashboard').catch(() => state.dashboard);
        processIncomingOrders(state.dashboard?.available_orders || []);
        render();
      }
    } else if (act === 'reject-order') {
      const orderId = Number(btn.dataset.id);
      stopRingingPopup();
      declinedIds.add(orderId);
      writeIdSet(DECLINED_KEY, declinedIds);
      try {
        await api(`/orders/${orderId}/reject`, { method: 'POST', body: { reason: 'Declined by delivery partner' } });
        state.dashboard = await api('/dashboard');
        processIncomingOrders(state.dashboard?.available_orders || []);
        toast('Order declined');
        render();
      } catch (err) { toast(err.message, true); }
    } else if (act === 'order-stage') {
      try {
        const stage = btn.dataset.stage;
        const isCod = btn.dataset.cod === '1';
        await api(`/deliveries/${btn.dataset.id}/stage`, { method: 'POST', body: { stage, collect_cod: isCod } });
        toast(`Updated status to ${stage.replace(/_/g, ' ').toUpperCase()} ✓`);
        state.dashboard = await api('/dashboard');
        render();
      } catch (err) { toast(err.message, true); }
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-submit]');
    if (!form) return;
    e.preventDefault();
    const kind = form.dataset.submit;

    if (kind === 'login') {
      const errBox = $('loginError');
      if (errBox) errBox.classList.add('hidden');
      const fd = new FormData(form);
      try {
        unlockAudioOnGesture();
        const r = await api('/login', { method: 'POST', body: { identifier: fd.get('identifier'), password: fd.get('password') } });
        state.partner = r.partner;
        if (state.partner.status === 'approved') {
          state.dashboard = await api('/dashboard');
          processIncomingOrders(state.dashboard.available_orders || []);
          startLivePolling();
        }
        toast('Signed in!');
        render();
      } catch (err) {
        if (errBox) { errBox.textContent = err.message; errBox.classList.remove('hidden'); }
      }
    } else if (kind === 'register') {
      const errBox = $('regError');
      if (errBox) errBox.classList.add('hidden');
      const errMsg = validateRegStep(3) || validateRegStep(1);
      if (errMsg) {
        if (errBox) { errBox.textContent = errMsg; errBox.classList.remove('hidden'); }
        toast(errMsg, true);
        return;
      }

      const d = state.regDraft;
      const fd = new FormData();
      Object.entries(d).forEach(([k, v]) => {
        if (k === 'vehicle_number' || k === 'dl_number') {
          if (isVehicleDlRcRequired() && v) fd.append(k, String(v).trim());
        } else if (v !== null && v !== undefined && v !== '') {
          fd.append(k, String(v));
        }
      });
      if (!d.terms_accepted) fd.set('terms_accepted', 'false');
      Object.entries(state.regFiles).forEach(([k, obj]) => {
        if (obj && obj.file) fd.append(k, obj.file);
      });

      const subBtn = $('regSubmitBtn');
      if (subBtn) { subBtn.disabled = true; subBtn.textContent = 'Uploading Documents & Creating Account…'; }
      try {
        const res = await api('/register', { method: 'POST', body: fd });
        state.partner = res.partner;
        toast(res.message || 'Application submitted!');
        render();
      } catch (err) {
        if (errBox) { errBox.textContent = err.message; errBox.classList.remove('hidden'); }
        toast(err.message, true);
      } finally {
        if (subBtn) { subBtn.disabled = false; subBtn.textContent = 'Submit Partner Application →'; }
      }
    } else if (kind === 'resubmit-docs') {
      try {
        const fd = new FormData(form);
        const res = await api('/resubmit-docs', { method: 'POST', body: fd });
        state.partner = res.partner;
        toast(res.message || 'Documents updated!');
        render();
      } catch (err) { toast(err.message, true); }
    } else if (kind === 'withdraw') {
      const fd = new FormData(form);
      try {
        await api('/withdrawals', { method: 'POST', body: { amount: Number(fd.get('amount')), payout_method: fd.get('payout_method') } });
        toast('Withdrawal request submitted! Admin will review & pay soon.');
        state.dashboard = await api('/dashboard');
        render();
      } catch (err) { toast(err.message, true); }
    } else if (kind === 'ticket') {
      const fd = new FormData(form);
      try {
        await api('/tickets', { method: 'POST', body: { subject: fd.get('subject'), message: fd.get('message') } });
        toast('Support ticket submitted!');
        state.dashboard = await api('/dashboard');
        render();
      } catch (err) { toast(err.message, true); }
    }
  });

  boot();
})();
