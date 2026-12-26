/* Bhookzy storefront — bag, server-priced bill, checkout steps, order placement. */
'use strict';
BK.cart = { restaurant_id: null, lines: [] };
BK.coupon = null;
BK.quote = null; BK.quoteSig = '';
BK.form = { tag: 'Home', name: '', phone: '', house: '', landmark: '', instructions: '', payment: 'cod', saveAddress: true, selectedAddressId: null };
Object.assign(S, { deskStep: 1, mobStep: 1 });
const MAX_QTY = 25;

/* ================= persistence ================= */
function loadCart() {
  let c = BK.store.get(BK.cartKey(), null);
  if (!c && BK.world === 'veg' && BK.legacyCartKey) c = BK.store.get(BK.legacyCartKey(), null);
  if (c && Array.isArray(c.lines)) BK.cart = { restaurant_id: c.restaurant_id || null, lines: c.lines.filter((l) => l && l.pid && l.vid && l.qty > 0).slice(0, 40) };
  else BK.cart = { restaurant_id: null, lines: [] };
  BK.coupon = BK.store.get(BK.couponKey(), null);
}
const saveCart = () => { BK.store.set(BK.cartKey(), BK.cart); BK.store.set(BK.couponKey(), BK.coupon); };
BK.loadCart = loadCart;
BK.saveCart = saveCart;
const saveProfile = () => { /* profile & addresses are persisted on the server */ };
function applyUserDefaultsToForm() {
  if (!BK.user) return;
  if (!BK.form.name) BK.form.name = BK.user.full_name || '';
  if (!BK.form.phone) BK.form.phone = BK.user.phone || '';
}
function applySavedAddress(a) {
  if (!a) return;
  Object.assign(BK.form, {
    selectedAddressId: a.id,
    tag: a.label || 'Home',
    name: a.recipient_name || (BK.user ? BK.user.full_name : ''),
    phone: a.phone || (BK.user ? BK.user.phone : ''),
    house: a.house || '',
    landmark: a.landmark || '',
    instructions: a.instructions || '',
  });
  if (a.zone_id && BK.menu && BK.menu.zones.some((z) => z.id === a.zone_id)) {
    S.zoneId = a.zone_id;
    S.customArea = a.custom_area || '';
    BK.store.set(BK.KEYS.zone, { id: S.zoneId, customArea: S.customArea });
    if (window.renderZones) renderZones();
  }
  fillFormInputs();
  if (BK.menu) { renderSteps(); scheduleQuote(); }
  renderSavedAddressPickers();
}
function renderSavedAddressPickers() {
  const list = BK.user ? (BK.addresses || []) : [];
  ['desk', 'mob'].forEach((pre) => {
    const saveWrap = $(`${pre}SaveAddrWrap`);
    const guestHint = $(`${pre}GuestAuthHint`);
    if (saveWrap) saveWrap.classList.toggle('hidden', !BK.user);
    if (guestHint) guestHint.classList.toggle('hidden', !!BK.user);
    const wrap = $(`${pre}SavedAddrWrap`);
    const box = $(`${pre}SavedAddrList`);
    if (!wrap || !box) return;
    wrap.classList.toggle('hidden', !list.length);
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = list.map((a) => {
      const on = BK.form.selectedAddressId === a.id;
      const areaTxt = a.zone_is_custom ? (a.custom_area || '') : (a.zone_short_name || a.zone_name || '');
      return `<button type="button" data-act="pickaddr" data-id="${a.id}" class="shrink-0 max-w-[190px] text-left px-2.5 py-1.5 rounded-xl border transition-all ${on ? 'border-bhookzy-veg bg-emerald-50 text-emerald-950' : 'border-bhookzy-border bg-[#FAF8F5] text-gray-700 hover:border-bhookzy-orange'}">
        <span class="block text-[10.5px] font-extrabold truncate">${esc(a.label)}${a.is_default ? ' • Default' : ''}</span>
        <span class="block text-[10px] font-semibold text-gray-500 truncate">${esc(a.house)}${areaTxt ? ', ' + esc(areaTxt) : ''}</span>
      </button>`;
    }).join('');
  });
}
function syncSaveAddrCheck(checked) {
  BK.form.saveAddress = !!checked;
  ['deskSaveAddrCheck', 'mobSaveAddrCheck'].forEach((id) => { if ($(id)) $(id).checked = BK.form.saveAddress; });
}
BK.actions.pickaddr = (el) => {
  const a = (BK.addresses || []).find((x) => x.id === Number(el.dataset.id));
  if (a) { applySavedAddress(a); showToast(`Selected ${a.label} address`); }
};
BK.loadCart = loadCart;
BK.applyUserDefaultsToForm = applyUserDefaultsToForm;
BK.applySavedAddress = applySavedAddress;
BK.renderSavedAddressPickers = renderSavedAddressPickers;
BK.syncSaveAddrCheck = syncSaveAddrCheck;

/** Drop lines whose dish / portion / add-on no longer exists after a menu change. Returns true if anything changed. */
function pruneCart() {
  let changed = false;
  BK.cart.lines = BK.cart.lines.filter((l) => {
    const p = BK.idx.p.get(l.pid); const ok = p && p.variants.some((v) => v.id === l.vid) && (!BK.cart.restaurant_id || p.restaurant_id === BK.cart.restaurant_id);
    if (!ok) { changed = true; return false; }
    const keep = (l.addons || []).filter((id) => p.addons.some((a) => a.id === id));
    if (keep.length !== (l.addons || []).length) { l.addons = keep; l.key = lineKey(l.pid, l.vid, l.spice, keep); changed = true; }
    if (l.spice && !p.spice_options.includes(l.spice)) { l.spice = defaultSpice(p); l.key = lineKey(l.pid, l.vid, l.spice, l.addons); changed = true; }
    return true;
  });
  if (!BK.cart.lines.length) BK.cart.restaurant_id = null;
  return changed;
}
BK.afterMenuRefresh = () => { if (pruneCart()) { saveCart(); showToast('Some items in your bag changed on the menu'); } renderCart(); scheduleQuote(); };

/* ================= cart operations ================= */
const lineKey = (pid, vid, spice, addons) => `${pid}_${vid}_${spice || '-'}_${[...(addons || [])].sort((a, b) => a - b).join('.') || 'none'}`;
const lineUnit = (l) => { const e = BK.idx.v.get(l.vid); if (!e) return { price: 0, mrp: 0 }; const add = (l.addons || []).reduce((n, id) => { const a = e.p.addons.find((x) => x.id === id); return n + (a ? a.price : 0); }, 0); return { price: e.v.price + add, mrp: e.v.mrp + add }; };
const cartCount = () => BK.cart.lines.reduce((n, l) => n + l.qty, 0);
const localSubtotal = () => BK.cart.lines.reduce((n, l) => n + lineUnit(l).price * l.qty, 0);

