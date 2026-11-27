/* Bhookzy storefront — My Orders & tracking, reviews, support, bottom navigation. */
'use strict';
const STATUS_STYLE = {
  new: 'bg-amber-100 text-amber-900 border-amber-300', pending_confirmation: 'bg-amber-100 text-amber-900 border-amber-300',
  confirmed: 'bg-blue-100 text-blue-900 border-blue-300', preparing: 'bg-orange-100 text-orange-900 border-orange-300', ready_for_pickup: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  out_for_delivery: 'bg-violet-100 text-violet-900 border-violet-300', delivered: 'bg-emerald-100 text-emerald-900 border-emerald-300', cancelled: 'bg-rose-100 text-rose-900 border-rose-300',
};
let myOrders = []; let tracked = null; let pollTimer = null; let focusOrder = null;
const PAY_STATUS = { pending: 'Payment pending', paid: 'Paid', failed: 'Payment failed', refunded: 'Refunded' };

function renderAccountLabels() {
  const p = BK.store.get(BK.KEYS.profile, {}); const first = (p.name || '').trim().split(/\s+/)[0];
  $('headerLoginLabel').textContent = first ? first.slice(0, 12) : 'My Orders';
  $('headerAvatarCircle').textContent = first ? first[0].toUpperCase() : '👤';
  $('bottomAccountLabel').textContent = first ? first.slice(0, 8) : 'Account';
}
function orderCardHtml(o, expanded) {
  const st = STATUS_STYLE[o.status] || STATUS_STYLE.new;
  const items = o.items.map((i) => `<li>${i.qty}× ${esc(i.name)}${i.variant && i.variant !== 'Regular' ? ` (${esc(i.variant)})` : ''}${i.addons.length ? ` <span class="text-gray-400">+${esc(i.addons.join(', '))}</span>` : ''}</li>`).join('');
  const tl = (o.timeline || []).map((t, i, a) => `<li class="flex items-start gap-2"><span class="mt-1 w-2 h-2 rounded-full ${i === a.length - 1 ? (o.status === 'cancelled' ? 'bg-rose-500' : 'bg-bhookzy-veg') : 'bg-gray-300'} shrink-0"></span><span class="${i === a.length - 1 ? 'font-extrabold text-bhookzy-charcoal' : 'text-gray-500'}">${esc(t.label)} <span class="text-gray-400 font-semibold">• ${esc(BK.fmtDate(t.at))}</span></span></li>`).join('');
  return `<article class="p-3 rounded-2xl border border-bhookzy-border bg-white space-y-2" data-order="${esc(o.order_id)}">
    <div class="flex items-start justify-between gap-2"><div class="min-w-0"><span class="font-display text-sm font-extrabold text-bhookzy-charcoal select-all">${esc(o.order_id)}</span><span class="block text-[10.5px] text-gray-500">${esc(o.restaurant)} • ${esc(BK.fmtDate(o.created_at))}</span></div>
      <span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold text-right ${st}">${esc(o.status_label)}</span></div>
    <ul class="text-[11px] text-gray-700 space-y-0.5">${items}</ul>
    <div class="flex items-center justify-between text-[11px]"><span class="font-extrabold text-bhookzy-charcoal">${inr(o.bill.total)} <span class="font-semibold text-gray-500">• ${esc(o.payment.method_label)}</span></span><span class="font-bold ${o.payment.status === 'paid' ? 'text-bhookzy-veg' : 'text-gray-500'}">${esc(PAY_STATUS[o.payment.status] || o.payment.status)}</span></div>
    ${o.cancel_reason ? `<p class="text-[11px] font-bold text-rose-700">Reason: ${esc(o.cancel_reason)}</p>` : ''}
    ${o.awaiting_confirmation ? '<p class="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">Not confirmed yet. If you have not sent the WhatsApp message, tap “Send on WhatsApp”.</p>' : ''}
    <details ${expanded ? 'open' : ''} class="text-[11px]"><summary class="cursor-pointer font-extrabold text-bhookzy-crimson">Order progress</summary><ul class="mt-1.5 space-y-1">${tl}</ul></details>
    <div class="flex gap-2 pt-0.5">${o.awaiting_confirmation ? `<a href="${esc(o.whatsapp_url)}" target="_blank" rel="noopener noreferrer" class="flex-1 text-center py-1.5 rounded-lg bg-[#25D366] text-white text-[11px] font-extrabold">💬 Send on WhatsApp</a>` : `<a href="https://wa.me/${esc(BK.menu.settings.whatsapp.support_number)}?text=${encodeURIComponent('Hi Bhookzy, about order ' + o.order_id)}" target="_blank" rel="noopener noreferrer" class="flex-1 text-center py-1.5 rounded-lg bg-gray-100 text-gray-700 text-[11px] font-extrabold">💬 Need help?</a>`}
      <button type="button" data-act="refreshorders" class="px-3 py-1.5 rounded-lg bg-bhookzy-charcoal text-amber-300 text-[11px] font-extrabold">↻ Refresh</button></div></article>`;
}
function renderMyOrders() {
  const box = $('customerOrdersHistoryList'); const all = [...(tracked ? [tracked] : []), ...myOrders.filter((o) => !tracked || o.order_id !== tracked.order_id)];
  box.innerHTML = all.length ? all.map((o) => orderCardHtml(o, o.order_id === focusOrder || all.length === 1)).join('') : '<div class="p-4 rounded-2xl bg-[#FAF8F5] border border-bhookzy-border text-center text-xs text-gray-500">No orders from this phone yet. Place an order and it will show up here with live status.</div>';
  const p = BK.store.get(BK.KEYS.profile, {}); $('accountSavedBox').classList.toggle('hidden', !p.name);
  $('accProfileName').textContent = p.name || ''; $('accProfilePhone').textContent = p.phone ? `+91 ${p.phone}` : '';
}
async function refreshMyOrders(silent) {
  const list = BK.store.get(BK.KEYS.orders, []);
  if (!list.length) { myOrders = []; renderMyOrders(); return; }
  try {
    const r = await BK.api('/orders/lookup', { method: 'POST', body: { orders: list.map((x) => ({ order_id: x.order_id, token: x.token })) } });
    myOrders = r.orders; if (tracked) { const t = myOrders.find((o) => o.order_id === tracked.order_id); if (t) tracked = null; }
    renderMyOrders();
  } catch (e) { if (!silent) showToast(e.message); }
}
function openCustomerAccountModal(focusId) {
  focusOrder = typeof focusId === 'string' ? focusId : null; tracked = null; $('trackMsg').classList.add('hidden');
  const p = BK.store.get(BK.KEYS.profile, {}); if (p.phone) $('trackPhoneInput').value = p.phone;
  renderMyOrders(); openModal('customerAccountModal'); refreshMyOrders();
  clearInterval(pollTimer); pollTimer = setInterval(() => { if (document.hidden) return; refreshMyOrders(true); }, 25000);
}
function closeCustomerAccountModal() { clearInterval(pollTimer); closeModal('customerAccountModal'); }
BK.actions.refreshorders = () => { refreshMyOrders(); };
async function handleTrackSubmit(e) {
  e.preventDefault(); const msg = $('trackMsg'); msg.classList.add('hidden');
  const id = $('trackIdInput').value.trim().toUpperCase(); const phone = BK.onlyDigits($('trackPhoneInput').value).slice(-10);
  if (!/^BKZ-\d{6}$/.test(id)) { msg.textContent = 'Order ID looks like BKZ-123456'; return msg.classList.remove('hidden'); }
  if (!/^[6-9]\d{9}$/.test(phone)) { msg.textContent = 'Enter the 10-digit mobile number used on the order'; return msg.classList.remove('hidden'); }
  try { const r = await BK.api('/orders/track', { method: 'POST', body: { order_id: id, phone } }); tracked = r.order; focusOrder = id; renderMyOrders(); $('customerOrdersHistoryList').scrollIntoView({ block: 'nearest' }); }
  catch (er) { msg.textContent = er.status === 404 ? 'We could not find an order with those details. Please check the ID and mobile number.' : er.message; msg.classList.remove('hidden'); }
}
async function logoutCustomerAccount() {
  if (!(await BK.confirm({ title: 'Forget my details?', text: 'This removes your saved name, phone, address and the order list from this phone. Your orders with Bhookzy are not affected.', ok: 'Forget' }))) return;
  BK.store.del(BK.KEYS.profile); BK.store.del(BK.KEYS.orders); Object.assign(BK.form, { name: '', phone: '', house: '', landmark: '', instructions: '' }); BK.fillFormInputs(); myOrders = []; renderMyOrders(); renderAccountLabels(); showToast('Saved details removed');
}

