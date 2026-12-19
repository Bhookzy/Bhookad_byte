/* Bhookzy admin — Orders: list, filters, detail drawer, status workflow, payments, notes, WhatsApp, invoice. */
'use strict';
A.state.o = { q: '', status: '', payment_status: '', payment_method: '', restaurant_id: '', from: '', to: '', page: 1 };
const O_CHIPS = [['', 'All'], ['active', 'Open'], ['new', 'New'], ['confirmed', 'Confirmed'], ['preparing', 'Preparing'], ['ready_for_pickup', 'Ready'], ['out_for_delivery', 'On the way'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']];
const ACTION_LABEL = { confirmed: '✅ Confirm order', preparing: '👨‍🍳 Start preparing', ready_for_pickup: '📦 Mark ready', out_for_delivery: '🛵 Out for delivery', delivered: '🏁 Mark delivered', pending_confirmation: '⏸ Hold (pending)', cancelled: '✖ Cancel order' };
let curOrder = null; let listParams = null;

A.pages.orders = {
  async render(root, params) {
    const o = A.state.o;
    if (params.status !== undefined) { o.status = params.status; o.page = 1; }
    const rs = await A.loadRestaurants();
    root.innerHTML = `<div class="space-y-3">
      <div class="flex flex-wrap items-center gap-2"><input type="search" id="oq" data-change="ofilter" data-on="input" data-key="q" value="${esc(o.q)}" placeholder="Search order ID, name or phone…" aria-label="Search orders" class="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange">
        <select data-change="ofilter" data-key="payment_status" aria-label="Payment status" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${[['', 'Any payment status'], ['pending', 'Payment pending'], ['paid', 'Paid'], ['failed', 'Failed'], ['refunded', 'Refunded']].map(([v, l]) => `<option value="${v}" ${o.payment_status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select data-change="ofilter" data-key="payment_method" aria-label="Payment method" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${[['', 'Any method'], ['cod', 'Cash on delivery'], ['upi_whatsapp', 'UPI via WhatsApp']].map(([v, l]) => `<option value="${v}" ${o.payment_method === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${rs.length > 1 ? `<select data-change="ofilter" data-key="restaurant_id" aria-label="Restaurant" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"><option value="">All restaurants</option>${rs.map((r) => `<option value="${r.id}" ${String(o.restaurant_id) === String(r.id) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>` : ''}
        <label class="flex items-center gap-1 text-xs font-bold text-gray-600">From <input type="date" data-change="ofilter" data-key="from" value="${esc(o.from)}" class="px-2 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs"></label>
        <label class="flex items-center gap-1 text-xs font-bold text-gray-600">To <input type="date" data-change="ofilter" data-key="to" value="${esc(o.to)}" class="px-2 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs"></label></div>
      <div class="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Order status">${O_CHIPS.map(([v, l]) => `<button type="button" role="tab" aria-selected="${o.status === v}" data-act="ostatus" data-v="${v}" class="shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold border ${o.status === v ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white text-gray-700 border-bhookzy-border hover:border-bhookzy-orange'}">${l}</button>`).join('')}
        <a href="/api/admin/reports/export?${A.filterQuery({ range: 'last30', from: '', to: '', restaurant_id: o.restaurant_id }, { type: 'orders', format: 'csv' })}" class="ml-auto shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold bg-white border border-bhookzy-border" download>⬇ Export CSV</a></div>
      <div id="orderList" aria-live="polite">${A.skeleton(4)}</div></div>`;
    A.onNewOrders = () => { if (A.state.page === 'orders' && !modalOpen()) loadList(); };
    await loadList();
    if (params.open) openOrder(Number(params.open));
    const t = setInterval(() => { if (!document.hidden && A.state.page === 'orders' && !modalOpen()) loadList(true); }, 45000);
    return () => { clearInterval(t); A.onNewOrders = null; };
  },
};
const modalOpen = () => !!document.querySelector('#modalRoot > div');
async function loadList(quiet) {
  const o = A.state.o; const box = $('#orderList'); if (!box) return;
  const p = new URLSearchParams(Object.entries({ q: o.q, status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, restaurant_id: o.restaurant_id, from: o.from, to: o.to, page: o.page, page_size: 25 }).filter(([, v]) => v !== '' && v != null));
  try {
    const r = await A.api('/orders?' + p);
    if (!$('#orderList')) return;
    box.innerHTML = r.rows.length ? `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card divide-y divide-bhookzy-border/70 overflow-hidden">${r.rows.map(rowHtml).join('')}</div>${A.pager(r.page, r.page_size, r.total, 'opage')}` : A.card('', A.empty('📭', o.q || o.status || o.from ? 'No orders match these filters.' : 'No orders yet — they will appear here the moment a customer orders.'));
  } catch (e) { if (!quiet) { box.innerHTML = A.card('', A.empty('⚠️', e.message)); } }
}
const rowHtml = (r) => `<div class="p-3 sm:p-3.5 hover:bg-[#FAF8F5] ${r.status === 'new' ? 'border-l-4 border-bhookzy-crimson' : 'border-l-4 border-transparent'}">
  <div class="flex flex-wrap items-start justify-between gap-2">
    <button type="button" data-act="open-order" data-id="${r.id}" class="text-left min-w-0 flex-1"><span class="flex items-center gap-2 flex-wrap"><span class="font-display font-extrabold">${esc(r.order_code)}</span>${A.statusBadge(r.status)}<span class="text-[11px] text-gray-500">${A.dt(r.created_at)}</span></span>
      <span class="block text-sm font-bold mt-0.5">${esc(r.customer_name)} <span class="text-xs font-semibold text-gray-500">• ${esc(r.customer_phone)}</span></span>
      <span class="block text-xs text-gray-500 truncate">${esc(r.restaurant_name)} • ${esc(r.items_summary || '')}${r.item_count > 2 ? ` +${r.item_count - 2} more` : ''}</span></button>
    <div class="text-right shrink-0"><div class="font-display font-extrabold">${inr(r.total)}</div><div class="mt-0.5 flex gap-1 justify-end">${A.payBadge(r.payment_status)}</div><div class="text-[10.5px] text-gray-500">${esc(A.PAY[r.payment_method] || r.payment_method)}</div></div></div>
  ${r.status === 'new' || r.status === 'pending_confirmation' ? `<div class="mt-2 flex gap-2"><button type="button" data-act="quick-status" data-id="${r.id}" data-to="confirmed" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold">✅ Confirm</button><button type="button" data-act="open-order" data-id="${r.id}" class="px-3 py-1.5 rounded-lg bg-white border border-bhookzy-border text-xs font-extrabold">View details</button></div>` : ''}</div>`;
A.changes.ofilter = A.debounce((el) => { A.state.o[el.dataset.key] = el.value.trim ? el.value.trim() : el.value; A.state.o.page = 1; loadList(); }, 280);
A.actions.ostatus = (el) => { A.state.o.status = el.dataset.v; A.state.o.page = 1; A.route(); };
A.actions.opage = (el) => { A.state.o.page = Math.max(1, Number(el.dataset.page)); loadList(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
A.actions['open-order'] = (el) => openOrder(Number(el.dataset.id));
A.actions['quick-status'] = async (el) => { try { await changeStatus(Number(el.dataset.id), { to: el.dataset.to }); A.toast('Order confirmed'); loadList(); } catch (e) { A.fail(e); } };

async function changeStatus(id, body) { const r = await A.api(`/orders/${id}/status`, { method: 'PATCH', body }); if (curOrder && curOrder.id === id) { curOrder = r.order; paint(); } return r.order; }

/* ---------------- detail drawer ---------------- */
let drawer = null;
let approvedPartners = [];
async function openOrder(id) {
  try {
    const [r, pr] = await Promise.all([A.api('/orders/' + id), A.api('/partners?status=approved').catch(() => ({ rows: [] }))]);
    curOrder = r.order;
    approvedPartners = pr.rows || [];
  } catch (e) { return A.fail(e); }
  if (drawer) { try { drawer.close(); } catch (_) { /* closed */ } }
  drawer = A.modal({ title: curOrder.order_code, side: true, body: '', onClose: () => { drawer = null; curOrder = null; if (A.state.page === 'orders') loadList(true); } }); paint();
}
function paint() {
  const o = curOrder; if (!o || !drawer) return; drawer.setTitle(`${o.order_code} • ${o.restaurant_name}`);
  const items = o.items.map((i) => `<tr class="border-t border-bhookzy-border/60 align-top"><td class="py-1.5 pr-2 font-bold">${i.qty}×</td><td class="py-1.5"><span class="font-bold">${esc(i.product_name)}</span>${i.variant_label && i.variant_label !== 'Regular' ? ` <span class="text-gray-500">(${esc(i.variant_label)})</span>` : ''}<span class="block text-[11px] text-gray-500">${[i.spice, ...(i.addons || []).map((a) => '+' + a.name)].filter(Boolean).map(esc).join(' • ')}</span></td><td class="py-1.5 text-right font-bold whitespace-nowrap">${inr(i.line_total)}</td></tr>`).join('');
  const next = (o.allowed_next || []).filter((s) => s !== 'pending_confirmation' || o.status === 'cancelled');
  const reopen = o.status === 'cancelled';
  const btns = next.map((s) => s === 'cancelled' ? '' : `<button type="button" data-act="set-status" data-to="${s}" class="px-3 py-2 rounded-xl ${s === next[0] ? 'bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white' : 'bg-white border border-bhookzy-border text-gray-700'} text-xs font-extrabold">${reopen ? '↩ Reopen order' : (ACTION_LABEL[s] || s)}</button>`).join('');
  const canCancel = (o.allowed_next || []).includes('cancelled');
  const paid = o.payment_status === 'paid';
  drawer.setBody(`<div class="space-y-4 text-sm">
    <div class="flex flex-wrap items-center gap-2">${A.statusBadge(o.status)}${A.payBadge(o.payment_status)}<span class="text-xs text-gray-500">${A.dt(o.created_at)}</span></div>
    ${o.status === 'new' ? '<div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">This order is <strong>not confirmed</strong> yet. The customer sees “Awaiting Owner Confirmation” until you confirm.</div>' : ''}
    ${o.cancel_reason ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-900">Cancelled: ${esc(o.cancel_reason)}</div>` : ''}
    <div class="flex flex-wrap gap-2">${btns}${canCancel ? '<button type="button" data-act="cancel-order" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold">✖ Cancel order</button>' : ''}</div>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">Customer</h3>
      <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-0.5"><div class="font-extrabold">${esc(o.customer_name)}</div><a class="text-bhookzy-crimson font-bold" href="tel:${esc(o.customer_phone)}">📞 ${esc(o.customer_phone)}</a>
      <div class="text-xs text-gray-700 pt-1">📍 <strong>${esc(o.address_tag || '')}</strong> ${esc(o.address_house || '')}, ${esc(o.address_area || '')}${o.address_landmark ? `<br>Landmark: ${esc(o.address_landmark)}` : ''}${o.delivery_instructions ? `<br>📝 ${esc(o.delivery_instructions)}` : ''}</div>
      <div class="flex flex-wrap gap-2 pt-2"><a href="${esc(o.links.customer_whatsapp)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-[#25D366] text-white text-xs font-extrabold">💬 WhatsApp customer</a>${o.restaurant_phone ? `<a href="https://wa.me/91${esc(String(o.restaurant_phone).replace(/\D/g, '').slice(-10))}?text=${encodeURIComponent(`New Order ${o.order_code} for ${o.restaurant_name}\nItems: ${(o.items || []).map((i) => `${i.qty}x ${i.product_name}`).join(', ')}\nTotal: ₹${o.total} (${o.address_area || ''})`)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-extrabold">📲 Notify Kitchen WhatsApp</a>` : ''}${o.payment_method === 'upi_whatsapp' && !paid ? `<a href="${esc(o.links.payment_request)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-extrabold">💳 Send UPI request</a>` : ''}</div></div></section>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">Items</h3><table class="w-full text-xs"><tbody>${items}</tbody></table>
      <div class="mt-2 p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs space-y-0.5">
        <div class="flex justify-between"><span>Item total (MRP)</span><span>${inr(o.mrp_total)}</span></div>${o.item_discount ? `<div class="flex justify-between text-emerald-700"><span>Menu discount</span><span>−${inr(o.item_discount)}</span></div>` : ''}
        <div class="flex justify-between"><span>Subtotal</span><span>${inr(o.subtotal)}</span></div>${o.coupon_discount ? `<div class="flex justify-between text-emerald-700"><span>Coupon ${esc(o.coupon_code || '')}</span><span>−${inr(o.coupon_discount)}</span></div>` : ''}
        <div class="flex justify-between"><span>Delivery</span><span>${o.delivery_fee ? inr(o.delivery_fee) : 'FREE'}</span></div>
        <div class="flex justify-between font-extrabold text-sm pt-1 border-t border-bhookzy-border"><span>Total</span><span>${inr(o.total)}</span></div>
        <div class="flex justify-between text-[11px] text-gray-400 pt-1" title="Net of dish cost you entered. Not your profit — rent, staff, packaging, gas and tax are not included."><span>Estimated margin (not profit)</span><span>${inr(o.estimated_margin)}</span></div></div></section>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">Payment — ${esc(A.PAY[o.payment_method] || o.payment_method)}</h3>
      <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-2.5">
        <div class="text-xs text-gray-600">Received: <strong>${inr(o.amount_received)}</strong> of ${inr(o.total)}${o.paid_at ? ` • ${A.dt(o.paid_at)}` : ''}${o.payment_reference ? ` • UTR/Ref: <strong class="select-all">${esc(o.payment_reference)}</strong>` : ''}</div>
        ${o.payment_rejection_reason ? `<div class="p-2 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">Rejected: ${esc(o.payment_rejection_reason)}</div>` : ''}
        ${o.payment_screenshot_url ? `<div class="flex items-center gap-2.5"><button type="button" data-act="view-shot" data-url="${esc(o.payment_screenshot_url)}" class="shrink-0"><img src="${esc(o.payment_screenshot_url)}" alt="Payment screenshot" class="w-16 h-16 rounded-lg object-cover border border-bhookzy-border"></button><button type="button" data-act="view-shot" data-url="${esc(o.payment_screenshot_url)}" class="text-xs font-extrabold text-bhookzy-crimson hover:underline">🔍 View payment screenshot</button></div>` : ''}
        ${!['verified', 'paid'].includes(o.payment_status) && o.status !== 'cancelled' ? `<div class="flex flex-wrap gap-2"><button type="button" data-act="pay-verify" data-id="${o.id}" data-action="approve" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold">✅ Verify Payment</button><button type="button" data-act="pay-verify" data-id="${o.id}" data-action="reject" class="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold">✖ Reject</button></div>` : ''}
        <form data-submit="save-payment" class="space-y-2 pt-2 border-t border-bhookzy-border/70">
          <div class="grid grid-cols-2 gap-2">${A.select('Status', 'status', [['pending', 'Pending'], ['verification_pending', 'Needs Verification'], ['verified', 'Verified'], ['paid', 'Paid (money received)'], ['rejected', 'Rejected'], ['failed', 'Failed'], ['refunded', 'Refunded']], o.payment_status)}${A.field('Reference / note', 'reference', o.payment_reference || '', { placeholder: 'UPI txn ID, “cash to rider”…', max: 120 })}</div>
          ${A.btn('Save payment', { type: 'submit', kind: 'dark' })}</form></div></section>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">🛵 Delivery Partner</h3>
      <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-2">
        <div class="text-xs text-gray-700">${o.delivery_partner_id ? `Assigned: <strong>${esc(o.partner_name || 'Partner')}</strong> (${esc(o.partner_code || '')}${o.partner_phone ? ` · ${esc(o.partner_phone)}` : ''}) · Share: <strong>${Number(o.partner_commission_rate || 75)}%</strong> of ${inr(o.delivery_fee)} delivery fee${o.status === 'delivered' ? ` = <strong>${inr(o.partner_earning)}</strong>` : ''}` : '<span class="text-gray-500">No delivery partner assigned yet.</span>'}</div>
        ${o.status !== 'cancelled' ? `<form data-submit="assign-partner" class="flex gap-2 items-center"><select name="partner_id" class="flex-1 ${A.cls.input.replace('mt-1 ', '')}"><option value="">— Unassigned —</option>${approvedPartners.map((p) => `<option value="${p.id}" ${Number(o.delivery_partner_id) === Number(p.id) ? 'selected' : ''}>${esc(p.full_name)} (${esc(p.partner_code)} · ${esc(p.vehicle_type)})</option>`).join('')}</select>${A.btn('Assign', { type: 'submit', kind: 'dark' })}</form>` : ''}
      </div></section>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">Internal notes <span class="normal-case font-semibold text-gray-400">(customer cannot see)</span></h3>
      ${o.internal_notes ? `<pre class="whitespace-pre-wrap font-sans text-xs p-2.5 rounded-xl bg-amber-50 border border-amber-200 mb-2">${esc(o.internal_notes)}</pre>` : ''}
      <form data-submit="add-note" class="flex gap-2"><input name="note" maxlength="500" required placeholder="Add a note…" class="flex-1 ${A.cls.input.replace('mt-1 ', '')}">${A.btn('Add', { type: 'submit', kind: 'dark' })}</form></section>
    <section><h3 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">History</h3><ol class="space-y-1.5 text-xs">${o.history.map((h) => `<li class="flex gap-2"><span class="w-1.5 h-1.5 rounded-full bg-gray-400 mt-1.5 shrink-0"></span><span><strong>${esc((A.STATUS[h.to_status] || [h.to_status])[0])}</strong> • ${A.dt(h.created_at)}${h.by ? ` • ${esc(h.by)}` : ''}${h.note ? `<span class="block text-gray-500">${esc(h.note)}</span>` : ''}</span></li>`).join('')}</ol></section>
    <div class="flex gap-2 pt-1 border-t border-bhookzy-border"><a href="/api/admin/orders/${o.id}/invoice" target="_blank" rel="noopener" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold">🖨 Print invoice</a></div></div>`);
}
A.actions['set-status'] = async (el) => {
  const o = curOrder; const to = el.dataset.to; if (!o) return;
  let body = { to };
  if (to === 'delivered' && o.payment_method === 'cod' && o.payment_status !== 'paid') {
    const m = A.modal({ title: 'Mark delivered', body: `<p class="text-sm text-gray-600">Did you receive <strong>${inr(o.total)}</strong> in cash from the customer?</p><div class="grid gap-2 mt-4"><button type="button" data-v="1" class="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">Yes — delivered & cash received</button><button type="button" data-v="0" class="py-2.5 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold">Delivered — cash not received yet</button></div>` });
    const v = await new Promise((res) => { m.body.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { res(b.dataset.v); m.close(); } }); });
    body = { to, collect_cod: v === '1' };
  }
  try { await changeStatus(o.id, body); A.toast(`Order marked: ${(A.STATUS[to] || [to])[0]}`); } catch (e) { A.fail(e); }
};
A.actions['cancel-order'] = async () => {
  const o = curOrder; if (!o) return;
  const reason = await A.confirm({ title: `Cancel ${o.order_code}?`, text: 'The customer will see this reason. Cancelled orders are excluded from sales.', ok: 'Cancel order', danger: true, input: { label: 'Reason (shown to customer)', placeholder: 'e.g. Item sold out', required: true } });
  if (!reason) return; try { await changeStatus(o.id, { to: 'cancelled', cancel_reason: reason }); A.toast('Order cancelled'); } catch (e) { A.fail(e); }
};
A.submits['save-payment'] = async (f) => { const o = curOrder; try { const r = await A.api(`/orders/${o.id}/payment`, { method: 'PATCH', body: A.formData(f) }); curOrder = r.order; paint(); A.toast('Payment updated'); } catch (e) { A.fail(e); } };
A.submits['add-note'] = async (f) => { const o = curOrder; try { const r = await A.api(`/orders/${o.id}/notes`, { method: 'POST', body: A.formData(f) }); curOrder = r.order; paint(); A.toast('Note added'); } catch (e) { A.fail(e); } };
A.submits['assign-partner'] = async (f) => { const o = curOrder; if (!o) return; const d = A.formData(f); try { await A.api('/partners/assign-order', { method: 'POST', body: { order_id: o.id, partner_id: d.partner_id ? Number(d.partner_id) : null } }); await A.reloadCurOrder(o.id); A.toast(d.partner_id ? 'Delivery partner assigned' : 'Delivery partner removed'); } catch (e) { A.fail(e); } };
A.openOrder = openOrder;
A.reloadCurOrder = async (id) => { if (curOrder && curOrder.id === id) { try { curOrder = (await A.api('/orders/' + id)).order; paint(); } catch (_) { /* ignore */ } } };