async function addLine(pid, vid, spice, addons = [], qty = 1) {
  const p = BK.idx.p.get(Number(pid)); if (!p) return false;
  if (!p.available) { showToast('Sorry, this dish is sold out right now'); return false; }
  if (BK.cart.lines.length && BK.cart.restaurant_id && BK.cart.restaurant_id !== p.restaurant_id) {
    const cur = BK.idx.r.get(BK.cart.restaurant_id);
    const ok = await BK.confirm({ title: 'Start a new bag?', text: `Your bag has dishes from ${cur ? cur.name : 'another kitchen'}. Each order is prepared by one kitchen — clear it and start a bag with ${p.rest ? p.rest.name : 'this kitchen'}?`, ok: 'Yes, start new bag', cancel: 'Keep my bag' });
    if (!ok) return false;
    BK.cart.lines = [];
  }
  BK.cart.restaurant_id = p.restaurant_id;
  const key = lineKey(p.id, vid, spice, addons);
  const ex = BK.cart.lines.find((l) => l.key === key);
  if (ex) { if (ex.qty >= MAX_QTY) { showToast(`Maximum ${MAX_QTY} per dish`); return false; } ex.qty += qty; }
  else BK.cart.lines.push({ key, pid: p.id, vid, qty, spice: spice || '', addons: [...addons] });
  afterCartChange([p.id]); showToast(`Added ${p.name}`); return true;
}
function afterCartChange(pids = []) {
  if (!BK.cart.lines.length) { BK.cart.restaurant_id = null; BK.quote = null; BK.quoteSig = ''; S.deskStep = 1; S.mobStep = 1; }
  saveCart(); renderCart(); scheduleQuote();
  if (pids.length) pids.forEach((id) => BK.refreshCard(id)); else BK.refreshAllCards();
}
function quickAddById(id) { const p = BK.idx.p.get(Number(id)); if (p) addLine(p.id, cardVariantId(p), defaultSpice(p), []); }
const cardVariantId = (p) => { const v = p.variants.find((x) => x.id === S.cardVariant[p.id]) || defaultVariant(p); return v.id; };
function decrementItemById(pid) {
  const idx = [...BK.cart.lines].reverse().findIndex((l) => l.pid === Number(pid)); if (idx < 0) return;
  const l = BK.cart.lines[BK.cart.lines.length - 1 - idx]; l.qty -= 1;
  if (l.qty <= 0) BK.cart.lines.splice(BK.cart.lines.indexOf(l), 1);
  afterCartChange([Number(pid)]);
}
function changeCartKeyQty(key, delta) {
  const l = BK.cart.lines.find((x) => x.key === key); if (!l) return;
  if (delta > 0 && l.qty >= MAX_QTY) return showToast(`Maximum ${MAX_QTY} per dish`);
  l.qty += delta; if (l.qty <= 0) BK.cart.lines.splice(BK.cart.lines.indexOf(l), 1);
  afterCartChange([l.pid]);
}
async function clearFullCart() {
  if (BK.cart.lines.length > 1 && !(await BK.confirm({ title: 'Clear your bag?', text: 'All dishes in your bag will be removed.', ok: 'Clear bag' }))) return;
  BK.cart = { restaurant_id: null, lines: [] }; BK.coupon = null; afterCartChange(); showToast('Bag cleared');
}
BK.actions.quickadd = (el) => quickAddById(el.dataset.id);
BK.actions.dec = (el) => decrementItemById(el.dataset.id);
BK.actions.bagqty = (el) => changeCartKeyQty(el.dataset.key, Number(el.dataset.d));
BK.actions.custom = (el) => openCustomModal(el.dataset.id);

/* ================= customise modal ================= */
const CM = { p: null, vid: null, spice: '', addons: new Set() };
function openCustomModal(pid) {
  const p = BK.idx.p.get(Number(pid)); if (!p || !p.available) return;
  CM.p = p; CM.vid = cardVariantId(p); CM.spice = defaultSpice(p); CM.addons = new Set();
  $('customModalImg').src = BK.img(p.image_url, 600); $('customModalImg').alt = p.name; delete $('customModalImg').dataset.fb;
  $('customModalTitle').textContent = p.name; $('customModalDesc').textContent = p.description || '';
  $('customModalPortionBox').classList.toggle('hidden', p.variants.length < 2);
  $('customVariantList').innerHTML = p.variants.map((v) => `<button type="button" role="radio" data-act="cmvar" data-vid="${v.id}" class="cm-var py-2 rounded-xl border text-xs font-extrabold">${esc(v.label)}<span class="block text-[10px] font-bold opacity-80">${inr(v.price)}</span></button>`).join('');
  $('customSpiceBox').classList.toggle('hidden', !p.spice_options.length);
  $('customSpiceList').innerHTML = p.spice_options.map((s) => `<button type="button" role="radio" data-act="cmspice" data-v="${esc(s)}" class="cm-spice py-2 rounded-xl border text-xs font-bold">${esc(s)}${/extra/i.test(s) ? ' 🔥' : ''}</button>`).join('');
  $('customAddonBox').classList.toggle('hidden', !p.addons.length);
  $('customAddonList').innerHTML = p.addons.map((a) => `<label class="flex items-center justify-between p-2 rounded-xl border border-bhookzy-border bg-[#FAF8F5] cursor-pointer"><span class="font-bold text-gray-700">${esc(a.name)}</span><span class="flex items-center gap-2"><span class="font-extrabold text-bhookzy-charcoal">+${inr(a.price)}</span><input type="checkbox" data-act="cmaddon" data-id="${a.id}" class="w-4 h-4 accent-bhookzy-orange"></span></label>`).join('');
  paintCustom(); openModal('customModal');
}
function paintCustom() {
  const p = CM.p; if (!p) return; const v = p.variants.find((x) => x.id === CM.vid);
  document.querySelectorAll('.cm-var').forEach((b) => { const on = Number(b.dataset.vid) === CM.vid; b.setAttribute('aria-checked', String(on)); b.className = `cm-var py-2 rounded-xl border text-xs font-extrabold ${on ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white text-gray-700 border-bhookzy-border'}`; });
  document.querySelectorAll('.cm-spice').forEach((b) => { const on = b.dataset.v === CM.spice; b.setAttribute('aria-checked', String(on)); b.className = `cm-spice py-2 rounded-xl border text-xs font-bold ${on ? 'bg-orange-50 text-bhookzy-orange border-bhookzy-orange' : 'bg-white text-gray-700 border-bhookzy-border'}`; });
  const add = [...CM.addons].reduce((n, id) => n + ((p.addons.find((a) => a.id === id) || {}).price || 0), 0);
  $('customModalBasePrice').textContent = inr(v.price + add);
  const o = $('customModalOrigPrice'); o.classList.toggle('hidden', v.mrp <= v.price); o.textContent = inr(v.mrp + add);
  $('customModalFinalBtnPrice').textContent = inr(v.price + add);
}
BK.actions.cmvar = (el) => { CM.vid = Number(el.dataset.vid); paintCustom(); };
BK.actions.cmspice = (el) => { CM.spice = el.dataset.v; paintCustom(); };
document.addEventListener('change', (e) => { const t = e.target; if (t.dataset && t.dataset.act === 'cmaddon') { const id = Number(t.dataset.id); t.checked ? CM.addons.add(id) : CM.addons.delete(id); paintCustom(); } });
async function confirmAddCustomizedItem() { const p = CM.p; if (!p) return; const ok = await addLine(p.id, CM.vid, CM.spice, [...CM.addons]); if (ok) closeCustomModal(); }
function closeCustomModal() { closeModal('customModal'); CM.p = null; }