/* ---------- reviews & support ---------- */
let reviewStars = 5;
function renderReviews() {
  const list = BK.menu.reviews || [];
  $('modalReviewsList').innerHTML = list.length ? list.map((r) => `<div class="p-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border"><div class="flex items-center justify-between text-[11px]"><strong class="text-bhookzy-charcoal">${esc(r.customer_name)}</strong><span class="text-amber-500 font-extrabold" aria-label="${r.rating} stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span></div><p class="text-[11px] text-gray-600 mt-0.5 leading-snug">${esc(r.comment)}</p></div>`).join('') : '<p class="text-[11px] text-gray-500">Be the first to review us!</p>';
}
function openReviewsSupportModal() { renderReviews(); openModal('reviewsSupportModal'); }
function closeReviewsSupportModal() { closeModal('reviewsSupportModal'); }
function selectReviewStars(n, btn) { reviewStars = n; document.querySelectorAll('.rev-star-btn').forEach((b) => { const on = b === btn; b.classList.toggle('bg-amber-400', on); b.classList.toggle('text-black', on); b.classList.toggle('bg-amber-100', !on); b.classList.toggle('text-amber-900', !on); b.setAttribute('aria-pressed', String(on)); }); }
async function submitCustomerReview() {
  const name = $('revNameInput').value.trim(); const comment = $('revTextInput').value.trim();
  if (name.length < 2 || comment.length < 3) return showToast('Please add your name and a short comment');
  const btn = event && event.target && event.target.closest ? event.target.closest('button') : null; if (btn) btn.disabled = true;
  try { const r = await BK.api('/reviews', { method: 'POST', body: { customer_name: name, rating: reviewStars, comment } }); $('revNameInput').value = ''; $('revTextInput').value = ''; showToast(r.message || 'Thank you! Your review will appear after approval.', 3600); }
  catch (e) { showToast(e.message); } finally { if (btn) btn.disabled = false; }
}
function submitCustomerComplaint() {
  const who = $('compNameInput').value.trim(); const topic = $('compOrderInput').value.trim(); const msg = $('compMsgInput').value.trim();
  if (!who || msg.length < 3) return showToast('Please add your name & mobile and describe your concern');
  const text = `*Bhookzy Support Request*\nName / Mobile: ${who}\nOrder / Topic: ${topic || '-'}\n\n${msg}`;
  const url = `https://wa.me/${BK.menu.settings.whatsapp.support_number}?text=${encodeURIComponent(text)}`;
  const w = window.open(url, '_blank', 'noopener'); if (!w) location.href = url; showToast('Opening WhatsApp…');
}

/* ---------- bottom navigation ---------- */
function setBottomNavTab(tab) {
  ['home', 'restaurants', 'offers', 'orders', 'account'].forEach((t) => { const b = $(`bnav-${t}`); const on = t === tab; b.className = `flex flex-col items-center justify-center ${on ? 'text-bhookzy-crimson font-extrabold' : 'text-gray-500 font-bold'} text-[10px]`; b.setAttribute('aria-current', on ? 'page' : 'false'); });
  if (tab === 'home') goHome(); else if (tab === 'restaurants') scrollToRestaurants(); else if (tab === 'offers') openOffersModal(); else openCustomerAccountModal();
}
BK.modalClosers = Object.assign(BK.modalClosers || {}, { customerAccountModal: closeCustomerAccountModal });
