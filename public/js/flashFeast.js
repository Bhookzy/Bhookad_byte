/* Bhookzy storefront — FLASH FEAST Hot Deals: permanent homepage section, timed popup, notifications & atomic checkout. */
'use strict';
(() => {
  const DISMISS_KEY = 'bkz_ff_dismissed_v1';
  let deals = [];
  let notifications = [];
  let popupIdx = 0;
  let activeCheckoutDeal = null;
  let checkoutQty = 1;
  let checkoutPayment = 'cod';
  let checkoutKey = null;
  let timerStarted = false;

  const dismissedSet = () => {
    try { return new Set(JSON.parse(sessionStorage.getItem(DISMISS_KEY) || '[]')); } catch (_) { return new Set(); }
  };
  const markDismissed = (id) => {
    try {
      const s = dismissedSet();
      s.add(Number(id));
      sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...s].slice(-30)));
    } catch (_) { /* ignore */ }
  };

  function fmtTimer(expIso) {
    if (!expIso) return '00:00:00';
    const sec = Math.max(0, Math.floor((new Date(expIso).getTime() - Date.now()) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startCountdownLoop() {
    if (timerStarted) return;
    timerStarted = true;
    setInterval(() => {
      let expiredNow = false;
      document.querySelectorAll('[data-ff-timer]').forEach((el) => {
        const left = Math.max(0, Math.floor((new Date(el.dataset.ffTimer).getTime() - Date.now()) / 1000));
        el.textContent = left <= 0 ? 'EXPIRED' : fmtTimer(el.dataset.ffTimer);
        if (left <= 0) expiredNow = true;
      });
      if (expiredNow) refreshFlashFeast(true);
    }, 1000);
  }

  function syncFromMenu() {
    if (BK.menu && Array.isArray(BK.menu.hot_deals)) {
      const wantNonVeg = BK.world === 'nonveg';
      deals = BK.menu.hot_deals.filter((d) => {
        if (d.available_qty <= 0 || new Date(d.expires_at).getTime() <= Date.now()) return false;
        const isNV = d.food_type === 'non_veg' || d.food_type === 'egg';
        const scope = d.restaurant_food_scope || 'veg';
        if (wantNonVeg) return isNV || scope === 'non_veg' || scope === 'both' || d.food_type === 'other';
        return !isNV && scope !== 'non_veg';
      });
    }
  }

  function renderFlashSection() {
    const sec = $('flashFeastSection');
    const grid = $('flashFeastGrid');
    const popBtn = $('ffOpenPopupBtn');
    if (!sec || !grid) return;

    const enabled = BK.menu?.settings?.flash_feast ? BK.menu.settings.flash_feast.enabled !== false : true;
    if (!enabled || (BK.S && BK.S.restaurantId)) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');

    const live = deals.filter((d) => d.available_qty > 0 && new Date(d.expires_at).getTime() > Date.now());
    if (popBtn) popBtn.classList.toggle('hidden', !live.length);

    if (!live.length) {
      grid.className = 'block';
      grid.innerHTML = `<div class="rounded-2xl border border-dashed border-orange-300 bg-gradient-to-r from-orange-50/70 via-amber-50/60 to-rose-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <span class="w-11 h-11 rounded-2xl bg-gradient-to-br from-bhookzy-orange to-bhookzy-crimson text-white flex items-center justify-center text-xl shadow-sm shrink-0">🔥</span>
          <div class="min-w-0">
            <h3 class="font-display text-xs sm:text-sm font-extrabold text-bhookzy-charcoal">No Active Flash Feast Hot Deals Right Now</h3>
            <p class="text-[11px] text-gray-600 font-medium">When a freshly prepared dish becomes available as a limited-time rescue deal (up to 80% OFF), it drops right here!</p>
          </div>
        </div>
        <span class="px-3 py-1 rounded-full bg-white border border-orange-200 text-[10.5px] font-extrabold text-bhookzy-crimson">♻️ Zero-Waste Kitchen Initiative</span>
      </div>`;
      return;
    }

    grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';
    grid.innerHTML = live.map((d) => `
      <article class="group rounded-2xl border border-orange-300 bg-gradient-to-b from-white to-orange-50/30 shadow-lux-card hover:shadow-lux-hover overflow-hidden flex flex-col justify-between transition-all">
        <div class="relative h-36 bg-orange-50 overflow-hidden">
          <img src="${esc(BK.img(d.food_image, 450))}" alt="${esc(d.food_name)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300">
          <span class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent"></span>
          <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-bhookzy-crimson to-bhookzy-orange text-white text-[10px] font-extrabold shadow">🔥 ${d.discount_percent}% OFF</span>
          <span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-bhookzy-charcoal/90 text-amber-300 text-[10px] font-extrabold shadow">⏳ <span data-ff-timer="${esc(d.expires_at)}">${fmtTimer(d.expires_at)}</span></span>
          <div class="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-2 text-white">
            <span class="text-[10.5px] font-extrabold bg-black/55 backdrop-blur-xs px-2 py-0.5 rounded-md truncate">🏪 ${esc(d.restaurant_name)}</span>
            <span class="text-[10px] font-extrabold px-2 py-0.5 rounded-md ${d.available_qty <= 2 ? 'bg-rose-600' : 'bg-emerald-600'} shrink-0">Only ${d.available_qty} left</span>
          </div>
        </div>
        <div class="p-3 space-y-2 flex-1 flex flex-col justify-between">
          <div>
            <h3 class="font-display text-sm font-extrabold text-bhookzy-charcoal line-clamp-2 leading-snug">${esc(d.food_name)}</h3>
            <p class="text-[10.5px] text-emerald-700 font-bold mt-0.5">Save ${inr(d.savings)} • Freshly prepared &amp; quality-verified</p>
          </div>
          <div class="pt-2 border-t border-orange-200/70 flex items-center justify-between gap-2">
            <div class="flex items-baseline gap-1.5">
              <span class="font-display text-lg font-extrabold text-bhookzy-crimson">${inr(d.discounted_price)}</span>
              <span class="text-xs text-gray-400 line-through font-bold">${inr(d.original_price)}</span>
            </div>
            <button type="button" onclick="BK.openFlashCheckout(${d.id})" class="px-3.5 py-2 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold shadow-sm hover:brightness-105 active:scale-95 transition-all">Order Now ⚡</button>
          </div>
        </div>
      </article>`).join('');
    startCountdownLoop();
  }

  function renderPopup() {
    const modal = $('flashDealPopupModal');
    const body = $('flashPopupBody');
    if (!modal || !body) return;
    const live = deals.filter((d) => d.available_qty > 0 && new Date(d.expires_at).getTime() > Date.now());
    if (!live.length) {
      closeModal('flashDealPopupModal');
      return;
    }
    if (popupIdx >= live.length) popupIdx = 0;
    const d = live[popupIdx];
    body.innerHTML = `
      <div class="relative h-44 bg-orange-950">
        <img src="${esc(BK.img(d.food_image, 520))}" alt="${esc(d.food_name)}" class="w-full h-full object-cover">
        <span class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/30"></span>
        <div class="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <span class="px-2.5 py-1 rounded-full bg-gradient-to-r from-bhookzy-crimson to-bhookzy-orange text-white text-[10px] font-extrabold shadow">🔥 FLASH FEAST HOT DEAL</span>
          <span class="px-2.5 py-1 rounded-full bg-amber-300 text-bhookzy-charcoal text-[10px] font-extrabold shadow">LIMITED TIME OFFER</span>
        </div>
        <button type="button" onclick="BK.dismissFlashPopup(${d.id})" class="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/95 text-bhookzy-charcoal font-extrabold text-xs shadow">✕</button>
        <div class="absolute bottom-3 left-3.5 right-3.5 text-white flex items-end justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[11px] font-bold text-amber-300 truncate">🏪 ${esc(d.restaurant_name)}</div>
            <h3 class="font-display text-lg font-extrabold leading-tight line-clamp-2">${esc(d.food_name)}</h3>
          </div>
          <span class="px-2.5 py-1 rounded-xl bg-rose-600 text-white font-display font-extrabold text-sm shrink-0 shadow">${d.discount_percent}% OFF</span>
        </div>
      </div>
      <div class="p-4 sm:p-5 space-y-3.5">
        <div class="grid grid-cols-3 gap-2 text-center rounded-2xl bg-[#FAF8F5] border border-bhookzy-border p-3">
          <div>
            <span class="block text-[10px] font-bold text-gray-500">Original Price</span>
            <span class="font-display text-base font-extrabold text-gray-400 line-through">${inr(d.original_price)}</span>
          </div>
          <div>
            <span class="block text-[10px] font-bold text-emerald-700">Hot Deal Price</span>
            <span class="font-display text-xl font-extrabold text-bhookzy-crimson">${inr(d.discounted_price)}</span>
          </div>
          <div>
            <span class="block text-[10px] font-bold text-bhookzy-crimson">Ends In</span>
            <span data-ff-timer="${esc(d.expires_at)}" class="font-display text-sm font-extrabold text-bhookzy-charcoal">${fmtTimer(d.expires_at)}</span>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs font-bold">
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">📦 Available Qty: ${d.available_qty} left</span>
          <span class="text-emerald-700">You Save ${inr(d.savings)}!</span>
        </div>
        ${live.length > 1 ? `<div class="flex items-center justify-between text-[11px] font-bold text-gray-500">
          <button type="button" onclick="BK.stepFlashPopup(-1)" class="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200">← Prev Deal</button>
          <span>Deal ${popupIdx + 1} of ${live.length}</span>
          <button type="button" onclick="BK.stepFlashPopup(1)" class="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200">Next Deal →</button>
        </div>` : ''}
        <div class="flex gap-2">
          <button type="button" onclick="BK.dismissFlashPopup(${d.id})" class="px-4 py-3 rounded-2xl bg-gray-100 text-gray-700 font-extrabold text-xs">Later</button>
          <button type="button" onclick="BK.grabFromPopup(${d.id})" class="flex-1 py-3 rounded-2xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-xs sm:text-sm shadow-lg hover:brightness-105 active:scale-95 transition-all">🔥 GRAB THIS DEAL (${inr(d.discounted_price)}) ➔</button>
        </div>
      </div>`;
  }

  function openFlashPopup(force = false) {
    const live = deals.filter((d) => d.available_qty > 0 && new Date(d.expires_at).getTime() > Date.now());
    if (!live.length) return;
    if (!force) {
      const dis = dismissedSet();
      const idx = live.findIndex((d) => !dis.has(Number(d.id)));
      if (idx === -1) return;
      popupIdx = idx;
    }
    renderPopup();
    openModal('flashDealPopupModal');
    startCountdownLoop();
  }
  BK.openFlashPopup = openFlashPopup;
  BK.dismissFlashPopup = (id) => { markDismissed(id); closeModal('flashDealPopupModal'); };
  BK.stepFlashPopup = (delta) => {
    const live = deals.filter((d) => d.available_qty > 0 && new Date(d.expires_at).getTime() > Date.now());
    if (!live.length) return;
    popupIdx = (popupIdx + delta + live.length) % live.length;
    renderPopup();
  };
  BK.grabFromPopup = (id) => { closeModal('flashDealPopupModal'); BK.openFlashCheckout(id); };

  async function refreshFlashFeast(silent = true) {
    try {
      const r = await BK.api('/hot-deals');
      deals = Array.isArray(r.hot_deals) ? r.hot_deals : [];
      notifications = Array.isArray(r.notifications) ? r.notifications : [];
      if (BK.menu) BK.menu.hot_deals = deals;
      renderFlashSection();
      const autoPopup = BK.menu?.settings?.flash_feast ? BK.menu.settings.flash_feast.auto_popup !== false : true;
      if (!silent && deals.length && autoPopup) openFlashPopup(false);
    } catch (_) {
      syncFromMenu();
      renderFlashSection();
    }
  }
  BK.refreshFlashFeast = refreshFlashFeast;
  BK.getFlashNotifications = () => notifications;

  /* ================= Hot Deal Instant Checkout ================= */
  async function updateFlashQuote() {
    if (!activeCheckoutDeal) return;
    try {
      const zoneId = Number($('ffChkZone').value) || S.zoneId || null;
      const phoneRaw = BK.onlyDigits($('ffChkPhone')?.value || BK.form.phone || '').slice(-10);
      const r = await BK.api(`/hot-deals/${activeCheckoutDeal.id}/quote`, {
        method: 'POST',
        body: { qty: checkoutQty, zone_id: zoneId, phone: /^[6-9]\d{9}$/.test(phoneRaw) ? phoneRaw : undefined },
      });
      const q = r.quote;
      $('ffChkBill').innerHTML = `
        <div class="flex justify-between text-gray-500"><span>Original Value</span><span class="line-through">${inr(q.mrp_total)}</span></div>
        <div class="flex justify-between text-emerald-700 font-bold"><span>Flash Feast Savings (${q.deal.discount_percent}% OFF)</span><span>−${inr(q.item_discount)}</span></div>
        <div class="flex justify-between text-gray-600"><span>Delivery Fee</span><span class="font-bold">${q.delivery_fee === 0 ? 'FREE' : inr(q.delivery_fee)}</span></div>
        <div class="flex justify-between pt-1.5 border-t border-bhookzy-border font-extrabold text-sm text-bhookzy-charcoal"><span>Total to Pay</span><span class="text-bhookzy-crimson">${inr(q.total)}</span></div>
        ${q.blockers && q.blockers.length ? `<div class="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold text-[11px]">⚠️ ${esc(q.blockers[0].message)}</div>` : ''}
      `;
      $('ffChkPlaceBtn').dataset.expectedTotal = String(q.total);
      $('ffChkPlaceBtn').disabled = !q.can_order;
    } catch (e) {
      $('ffChkBill').innerHTML = `<div class="p-2 rounded-lg bg-rose-50 text-rose-700 font-bold text-[11px]">${esc(e.message)}</div>`;
      $('ffChkPlaceBtn').disabled = true;
    }
  }

  function renderFlashPayButtons() {
    const pay = BK.menu?.settings?.payment || { cod_enabled: true, upi_whatsapp_enabled: true, razorpay_enabled: false };
    const opts = [];
    if (pay.cod_enabled) opts.push(['cod', '💵 Cash on Delivery']);
    if (pay.upi_whatsapp_enabled) opts.push(['upi_whatsapp', '📲 UPI / QR']);
    if (pay.razorpay_enabled && pay.razorpay_key_id) opts.push(['razorpay', '💳 Razorpay Online']);
    if (!opts.some(([k]) => k === checkoutPayment)) checkoutPayment = opts[0]?.[0] || 'cod';
    $('ffChkPayList').innerHTML = opts.map(([k, lbl]) => `
      <button type="button" onclick="BK.setFlashPay('${k}')" class="px-2.5 py-2 rounded-xl border text-[11px] font-extrabold text-left ${
        checkoutPayment === k ? 'border-bhookzy-veg bg-emerald-50 text-emerald-950' : 'border-bhookzy-border bg-white text-gray-700'
      }">${lbl}</button>`).join('');
  }
  BK.setFlashPay = (m) => { checkoutPayment = m; renderFlashPayButtons(); };

  function openFlashCheckout(dealId) {
    const d = deals.find((x) => Number(x.id) === Number(dealId));
    if (!d) return showToast('Sorry, this Hot Deal is no longer active');
    if (!BK.user) {
      BK.pendingCheckoutAction = () => openFlashCheckout(dealId);
      showToast('Please sign in or register to grab this Hot Deal!', 3600);
      if (window.openAuthModal) openAuthModal('login');
      return;
    }
    activeCheckoutDeal = d;
    checkoutQty = 1;
    checkoutKey = `ff_${d.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    $('ffChkTitle').textContent = `🔥 Grab ${d.food_name}`;
    $('ffChkSub').textContent = `${d.restaurant_name} · ${d.discount_percent}% OFF (${inr(d.discounted_price)} each) · ${d.available_qty} left`;
    $('ffChkQty').textContent = '1';
    $('ffChkName').value = BK.form.name || (BK.user ? BK.user.full_name : '') || '';
    $('ffChkPhone').value = BK.form.phone || (BK.user ? BK.user.phone : '') || '';
    $('ffChkHouse').value = BK.form.house || '';
    $('ffChkLandmark').value = BK.form.landmark || '';

    const zones = BK.menu?.zones || [];
    $('ffChkZone').innerHTML = zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join('');
    if (S.zoneId && zones.some((z) => z.id === S.zoneId)) $('ffChkZone').value = String(S.zoneId);
    onFlashZoneChange();
    renderFlashPayButtons();
    updateFlashQuote();
    openModal('flashCheckoutModal');
  }
  BK.openFlashCheckout = openFlashCheckout;

  function stepFlashQty(delta) {
    if (!activeCheckoutDeal) return;
    checkoutQty = Math.max(1, Math.min(activeCheckoutDeal.available_qty, checkoutQty + delta));
    $('ffChkQty').textContent = String(checkoutQty);
    updateFlashQuote();
  }
  BK.stepFlashQty = stepFlashQty;

  function onFlashZoneChange() {
    const z = (BK.menu?.zones || []).find((x) => x.id === Number($('ffChkZone').value));
    $('ffChkCustomAreaWrap').classList.toggle('hidden', !(z && z.is_custom_area));
    updateFlashQuote();
  }
  BK.onFlashZoneChange = onFlashZoneChange;

  async function submitFlashCheckout(e) {
    e.preventDefault();
    if (!activeCheckoutDeal) return;
    if (!BK.user) {
      closeModal('flashCheckoutModal');
      BK.pendingCheckoutAction = () => openFlashCheckout(activeCheckoutDeal.id);
      showToast('Please sign in or register to grab this Hot Deal!', 3600);
      if (window.openAuthModal) openAuthModal('login');
      return;
    }
    const msg = $('ffChkMsg');
    msg.classList.add('hidden');
    const name = $('ffChkName').value.trim();
    const phone = BK.onlyDigits($('ffChkPhone').value).slice(-10);
    const house = $('ffChkHouse').value.trim();
    const zoneId = Number($('ffChkZone').value) || null;
    const z = (BK.menu?.zones || []).find((x) => x.id === zoneId);
    const customArea = $('ffChkCustomArea').value.trim();
    const landmark = $('ffChkLandmark').value.trim();

    if (name.length < 2) { msg.textContent = 'Enter your full name.'; return msg.classList.remove('hidden'); }
    if (!/^[6-9]\d{9}$/.test(phone)) { msg.textContent = 'Enter a valid 10-digit Indian mobile number.'; return msg.classList.remove('hidden'); }
    if (house.length < 2) { msg.textContent = 'Enter house / flat / hostel address.'; return msg.classList.remove('hidden'); }
    if (z && z.is_custom_area && customArea.length < 2) { msg.textContent = 'Enter your locality / area.'; return msg.classList.remove('hidden'); }

    const btn = $('ffChkPlaceBtn');
    btn.disabled = true;
    btn.textContent = 'Securing Hot Deal…';
    try {
      const r = await BK.api(`/hot-deals/${activeCheckoutDeal.id}/order`, {
        method: 'POST',
        body: {
          qty: checkoutQty,
          zone_id: zoneId,
          payment_method: checkoutPayment,
          customer: { name, phone },
          address: { tag: BK.form.tag || 'Home', house, area: z && z.is_custom_area ? customArea : undefined, landmark: landmark || undefined },
          customer_lat: BK.customerCoords ? BK.customerCoords.lat : undefined,
          customer_lng: BK.customerCoords ? BK.customerCoords.lng : undefined,
          idempotency_key: checkoutKey,
          expected_total: btn.dataset.expectedTotal ? Number(btn.dataset.expectedTotal) : undefined,
        },
      });
      if (checkoutPayment === 'razorpay' && BK.openRazorpayForOrder) {
        try {
          const paid = await BK.openRazorpayForOrder(r, phone);
          if (paid) {
            r.order.payment.status = 'paid';
            r.order.status = 'confirmed';
            showToast('Payment verified via Razorpay!');
          }
        } catch (payErr) {
          showToast(payErr.message || 'Razorpay payment failed');
        }
      }
      closeModal('flashCheckoutModal');
      BK.lastOrderToken = r.tracking_token || null;
      if (BK.user && BK.refreshMyOrders) BK.refreshMyOrders(true);
      if (BK.showOrderSuccess) BK.showOrderSuccess(r);
      await refreshFlashFeast(true);
    } catch (err) {
      msg.textContent = err.message || 'Could not place Hot Deal order.';
      msg.classList.remove('hidden');
      refreshFlashFeast(true);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔥 Grab Hot Deal & Place Order ➔';
    }
  }
  BK.submitFlashCheckout = submitFlashCheckout;
  BK.renderFlashFeast = () => { syncFromMenu(); renderFlashSection(); };
})();