/* ================= server quote ================= */
let qSeq = 0; let pruneGuard = 0;
const quotePhone = () => (/^[6-9]\d{9}$/.test(BK.form.phone || '') ? BK.form.phone : undefined);
const cartSig = () => JSON.stringify([BK.cart.restaurant_id, BK.cart.lines.map((l) => [l.pid, l.vid, l.qty, l.spice, l.addons]), BK.coupon, S.zoneId, BK.form.payment, quotePhone() || '']);
const validQuote = () => (BK.quote && BK.quoteSig === cartSig() ? BK.quote : null);
const scheduleQuote = BK.debounce(requestQuote, 220);
BK.onZoneChange = () => { renderCart(); scheduleQuote(); };
async function requestQuote() {
  if (!BK.cart.lines.length) { BK.quote = null; renderCart(); return; }
  const sig = cartSig(); const seq = ++qSeq;
  try {
    const r = await BK.api('/quote', { method: 'POST', body: { restaurant_id: BK.cart.restaurant_id, zone_id: S.zoneId, payment_method: BK.form.payment, coupon_code: BK.coupon || undefined, phone: quotePhone(), items: BK.cart.lines.map(toItem) } });
    if (seq !== qSeq) return;
    BK.quote = r.quote; BK.quoteSig = sig; BK.quoteError = null; pruneGuard = 0;
    if (BK.coupon) {
      if (r.quote.coupon_error) { const keep = /minimum|min\.? order/i.test(r.quote.coupon_error); couponMsg(r.quote.coupon_error, false); if (!keep) { BK.coupon = null; saveCart(); } }
      else if (r.quote.coupon) couponMsg(`${r.quote.coupon.code} applied — you save ${inr(r.quote.coupon_discount)}`, true);
    }
  } catch (e) {
    if (seq !== qSeq) return;
    BK.quoteError = e.message;
    if (e.status === 400 && pruneGuard++ < 2) { await BK.refreshMenu(true); return; }
  }
  renderCart();
}
const toItem = (l) => ({ product_id: l.pid, variant_id: l.vid, qty: l.qty, spice: l.spice || undefined, addon_ids: l.addons });

/* ================= coupons ================= */
function couponMsg(text, ok) {
  ['desk', 'mob'].forEach((p) => { const el = $(`${p}CouponMsg`); if (!el) return; el.textContent = text || ''; el.classList.toggle('hidden', !text); el.classList.toggle('text-bhookzy-veg', !!ok); el.classList.toggle('text-bhookzy-crimson', !ok); });
}
function applyPromoCode(code) {
  code = String(code || '').trim().toUpperCase(); if (!code) return showToast('Enter a coupon code');
  BK.coupon = code; saveCart();
  if (!BK.cart.lines.length) { couponMsg(`${code} saved — it will apply once you add dishes`, true); return showToast(`${code} saved for your order`); }
  couponMsg('Checking coupon…', true); renderCart(); scheduleQuote(); showToast('Checking ' + code + '…');
}
function applyCouponFromInput(id) { const el = $(id); applyPromoCode(el.value); el.value = ''; }

/* ================= rendering the bag ================= */
function lineName(l) { const e = BK.idx.v.get(l.vid); if (!e) return 'Dish'; return e.p.variants.length > 1 ? `${e.p.name} (${e.v.label})` : e.p.name; }
function bagItemsHtml() {
  return BK.cart.lines.map((l) => {
    const u = lineUnit(l); const e = BK.idx.v.get(l.vid); const addNames = (l.addons || []).map((id) => { const a = e && e.p.addons.find((x) => x.id === id); return a ? a.name : ''; }).filter(Boolean);
    return `<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border">
      <div class="min-w-0"><div class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 border border-bhookzy-veg rounded-[2px] flex items-center justify-center shrink-0"><span class="w-1 h-1 rounded-full bg-bhookzy-veg"></span></span><h4 class="text-xs font-extrabold text-bhookzy-charcoal truncate">${esc(lineName(l))}</h4></div>
      <p class="text-[10px] text-gray-500 font-semibold truncate">${esc(l.spice || 'Standard')}${addNames.length ? ` • +${esc(addNames.join(', '))}` : ''}</p>
      <div class="flex items-baseline gap-1"><span class="text-[11px] font-extrabold text-bhookzy-crimson">${inr(u.price * l.qty)}</span>${u.mrp > u.price ? `<span class="text-[9.5px] text-gray-400 line-through">${inr(u.mrp * l.qty)}</span>` : ''}</div></div>
      <div class="inline-flex items-center gap-2 px-2 py-0.5 rounded-lg bg-white border border-bhookzy-border font-extrabold text-xs shrink-0"><button type="button" data-act="bagqty" data-key="${esc(l.key)}" data-d="-1" aria-label="Remove one ${esc(lineName(l))}" class="text-bhookzy-crimson px-1">−</button><span aria-live="polite">${l.qty}</span><button type="button" data-act="bagqty" data-key="${esc(l.key)}" data-d="1" aria-label="Add one ${esc(lineName(l))}" class="text-bhookzy-veg px-1">+</button></div></div>`;
  }).join('');
}
function billHtml(q) {
  if (!q) {
    const sub = localSubtotal();
    return `<div class="flex justify-between text-gray-600"><span>Item Total</span><span class="font-bold text-bhookzy-charcoal">${inr(sub)}</span></div><div class="flex justify-between text-gray-500"><span>Delivery &amp; offers</span><span class="skeleton inline-block h-3 w-16"></span></div>${BK.quoteError ? `<p class="text-[10.5px] font-bold text-bhookzy-crimson">${esc(BK.quoteError)}</p>` : '<p class="text-[10.5px] font-semibold text-gray-400">Calculating your final bill…</p>'}`;
  }
  const saved = q.item_discount + q.coupon_discount + (q.delivery_fee === 0 && q.delivery_charge ? q.delivery_charge : 0);
  const blockers = (q.blockers || []).map((b) => `<div class="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[10.5px] font-bold text-rose-800">⚠️ ${esc(b.message)}</div>`).join('');
  return `<div class="flex justify-between text-gray-600"><span>Item Total (MRP)</span><span class="font-bold text-bhookzy-charcoal">${inr(q.mrp_total)}</span></div>
    ${q.item_discount > 0 ? `<div class="flex justify-between text-bhookzy-veg font-bold"><span>Menu Item Discount</span><span>−${inr(q.item_discount)}</span></div>` : ''}
    ${q.coupon_discount > 0 && q.coupon ? `<div class="flex justify-between text-bhookzy-veg font-bold"><span>Coupon (${esc(q.coupon.code)})</span><span>−${inr(q.coupon_discount)}</span></div>` : ''}
    <div class="flex justify-between text-gray-600"><span>Delivery Fee</span>${q.delivery_fee === 0 ? `<span class="font-extrabold text-bhookzy-veg">${q.delivery_charge ? `<s class="text-gray-400 font-normal mr-1">${inr(q.delivery_charge)}</s>` : ''}FREE</span>` : `<span class="font-bold text-bhookzy-crimson">+${inr(q.delivery_fee)}</span>`}</div>
    <div class="flex justify-between text-gray-500"><span>GST &amp; Packaging</span><span class="font-bold text-bhookzy-veg">${inr(0)} (Included)</span></div>
    <div class="pt-1.5 border-t border-bhookzy-border flex justify-between items-center text-xs font-extrabold text-bhookzy-charcoal"><span>To Pay</span><span class="text-sm text-bhookzy-crimson">${inr(q.total)}</span></div>
    ${saved > 0 ? `<div class="mt-1 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-center text-[10px] font-extrabold text-bhookzy-veg">🎉 You are saving ${inr(saved)} on this order!</div>` : ''}${blockers}`;
}
function suggestAddons() {
  const rid = BK.cart.restaurant_id; if (!rid) return [];
  const inCart = new Set(BK.cart.lines.map((l) => l.pid));
  const pref = /roti|naan|bread|drink|soda|coffee|shake|fries|beverage|lassi|cola/i;
  return BK.menu.products.filter((p) => p.restaurant_id === rid && p.available && !inCart.has(p.id) && p.minPrice <= 120)
    .sort((a, b) => (pref.test(b.cat ? b.cat.name : '') - pref.test(a.cat ? a.cat.name : '')) || a.minPrice - b.minPrice).slice(0, 3);
}
const upsellBtn = (p, cls) => `<button type="button" data-act="quickadd" data-id="${p.id}" class="${cls}">+ ${esc(p.name.replace(/\s*\(.*\)$/, '').slice(0, 22))} ${inr(p.minPrice)}</button>`;

