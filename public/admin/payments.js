/* Bhookzy admin — Payment Verification & Complete Payment History. */
'use strict';
A.state.p = { status: 'all', method: '', q: '', restaurant_id: '', page: 1 };
const P_CHIPS = [
  ['all', 'All'],
  ['verification_pending', 'Needs Verification'],
  ['pending', 'Pending'],
  ['verified', 'Verified'],
  ['rejected', 'Rejected'],
  ['failed', 'Failed'],
  ['refunded', 'Refunded'],
];

A.pages.payments = {
  async render(root, params) {
    const p = A.state.p;
    if (params.status !== undefined) { p.status = params.status || 'all'; p.page = 1; }
    const rs = await A.loadRestaurants();
    root.innerHTML = `<div class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <input type="search" data-change="pfilter" data-on="input" data-key="q" value="${esc(p.q)}" placeholder="Search order ID, customer, phone or UTR…" aria-label="Search payments" class="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold">
        <select data-change="pfilter" data-key="method" aria-label="Method" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${[['', 'Any method'], ['upi_whatsapp', 'UPI / QR Payment'], ['razorpay', 'Razorpay Online'], ['cod', 'Cash on Delivery']].map(([v, l]) => `<option value="${v}" ${p.method === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${rs.length > 1 ? `<select data-change="pfilter" data-key="restaurant_id" aria-label="Restaurant" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"><option value="">All restaurants</option>${rs.map((r) => `<option value="${r.id}" ${String(p.restaurant_id) === String(r.id) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>` : ''}
        ${A.isOwner() ? `<a href="#/settings?tab=payment" class="px-3 py-2 rounded-xl bg-bhookzy-charcoal text-amber-300 text-xs font-extrabold whitespace-nowrap">⚙️ UPI &amp; Razorpay Settings</a>` : ''}
      </div>
      <div id="payChips" class="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Payment status"></div>
      <div id="payList" aria-live="polite">${A.skeleton(4)}</div>
    </div>`;
    await loadPayments();
  },
};

function renderPayChips(counts = {}) {
  const p = A.state.p; const el = $('#payChips'); if (!el) return;
  el.innerHTML = P_CHIPS.map(([v, l]) => {
    const n = v === 'all' ? '' : counts[v] ? ` (${counts[v]})` : '';
    const on = p.status === v;
    return `<button type="button" role="tab" aria-selected="${on}" data-act="pstatus" data-v="${v}" class="shrink-0 px-3 py-1.5 rounded-full text-xs font-extrabold border ${on ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white text-gray-700 border-bhookzy-border hover:border-bhookzy-orange'}">${l}${n}</button>`;
  }).join('');
}

async function loadPayments() {
  const p = A.state.p; const box = $('#payList'); if (!box) return;
  const qs = new URLSearchParams(Object.entries({ status: p.status, method: p.method, restaurant_id: p.restaurant_id, q: p.q, page: p.page, page_size: 30 }).filter(([, v]) => v !== '' && v != null));
  try {
    const r = await A.api('/payments?' + qs);
    if (!$('#payList')) return;
    renderPayChips(r.counts || {});
    box.innerHTML = r.rows.length
      ? `<div class="space-y-2.5">${r.rows.map(payCard).join('')}</div>${A.pager(r.page, r.page_size, r.total, 'ppage')}`
      : A.card('', A.empty('💳', 'No payment records match this filter.'));
  } catch (e) { box.innerHTML = A.card('', A.empty('⚠️', e.message)); }
}

const payCard = (x) => {
  const verified = ['verified', 'paid'].includes(x.status);
  const needsVerify = x.status === 'verification_pending' || (x.method === 'upi_whatsapp' && x.status === 'pending');
  const shot = x.screenshot_url ? (/^\/media\/[A-Za-z0-9_-]+$/.test(x.screenshot_url) ? x.screenshot_url + '/thumb' : x.screenshot_url) : '';
  return `<section class="bg-white rounded-2xl border ${needsVerify ? 'border-blue-300 ring-1 ring-blue-100' : 'border-bhookzy-border'} shadow-lux-card p-3.5 space-y-2.5">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 flex-1 space-y-0.5">
        <div class="flex flex-wrap items-center gap-2">
          <a href="#/orders?open=${x.order_id}" class="font-display font-extrabold text-sm hover:text-bhookzy-crimson">${esc(x.order_code)}</a>
          ${A.payBadge(x.status)}
          ${A.statusBadge(x.order_status)}
          <span class="text-[11px] text-gray-500">${A.dt(x.updated_at || x.created_at)}</span>
        </div>
        <div class="text-xs font-bold">${esc(x.customer_name)} • <a href="tel:${esc(x.customer_phone)}" class="text-bhookzy-crimson">${esc(x.customer_phone)}</a> • ${esc(x.restaurant_name)}</div>
        <div class="text-[11px] text-gray-500">${esc(A.PAY[x.method] || x.method)}${x.reference ? ` • UTR/Ref: <strong class="text-bhookzy-charcoal select-all">${esc(x.reference)}</strong>` : ''}${x.verified_by_name ? ` • Verified by ${esc(x.verified_by_name)}` : ''}</div>
        ${x.rejection_reason ? `<div class="text-[11px] font-bold text-rose-700">Rejected: ${esc(x.rejection_reason)}</div>` : ''}
      </div>
      <div class="text-right shrink-0">
        <div class="font-display font-extrabold text-base">${inr(x.amount_due)}</div>
        <div class="text-[11px] ${verified ? 'text-emerald-700 font-bold' : 'text-gray-500'}">Received: ${inr(x.amount_received)}</div>
      </div>
    </div>
    ${shot ? `<div class="flex items-center gap-2.5 p-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border">
      <button type="button" data-act="view-shot" data-url="${esc(x.screenshot_url)}" class="shrink-0"><img src="${esc(shot)}" alt="Payment screenshot" class="w-16 h-16 rounded-lg object-cover border border-bhookzy-border"></button>
      <div class="text-xs"><div class="font-bold text-gray-700">Customer uploaded screenshot</div><button type="button" data-act="view-shot" data-url="${esc(x.screenshot_url)}" class="text-[11px] font-extrabold text-bhookzy-crimson hover:underline">🔍 View full screenshot</button></div>
    </div>` : ''}
    <div class="flex flex-wrap gap-2">
      ${!verified && x.order_status !== 'cancelled' ? `<button type="button" data-act="pay-verify" data-id="${x.order_id}" data-action="approve" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold">✅ Verify &amp; Confirm Order</button>
        <button type="button" data-act="pay-verify" data-id="${x.order_id}" data-action="reject" class="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold">✖ Reject</button>
        <button type="button" data-act="pay-verify" data-id="${x.order_id}" data-action="fail" class="px-3 py-1.5 rounded-xl bg-white border border-bhookzy-border text-gray-700 text-xs font-extrabold">Mark Failed</button>` : ''}
      <a href="#/orders?open=${x.order_id}" class="px-3 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold ml-auto">Open Order ➔</a>
    </div>
  </section>`;
};

A.changes.pfilter = A.debounce((el) => { A.state.p[el.dataset.key] = el.value.trim ? el.value.trim() : el.value; A.state.p.page = 1; loadPayments(); }, 260);
A.actions.pstatus = (el) => { A.state.p.status = el.dataset.v; A.state.p.page = 1; loadPayments(); };
A.actions.ppage = (el) => { A.state.p.page = Math.max(1, Number(el.dataset.page)); loadPayments(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
A.actions['view-shot'] = (el) => {
  A.modal({ title: 'Payment Screenshot', wide: true, body: `<div class="text-center"><img src="${esc(el.dataset.url)}" alt="Payment proof" class="max-h-[75vh] mx-auto rounded-2xl border border-bhookzy-border"></div>` });
};
A.actions['pay-verify'] = async (el) => {
  const oid = el.dataset.id; const action = el.dataset.action;
  let reason = '';
  if (action === 'reject') {
    reason = await A.confirm({ title: 'Reject payment?', text: 'The customer will see this reason and can re-submit valid payment proof.', ok: 'Reject Payment', danger: true, input: { label: 'Rejection reason', placeholder: 'e.g. UTR not found / wrong amount', required: true } });
    if (!reason) return;
  } else if (action === 'fail') {
    if (!(await A.confirm({ title: 'Mark payment as Failed?', text: 'This records the payment as failed.', ok: 'Mark Failed', danger: true }))) return;
  }
  try {
    await A.api(`/payments/${oid}/verify`, { method: 'PATCH', body: { action, ...(reason ? { reason } : {}) } });
    A.toast(action === 'approve' ? 'Payment verified & order confirmed' : action === 'reject' ? 'Payment rejected' : 'Payment marked failed');
    if (A.state.page === 'payments') loadPayments();
    if (A.reloadCurOrder) A.reloadCurOrder(Number(oid));
  } catch (e) { A.fail(e); }
};