function renderCart() {
  if (!BK.menu) return;
  const n = cartCount(); const q = validQuote(); const z = curZone();
  const total = q ? q.total : localSubtotal(); const subtotal = q ? q.subtotal : localSubtotal();
  $('navCartCount').textContent = n; $('navCartTotal').textContent = inr(total);
  const thr = q ? q.free_delivery_threshold : (z ? z.free_delivery_threshold : 149); const chg = q ? q.delivery_charge : (z ? z.delivery_charge : 20);
  const p = Math.min(100, thr ? Math.round((subtotal / thr) * 100) : 100); const remaining = Math.max(0, thr - subtotal);
  const msg = n === 0 ? `Add ${inr(thr)} for FREE delivery!` : subtotal >= thr ? `🎉 Unlocked FREE delivery (saved ${inr(chg)})!` : `Add ${inr(remaining)} more for FREE delivery!`;
  const rest = BK.idx.r.get(BK.cart.restaurant_id);
  const worldLbl = BK.world === 'nonveg' ? 'Fresh Non-Veg Kitchens' : '100% Pure Veg';
  const etaTxt = rest && rest.est_delivery_min ? `⚡ ~${rest.est_delivery_min}–${rest.est_delivery_max || rest.est_delivery_min + 5} min delivery • ${worldLbl}` : `${worldLbl} • 3 KM Express`;
  if ($('deskBagSubLabel')) $('deskBagSubLabel').textContent = n > 0 ? etaTxt : `${worldLbl} • 3 KM Express`;
  if ($('mobDrawerSubLabel')) $('mobDrawerSubLabel').textContent = n > 0 ? etaTxt : `${worldLbl} • Free Delivery ${inr(thr)}+ (3 KM)`;
  const note = n > 0 && rest && BK.menu.restaurants.length > 1 ? `🍽️ Your bag is from <strong>${esc(rest.name)}</strong>. Each order is prepared by one kitchen.` : '';
  const ups = n > 0 ? suggestAddons() : [];
  ['desk', 'mob'].forEach((pre) => {
    $(`${pre}DeliveryText`).textContent = msg; $(`${pre}DeliveryPct`).textContent = `${p}%`; $(`${pre}DeliveryBar`).style.width = `${p}%`;
    const k = $(`${pre}KitchenNote`); k.innerHTML = note; k.classList.toggle('hidden', !note);
    const box = $(`${pre}SmartUpsellBox`); box.classList.toggle('hidden', !ups.length);
    $(`${pre}UpsellButtons`).innerHTML = ups.map((u) => upsellBtn(u, pre === 'desk' ? 'px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[10px] font-bold text-gray-700' : 'px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-[10.5px] font-bold text-gray-700')).join('');
    const t = box.querySelector('.upsell-title');
    if (t) t.textContent = subtotal < thr ? `Quick add-ons to unlock FREE delivery (${inr(thr)}):` : 'Complete your meal — Drinks, Breads & Sides:';
    $(`${pre}EmptyBag`).classList.toggle('hidden', n > 0);
  });
  const bar = $('mobileBottomBar'); bar.classList.toggle('hidden', n === 0 || !!BK.drawerOpen);
  const fab = $('floatingMenuFab');
  if (fab) {
    const barVis = !(n === 0 || !!BK.drawerOpen);
    fab.classList.toggle('bottom-32', barVis);
    fab.classList.toggle('bottom-16', !barVis);
  }
  if (n) { $('mobFloatCount').textContent = `${n} Item${n > 1 ? 's' : ''}`; $('mobFloatTotal').textContent = inr(total); $('mobFloatHint').textContent = subtotal >= thr ? '🎉 FREE delivery!' : `Add ${inr(remaining)} for FREE delivery`; }
  $('desktopClearCartBtn').classList.toggle('hidden', n === 0);
  const items = bagItemsHtml(); $('deskBagItemsList').innerHTML = items; $('mobBagItemsList').innerHTML = items;
  const bill = billHtml(q); ['deskBillContainer', 'mobBillContainer', 'deskFinalBillContainer', 'mobFinalBillContainer'].forEach((id) => { $(id).innerHTML = bill; });
  $('deskFooterTotalLabel').textContent = `To Pay: ${inr(total)}`;
  const blocked = !!(q && !q.can_order);
  ['deskPlaceOrderBtn', 'mobPlaceOrderBtn'].forEach((id) => { const b = $(id); b.disabled = blocked || !!BK.placing; b.classList.toggle('opacity-60', blocked); b.classList.toggle('cursor-not-allowed', blocked); });
  $('deskQuickAdds').innerHTML = quickStarters().map((x) => upsellBtn(x, 'px-2.5 py-1 rounded-full bg-[#FAF8F5] hover:bg-orange-50 border border-bhookzy-border text-[10px] font-bold text-gray-700')).join('');
  if (BK.refreshRestCarousel) BK.refreshRestCarousel();
  renderSteps();
}
BK.renderCart = renderCart;
function quickStarters() { const seen = new Set(); return BK.menu.products.filter((p) => p.is_bestseller && p.available && p.minPrice <= 260).sort((a, b) => a.minPrice - b.minPrice).filter((p) => (seen.has(p.restaurant_id) ? false : seen.add(p.restaurant_id))).slice(0, 3); }

/* ================= checkout steps ================= */
const STEP_TITLES = ['', 'Step 1: Review Bag', 'Step 2: Delivery Address', 'Step 3: Payment'];
function renderSteps() {
  const n = cartCount();
  [['desk', S.deskStep], ['mob', S.mobStep]].forEach(([pre, step]) => {
    const st = n === 0 ? 0 : step;
    [1, 2, 3].forEach((i) => $(`${pre}Step${i}Pane`).classList.toggle('hidden', st !== i));
    $(`${pre}CheckoutFooter`).classList.toggle('hidden', n === 0);
    $(`${pre}Step1NextBtn`).classList.toggle('hidden', st !== 1); $(`${pre}Step2Btns`).classList.toggle('hidden', st !== 2); $(`${pre}Step3Btns`).classList.toggle('hidden', st !== 3);
  });
  $('deskCheckoutStepper').classList.toggle('hidden', n === 0);
  [1, 2, 3].forEach((i) => { const b = $(`deskStepTab${i}`); const on = S.deskStep >= i; b.className = `flex items-center gap-1 ${S.deskStep === i ? 'text-bhookzy-crimson' : on ? 'text-bhookzy-veg' : 'text-gray-400'}`; const c = b.querySelector('span'); c.className = `w-4 h-4 rounded-full ${S.deskStep === i ? 'bg-bhookzy-crimson text-white' : on ? 'bg-bhookzy-veg text-white' : 'bg-gray-200 text-gray-600'} flex items-center justify-center text-[9px]`; });
  $('mobDrawerTitle').textContent = STEP_TITLES[S.mobStep] || STEP_TITLES[1];
  const addr = addressSummary(); ['desk', 'mob'].forEach((pre) => { $(`${pre}SummaryTag`).textContent = BK.form.tag; $(`${pre}SummaryAddr`).textContent = addr; });
  ['deskStep3AuthGate', 'mobStep3AuthGate'].forEach((id) => { if ($(id)) $(id).classList.toggle('hidden', !!BK.user); });
  if (!BK.placing) {
    if ($('deskPlaceOrderBtn')) $('deskPlaceOrderBtn').textContent = BK.user ? '✅ Place Order' : '🔒 Sign In to Order';
    if ($('mobPlaceOrderBtn')) $('mobPlaceOrderBtn').textContent = BK.user ? '✅ Place Order Now' : '🔒 Sign In to Order';
  }
  paintPayment(); paintAddressTags();
}
function requireLoginForOrder(nextAction) {
  const reqLogin = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.require_login_to_order !== false;
  if (!reqLogin || BK.user) return true;
  BK.pendingCheckoutAction = typeof nextAction === 'function' ? nextAction : null;
  showToast('Please sign in or register first to place your order', 3600);
  if (window.openAuthModal) openAuthModal('login');
  return false;
}
function setSidebarStep(n) {
  if (cartCount() === 0) return;
  if (n >= 2 && !requireLoginForOrder(() => setSidebarStep(n))) return;
  if (n === 3 && validateForm()) { S.deskStep = 2; renderSteps(); return validateAndGoToPayment('desk'); }
  S.deskStep = n; renderSteps(); $('deskBagScrollArea').scrollTop = 0;
}
function openMobileCartDrawer(step = 1) {
  if (step >= 2 && !requireLoginForOrder(() => openMobileCartDrawer(step))) return;
  if (step >= 3 && validateForm()) step = 2;
  S.mobStep = step; BK.drawerOpen = true;
  $('mobDrawerBackdrop').classList.remove('hidden'); $('mobDrawerPanel').classList.remove('translate-x-full'); document.body.classList.add('overflow-hidden');
  $('mobileBottomBar').classList.add('hidden'); renderSteps();
  const x = $('mobDrawerPanel').querySelector('button'); if (x) setTimeout(() => x.focus({ preventScroll: true }), 50);
}
function closeMobileCartDrawer() {
  BK.drawerOpen = false; $('mobDrawerBackdrop').classList.add('hidden'); $('mobDrawerPanel').classList.add('translate-x-full');
  if (!document.querySelector('[role=dialog]:not(.hidden):not(#mobDrawerPanel)')) document.body.classList.remove('overflow-hidden');
  renderCart();
}
function handleHeaderCartClick() { if (window.matchMedia('(min-width:1024px)').matches) { S.deskStep = 1; renderSteps(); const a = document.querySelector('aside.lg\\:flex'); if (a) a.scrollIntoView({ block: 'nearest' }); showToast(cartCount() ? 'Your bag is on the right' : 'Your bag is empty'); } else openMobileCartDrawer(1); }

/* ================= address / payment form ================= */
function syncCustomerForm(field, value) {
  const f = BK.form;
  if (field === 'area') return selectZone(value);
  if (field === 'areaText') { S.customArea = String(value).slice(0, 80); BK.store.set(BK.KEYS.zone, { id: S.zoneId, customArea: S.customArea }); ['deskCustAreaText', 'mobCustAreaText'].forEach((id) => { if ($(id) !== document.activeElement) $(id).value = S.customArea; }); $('selectedAreaText').textContent = areaLabel(); if ($('inlineAreaLabel')) $('inlineAreaLabel').textContent = areaLabel(); return renderSteps(); }
  if (field === 'phone') value = BK.onlyDigits(value).slice(0, 10);
  if (field === 'house' || field === 'landmark' || field === 'instructions') BK.form.selectedAddressId = null;
  f[field] = value;
  const map = { name: 'CustName', phone: 'CustPhone', house: 'CustHouse', landmark: 'CustLandmark', instructions: 'CustInstr' };
  ['desk', 'mob'].forEach((pre) => { const el = $(pre + map[field]); if (el && el !== document.activeElement && el.value !== value) el.value = value; if (el) el.classList.remove('field-error'); });
  saveProfile(); const a = addressSummary(); ['desk', 'mob'].forEach((pre) => { $(`${pre}SummaryAddr`).textContent = a; });
  renderSavedAddressPickers();
  if (field === 'phone' && BK.coupon && /^[6-9]\d{9}$/.test(value)) scheduleQuote();
}
function fillFormInputs() {
  const f = BK.form; const map = { name: 'CustName', phone: 'CustPhone', house: 'CustHouse', landmark: 'CustLandmark', instructions: 'CustInstr' };
  Object.entries(map).forEach(([k, id]) => ['desk', 'mob'].forEach((pre) => { const el = $(pre + id); if (el) el.value = f[k] || ''; }));
  syncSaveAddrCheck(f.saveAddress !== false);
}
BK.fillFormInputs = fillFormInputs;
function addressSummary() { const f = BK.form; const z = curZone(); const area = z && z.is_custom_area ? S.customArea : (z ? z.name : ''); return [f.name && `${f.name} (${f.phone})`, f.house, area, f.landmark && `Landmark: ${f.landmark}`].filter(Boolean).join(', '); }
function selectAddressTag(tag) { BK.form.tag = tag; saveProfile(); paintAddressTags(); const a = addressSummary(); ['desk', 'mob'].forEach((pre) => { $(`${pre}SummaryTag`).textContent = tag; }); }
function paintAddressTags() {
  document.querySelectorAll('.addr-tag-btn').forEach((b) => {
    const m = /selectAddressTag\('([^']+)'\)/.exec(b.getAttribute('onclick') || ''); const on = m && m[1] === BK.form.tag;
    b.classList.toggle('border-bhookzy-veg', !!on); b.classList.toggle('bg-emerald-50', !!on); b.classList.toggle('text-bhookzy-veg', !!on);
    b.classList.toggle('border-bhookzy-border', !on); b.classList.toggle('bg-[#FAF8F5]', !on); b.classList.toggle('text-gray-700', !on);
    b.setAttribute('aria-pressed', String(!!on));
  });
}
function selectPaymentMode(mode) {
  BK.form.payment = mode === 'ONLINE_WA' ? 'upi_whatsapp' : mode === 'RAZORPAY' ? 'razorpay' : 'cod';
  paintPayment();
  scheduleQuote();
}
function paintPayment() {
  const pay = BK.menu ? BK.menu.settings.payment : { cod_enabled: true, upi_whatsapp_enabled: true, razorpay_enabled: false };
  const rzpOn = Boolean(pay.razorpay_enabled && pay.razorpay_key_id);
  if (BK.form.payment === 'cod' && !pay.cod_enabled) BK.form.payment = pay.upi_whatsapp_enabled ? 'upi_whatsapp' : (rzpOn ? 'razorpay' : 'cod');
  if (BK.form.payment === 'upi_whatsapp' && !pay.upi_whatsapp_enabled) BK.form.payment = pay.cod_enabled ? 'cod' : (rzpOn ? 'razorpay' : 'upi_whatsapp');
  if (BK.form.payment === 'razorpay' && !rzpOn) BK.form.payment = pay.upi_whatsapp_enabled ? 'upi_whatsapp' : 'cod';
  ['desk', 'mob'].forEach((pre) => {
    const cod = $(`${pre}PayCardCOD`); const on = $(`${pre}PayCardOnline`); const rzp = $(`${pre}PayCardRazorpay`);
    cod.classList.toggle('hidden', !pay.cod_enabled); on.classList.toggle('hidden', !pay.upi_whatsapp_enabled);
    if (rzp) rzp.classList.toggle('hidden', !rzpOn);
    const sel = 'border-2 border-bhookzy-veg bg-emerald-50/60'; const unsel = 'border border-bhookzy-border bg-white';
    [
      [cod, BK.form.payment === 'cod'],
      [on, BK.form.payment === 'upi_whatsapp'],
      [rzp, BK.form.payment === 'razorpay'],
    ].forEach(([el, active]) => {
      if (!el) return;
      el.className = el.className.replace(/border-2 border-bhookzy-veg bg-emerald-50\/\d+|border border-bhookzy-border bg-white( hover:border-(blue|indigo)-400)?/g, '').replace(/\s+/g, ' ').trim();
      el.classList.add(...(active ? sel : unsel).split(' '));
      el.setAttribute('aria-pressed', String(active));
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
    });
  });
}
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target && /PayCard/.test(e.target.id || '')) { e.preventDefault(); e.target.click(); } });

function validateForm() {
  const f = BK.form; const z = curZone(); const errs = [];
  const bad = (ids, msg) => { errs.push(msg); ids.forEach((id) => $(id) && $(id).classList.add('field-error')); };
  if (!f.name || f.name.trim().length < 2) bad(['deskCustName', 'mobCustName'], 'Please enter the receiver\'s name');
  if (!/^[6-9]\d{9}$/.test(f.phone || '')) bad(['deskCustPhone', 'mobCustPhone'], 'Please enter a valid 10-digit mobile number');
  if (!f.house || f.house.trim().length < 2) bad(['deskCustHouse', 'mobCustHouse'], 'Please enter your house / flat / room number');
  if (z && z.is_custom_area && (S.customArea || '').trim().length < 3) bad(['deskCustAreaText', 'mobCustAreaText'], 'Please type your area / gali');
  return errs[0] || '';
}
function validateAndGoToPayment(src) {
  const err = validateForm(); if (err) { showToast(err); const el = document.querySelector(`#${src}Step2Pane .field-error`); if (el) el.focus(); return; }
  if (src === 'desk') { S.deskStep = 3; renderSteps(); } else openMobileCartDrawer(3);
}

/* ================= placing the order ================= */
let orderKey = null; let orderKeySig = '';
function currentOrderKey() { const sig = cartSig() + JSON.stringify([BK.form.name, BK.form.phone, BK.form.house]); if (!orderKey || orderKeySig !== sig) { orderKey = 'bkz-' + BK.uuid(); orderKeySig = sig; } return orderKey; }
function setPlacing(on) { BK.placing = on; ['deskPlaceOrderBtn', 'mobPlaceOrderBtn'].forEach((id) => { const b = $(id); b.disabled = on; b.textContent = on ? 'Placing order…' : (id.startsWith('mob') ? '✅ Place Order Now' : '✅ Place Order'); b.classList.toggle('opacity-60', on); }); }
function loadRazorpaySdk() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Razorpay Checkout. Try UPI instead.'));
    document.head.appendChild(s);
  });
}
async function openRazorpayForOrder(orderRes, phone) {
  await loadRazorpaySdk();
  const rzp = await BK.api('/payments/razorpay/order', {
    method: 'POST',
    body: { order_code: orderRes.order.order_id, phone, token: orderRes.tracking_token },
  });
  return new Promise((resolve, reject) => {
    const r = new window.Razorpay({
      key: rzp.key_id,
      amount: rzp.amount,
      currency: rzp.currency,
      name: rzp.business_name || 'Bhookzy',
      description: `Order ${rzp.order_code}`,
      order_id: rzp.razorpay_order_id,
      prefill: { name: BK.form.name.trim(), contact: phone },
      theme: { color: '#FF4D00' },
      handler: async (resp) => {
        try {
          await BK.api('/payments/razorpay/verify', {
            method: 'POST',
            body: {
              order_code: rzp.order_code,
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
              phone,
              token: orderRes.tracking_token,
            },
          });
          resolve(true);
        } catch (err) {
          reject(err);
        }
      },
      modal: { ondismiss: () => resolve(false) },
    });
    r.on('payment.failed', (resp) => reject(new Error((resp.error && resp.error.description) || 'Payment failed')));
    r.open();
  });
}
async function finalizeCustomerOrder() {
  if (BK.placing) return;
  if (!BK.cart.lines.length) return showToast('Your bag is empty');
  if (!requireLoginForOrder(() => finalizeCustomerOrder())) return;
  const err = validateForm(); if (err) { showToast(err); S.deskStep = 2; if (BK.drawerOpen) S.mobStep = 2; renderSteps(); return; }
  if (navigator.onLine === false) return showToast('You are offline. Please reconnect to place your order.');
  setPlacing(true);
  try {
    const f = BK.form; const z = curZone(); const q = validQuote();
    const r = await BK.api('/orders', { method: 'POST', body: {
      restaurant_id: BK.cart.restaurant_id, zone_id: S.zoneId, payment_method: f.payment, coupon_code: BK.coupon || undefined, items: BK.cart.lines.map(toItem),
      customer: { name: f.name.trim(), phone: f.phone }, address: { tag: f.tag, house: f.house.trim(), area: z && z.is_custom_area ? S.customArea.trim() : undefined, landmark: (f.landmark || '').trim() || undefined, instructions: (f.instructions || '').trim() || undefined },
      save_address: !!f.saveAddress,
      customer_lat: BK.customerCoords ? BK.customerCoords.lat : undefined,
      customer_lng: BK.customerCoords ? BK.customerCoords.lng : undefined,
      idempotency_key: currentOrderKey(), expected_total: q ? q.total : undefined } });
    if (f.payment === 'razorpay') {
      try {
        const paid = await openRazorpayForOrder(r, f.phone);
        if (paid) {
          r.order.payment.status = 'paid';
          r.order.status = 'confirmed';
          showToast('Payment verified via Razorpay!');
        } else {
          showToast('Payment window closed — you can pay or track from Orders.');
        }
      } catch (payErr) {
        showToast(payErr.message || 'Razorpay payment failed');
      }
    }
    onOrderPlaced(r);
  } catch (e) { onOrderError(e); } finally { setPlacing(false); }
}
function onOrderError(e) {
  if (e.code === 'AUTH_REQUIRED' || e.status === 401) {
    BK.user = null;
    BK.renderAccountLabels && BK.renderAccountLabels();
    renderSteps();
    showToast('Please sign in or register to place your food order', 3600);
    if (window.openAuthModal) openAuthModal('login');
    return;
  }
  if (e.code === 'PRICE_CHANGED' && e.details && e.details.quote) {
    BK.quote = e.details.quote; BK.quoteSig = cartSig(); renderCart(); S.deskStep = 3; renderSteps();
    return BK.error('Prices were updated', 'Some prices or charges changed since you added your dishes. Please review the updated bill and place your order again.', 'PRICE_CHANGED');
  }
  if (['STORE_CLOSED', 'OUTSIDE_HOURS', 'ORDERING_DISABLED', 'ITEM_UNAVAILABLE', 'MIN_ORDER', 'COUPON_INVALID'].includes(e.code)) { BK.refreshMenu(true); scheduleQuote(); return BK.error("We can't place this order yet", e.message, e.code); }
  if (e.code === 'ITEM_INVALID' || e.code === 'ADDON_INVALID') { BK.refreshMenu(true); return BK.error('Your bag needs a quick update', 'A dish in your bag changed on the menu. We refreshed it — please review your bag.', e.code); }
  if (e.code === 'NETWORK') return BK.error('Connection problem', 'We could not reach Bhookzy. Your bag is safe — please check your internet and tap Place Order again. We will not charge you twice.', 'NETWORK');
  if (e.status === 429) return BK.error('Please wait a moment', e.message, 'RATE_LIMIT');
  BK.error('Could not place the order', e.message, e.code || 'ERROR');
}
function onOrderPlaced(r) {
  orderKey = null;
  BK.lastOrderToken = r.tracking_token || null;
  BK.cart = { restaurant_id: null, lines: [] }; BK.coupon = null; BK.quote = null; couponMsg('', true); S.deskStep = 1; S.mobStep = 1;
  closeMobileCartDrawer(); afterCartChange(); renderAccountLabels && renderAccountLabels();
  if (BK.user && BK.refreshAddresses) BK.refreshAddresses(true);
  if (BK.user && BK.refreshMyOrders) BK.refreshMyOrders(true);
  showOrderSuccess(r);
  const autoWa = !BK.menu?.settings?.site_controls || BK.menu.settings.site_controls.auto_open_whatsapp_on_order !== false;
  if (autoWa) {
    let opened = null; try { opened = window.open(r.whatsapp_url, '_blank', 'noopener'); } catch (_) { opened = null; }
    if (!opened) { const b = $('waFallbackNote'); if (b) b.classList.remove('hidden'); }
  }
}
async function applyReorder(data) {
  if (BK.cart.lines.length && BK.cart.restaurant_id && BK.cart.restaurant_id !== data.restaurant_id) {
    const cur = BK.idx.r.get(BK.cart.restaurant_id);
    const ok = await BK.confirm({ title: 'Replace your current bag?', text: `Your bag has dishes from ${cur ? cur.name : 'another kitchen'}. Clear it and load your reorder from ${data.restaurant_name}?`, ok: 'Yes, reorder' });
    if (!ok) return false;
  }
  BK.cart = {
    restaurant_id: data.restaurant_id,
    lines: data.items.map((it) => ({
      key: lineKey(it.product_id, it.variant_id, it.spice || '', it.addon_ids || []),
      pid: it.product_id,
      vid: it.variant_id,
      qty: it.qty,
      spice: it.spice || '',
      addons: it.addon_ids || [],
    })),
  };
  BK.coupon = null;
  if (data.zone_id && BK.menu && BK.menu.zones.some((z) => z.id === data.zone_id)) {
    S.zoneId = data.zone_id;
    renderZones();
  }
  S.deskStep = 1; S.mobStep = 1;
  afterCartChange();
  if (data.unavailable_items && data.unavailable_items.length) {
    showToast(`Bag loaded! Unavailable skipped: ${data.unavailable_items.map((u) => u.name).join(', ')}`, 4200);
  } else {
    showToast(`Added ${data.items.length} dish${data.items.length > 1 ? 'es' : ''} from ${data.restaurant_name}`);
  }
  if (!window.matchMedia('(min-width:1024px)').matches) openMobileCartDrawer(1);
  return true;
}
BK.applyReorder = applyReorder;
BK.uploadPaymentProof = async function uploadPaymentProof(orderCode, { file, transactionRef, phone, token } = {}) {
  let screenshot_url = null;
  if (file) {
    if (file.size > 8 * 1024 * 1024) throw new Error('Screenshot is too large (max 8 MB).');
    const fd = new FormData();
    fd.append('image', file);
    const up = await fetch('/api/payments/proof-upload', { method: 'POST', body: fd, credentials: 'same-origin' });
    const upData = await up.json().catch(() => ({}));
    if (!up.ok) throw new Error((upData.error && upData.error.message) || 'Could not upload screenshot.');
    screenshot_url = upData.url;
  }
  const res = await BK.api(`/orders/${encodeURIComponent(orderCode)}/payment-proof`, {
    method: 'POST',
    body: { transaction_ref: transactionRef || undefined, screenshot_url: screenshot_url || undefined, phone: phone || undefined, token: token || undefined },
  });
  return res;
};

function showOrderSuccess(r) {
  const o = r.order; const waText = (() => { try { return new URL(r.whatsapp_url).searchParams.get('text') || ''; } catch (_) { return ''; } })();
  BK.lastWaText = waText;
  BK.lastOrderUpi = r.upi || null;
  const lines = o.items.map((i) => `<li class="flex justify-between gap-2"><span class="text-left">${i.qty}× ${esc(i.name)}${i.variant && i.variant !== 'Regular' ? ` (${esc(i.variant)})` : ''}${i.spice ? ` • ${esc(i.spice)}` : ''}${i.addons.length ? ` • +${esc(i.addons.join(', '))}` : ''}</span><span class="font-bold shrink-0">${inr(i.line_total)}</span></li>`).join('');
  const upi = o.payment.method === 'upi_whatsapp' ? r.upi : null;
  const qrImg = upi ? (upi.custom_qr_url || upi.qr_data_url) : '';
  const upiBox = upi ? `<div class="p-3.5 rounded-2xl bg-blue-50/80 border border-blue-200 text-left space-y-2.5">
    <div class="flex items-center justify-between gap-2">
      <div><span class="text-[10px] font-extrabold uppercase text-blue-700 block">Pay Online via UPI</span><span class="font-display text-sm font-extrabold text-bhookzy-charcoal">${inr(o.bill.total)} • UPI: ${esc(upi.number)}</span></div>
      <button type="button" data-act="copyupi" data-upi="${esc(upi.upi_id)}" class="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[10.5px] font-extrabold text-blue-800">📋 Copy UPI</button>
    </div>
    <div class="flex flex-col sm:flex-row items-center gap-3 bg-white p-2.5 rounded-xl border border-blue-100">
      ${qrImg ? `<img src="${esc(qrImg)}" alt="UPI QR Code" width="128" height="128" class="w-32 h-32 rounded-lg object-contain border border-bhookzy-border shrink-0">` : ''}
      <div class="flex-1 space-y-1.5 text-center sm:text-left min-w-0">
        <p class="text-[11px] font-bold text-gray-700">Scan QR with GPay, PhonePe, Paytm or BHIM</p>
        <p class="text-[11px] text-gray-500 font-semibold break-all">UPI ID: <strong class="text-bhookzy-charcoal select-all">${esc(upi.upi_id)}</strong></p>
        <a href="${esc(upi.upi_link)}" class="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-2xs">📲 Pay ${inr(o.bill.total)} via UPI App</a>
      </div>
    </div>
    ${upi.manual_verification_enabled !== false ? `<form id="upiProofForm" data-order="${esc(o.order_id)}" data-phone="${esc(o.customer.phone)}" data-token="${esc(r.tracking_token || '')}" class="space-y-2 pt-1 border-t border-blue-200/80">
      <p class="text-[11px] font-extrabold text-blue-950">Submit Payment Screenshot / Transaction ID (UTR)</p>
      <input type="text" id="proofUtrInput" maxlength="120" placeholder="UPI Transaction ID / UTR (e.g. 412345678901)" class="w-full px-3 py-1.5 rounded-xl bg-white border border-blue-200 text-xs font-semibold">
      <label class="block text-[11px] font-bold text-gray-700">Payment Screenshot (optional):
        <input type="file" id="proofFileInput" accept="image/jpeg,image/png,image/webp" class="mt-1 block w-full text-[11px]">
      </label>
      <p id="proofStatusMsg" class="hidden text-[11px] font-bold"></p>
      <button type="submit" id="proofSubmitBtn" class="w-full py-2 rounded-xl bg-bhookzy-charcoal text-amber-300 text-xs font-extrabold">✅ Submit Payment Proof</button>
    </form>` : ''}
  </div>` : '';
  $('orderSuccessCard').innerHTML = `
    <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-300 flex items-center justify-center text-3xl">🕐</div>
    <div><h3 id="orderSuccessTitle" tabindex="-1" class="font-display text-lg font-extrabold text-bhookzy-charcoal">${r.duplicate ? 'You already placed this order' : 'Order received!'}</h3>
      <span class="inline-block mt-1 px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-extrabold">⏳ Awaiting Owner Confirmation</span></div>
    <div class="p-3 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border"><span class="block text-[10px] font-extrabold uppercase text-gray-400">Your order reference</span><span class="font-display text-xl font-extrabold text-bhookzy-crimson tracking-wide select-all">${esc(o.order_id)}</span><span class="block text-[11px] text-gray-500">${esc(o.restaurant)} • ${esc(BK.fmtDate(o.created_at))}</span></div>
    <ul class="text-left text-[11.5px] text-gray-700 space-y-1 p-3 rounded-2xl border border-bhookzy-border">${lines}<li class="flex justify-between pt-1.5 mt-1 border-t border-bhookzy-border text-gray-600"><span>Subtotal</span><span>${inr(o.bill.subtotal)}</span></li>${o.bill.coupon_discount ? `<li class="flex justify-between text-bhookzy-veg font-bold"><span>Coupon${o.bill.coupon_code ? ' (' + esc(o.bill.coupon_code) + ')' : ''}</span><span>−${inr(o.bill.coupon_discount)}</span></li>` : ''}<li class="flex justify-between text-gray-600"><span>Delivery</span><span>${o.bill.delivery_fee ? inr(o.bill.delivery_fee) : 'FREE'}</span></li><li class="flex justify-between pt-1.5 mt-1 border-t border-bhookzy-border font-extrabold text-bhookzy-charcoal"><span>Total (${esc(o.payment.method_label)})</span><span>${inr(o.bill.total)}</span></li></ul>
    ${upiBox}
    <div class="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-left text-[11.5px] text-emerald-950 leading-relaxed"><strong>Next step:</strong> ${upi ? 'Complete UPI payment above and submit your UTR/screenshot (or share on WhatsApp). Your order is confirmed once payment is verified.' : 'tap the green button to send this order to our WhatsApp. Your order is <strong>not confirmed</strong> until Bhookzy confirms it there.'}</div>
    <a href="${esc(r.whatsapp_url)}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-center gap-2 w-full py-3 rounded-2xl bg-[#25D366] hover:brightness-95 text-white font-extrabold text-sm shadow-md">💬 Send Order on WhatsApp</a>
    <p id="waFallbackNote" class="hidden text-[11px] font-bold text-amber-800">WhatsApp did not open automatically. Tap the green button above, or copy the message and send it to +${esc(BK.menu.settings.whatsapp.order_number)}.</p>
    <div class="grid grid-cols-2 gap-2"><button type="button" data-act="copywa" class="py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-extrabold text-xs">📋 Copy Message</button><button type="button" data-act="trackplaced" data-id="${esc(o.order_id)}" class="py-2.5 rounded-xl bg-bhookzy-charcoal text-amber-300 font-extrabold text-xs">📍 Track Order</button></div>
    <button type="button" data-act="closesuccess" class="text-xs font-extrabold text-bhookzy-crimson hover:underline">Continue browsing</button>`;
  const pf = $('upiProofForm');
  if (pf) {
    pf.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const utr = $('proofUtrInput').value.trim();
      const file = $('proofFileInput').files && $('proofFileInput').files[0];
      const msg = $('proofStatusMsg'); const btn = $('proofSubmitBtn');
      if (!utr && !file) { msg.textContent = 'Enter a transaction ID or choose a screenshot.'; msg.className = 'text-[11px] font-bold text-rose-600'; return; }
      btn.disabled = true; btn.textContent = 'Submitting…';
      try {
        await BK.uploadPaymentProof(pf.dataset.order, { file, transactionRef: utr, phone: pf.dataset.phone, token: pf.dataset.token });
        msg.textContent = '✅ Payment proof submitted! Verification pending — our team will verify and confirm shortly.';
        msg.className = 'text-[11px] font-bold text-bhookzy-veg';
        btn.textContent = 'Proof Submitted ✓';
        if (BK.user && BK.refreshMyOrders) BK.refreshMyOrders(true);
      } catch (err) {
        msg.textContent = err.message;
        msg.className = 'text-[11px] font-bold text-rose-600';
        btn.disabled = false; btn.textContent = '✅ Submit Payment Proof';
      }
    });
  }
  openModal('orderSuccessModal');
}
BK.actions.copyupi = async (el) => { const ok = await BK.copy(el.dataset.upi || '9110062453@upi'); showToast(ok ? 'UPI ID copied' : 'Copy UPI: ' + (el.dataset.upi || '9110062453@upi')); };
BK.actions.copywa = async () => { const ok = await BK.copy(BK.lastWaText || ''); showToast(ok ? 'Order message copied — paste it in WhatsApp' : 'Could not copy. Please use the WhatsApp button.'); };
BK.actions.closesuccess = () => closeModal('orderSuccessModal');
BK.actions.trackplaced = (el) => { closeModal('orderSuccessModal'); openCustomerAccountModal('orders', el.dataset.id); };
BK.openRazorpayForOrder = openRazorpayForOrder;
BK.showOrderSuccess = showOrderSuccess;
BK.modalClosers = { orderSuccessModal: () => closeModal('orderSuccessModal') };
