'use strict';
(() => {
  const { $, esc, inr } = A;
  const ST = { tab: 'partners', filterStatus: '', q: '', data: null, withdrawals: null, tickets: null, program: null };

  const statusPill = (s) => {
    const map = {
      pending: ['Pending KYC', 'bg-amber-100 text-amber-800'],
      approved: ['Approved', 'bg-emerald-100 text-emerald-800'],
      rejected: ['Rejected', 'bg-rose-100 text-rose-800'],
      suspended: ['Suspended', 'bg-rose-100 text-rose-800'],
      paid: ['Paid', 'bg-emerald-100 text-emerald-800'],
      open: ['Open', 'bg-amber-100 text-amber-800'],
      in_progress: ['In Progress', 'bg-blue-100 text-blue-800'],
      resolved: ['Resolved', 'bg-emerald-100 text-emerald-800'],
    };
    const [label, cls] = map[s] || [s, 'bg-gray-100 text-gray-700'];
    return `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${cls}">${esc(label)}</span>`;
  };

  function tabBar() {
    const tabs = [
      ['partners', '🛵 Partners & KYC'],
      ['payouts', '🏦 Payouts & History'],
      ['program', '⚖️ Commission & Policies'],
      ['tickets', '🎧 Support Tickets'],
    ];
    return `<div class="flex flex-wrap gap-2">${tabs.map(([id, label]) => `
      <button type="button" data-act="pt-tab" data-tab="${id}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold ${
        ST.tab === id ? 'bg-bhookzy-charcoal text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'
      }">${label}</button>`).join('')}</div>`;
  }

  async function renderPartners(view) {
    view.innerHTML = A.skeleton(4);
    try {
      if (ST.tab === 'partners') {
        const qs = new URLSearchParams();
        if (ST.filterStatus) qs.set('status', ST.filterStatus);
        if (ST.q) qs.set('q', ST.q);
        ST.data = await A.api('/partners' + (qs.toString() ? '?' + qs : ''));
        paintPartners(view);
      } else if (ST.tab === 'payouts') {
        ST.withdrawals = await A.api('/partners/withdrawals');
        paintPayouts(view);
      } else if (ST.tab === 'program') {
        ST.program = await A.api('/partners/program');
        paintProgram(view);
      } else {
        ST.tickets = await A.api('/partners/tickets');
        paintTickets(view);
      }
    } catch (e) {
      view.innerHTML = A.empty('⚠', e.message);
    }
  }

  function paintPartners(view) {
    const { rows = [], summary = {} } = ST.data || {};
    const kpis = `<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="bg-white rounded-2xl border border-amber-200 p-3.5"><div class="text-[11px] font-bold text-amber-700">Pending Verification</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.pending_partners || 0}</div></div>
      <div class="bg-white rounded-2xl border border-emerald-200 p-3.5"><div class="text-[11px] font-bold text-emerald-700">Approved Partners</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.approved_partners || 0}</div></div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Pending Withdrawals</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.pending_withdrawals || 0}</div></div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Open Support Tickets</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.open_tickets || 0}</div></div>
    </div>`;

    const filters = ['','pending','approved','rejected','suspended'].map((st) => `
      <button type="button" data-act="pt-filter" data-st="${st}" class="px-3 py-1.5 rounded-xl text-xs font-bold ${
        ST.filterStatus === st ? 'bg-bhookzy-orange text-white' : 'bg-[#FAF8F5] border border-bhookzy-border text-gray-700'
      }">${st ? st[0].toUpperCase() + st.slice(1) : 'All'}</button>`).join('');

    const table = rows.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
      <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
        <tr><th class="py-2 pr-3">Partner</th><th class="py-2 pr-3">Vehicle & KYC</th><th class="py-2 pr-3">Deliveries</th><th class="py-2 pr-3">Earned / Paid</th><th class="py-2 pr-3">Status</th><th class="py-2 text-right">Action</th></tr>
      </thead>
      <tbody class="divide-y divide-bhookzy-border/60">${rows.map((r) => `
        <tr>
          <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(r.full_name)} <span class="text-[11px] text-gray-400">${esc(r.partner_code)}</span></div><div class="text-[11px] text-gray-500">${esc(r.phone)} · ${esc(r.email)}</div></td>
          <td class="py-2.5 pr-3"><div>${esc(r.vehicle_type)} · <strong>${esc(r.vehicle_number)}</strong></div><div class="text-[11px] text-gray-500">PAN: ${esc(r.pan_number)} · Aadhaar: ${esc(r.aadhaar_masked)}</div></td>
          <td class="py-2.5 pr-3 font-bold">${r.delivered_count} done · ${r.active_count} active</td>
          <td class="py-2.5 pr-3 font-extrabold text-emerald-700">${inr(r.total_earnings)} <span class="text-[11px] text-gray-400 font-semibold">/ ${inr(r.total_paid_out)} paid</span></td>
          <td class="py-2.5 pr-3">${statusPill(r.status)}</td>
          <td class="py-2.5 text-right"><button type="button" data-act="pt-open" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-white font-extrabold text-xs">Inspect / Verify</button></td>
        </tr>`).join('')}
      </tbody></table></div>` : A.empty('🛵', 'No delivery partners match this filter.');

    view.innerHTML = `<div class="space-y-4">
      ${tabBar()}
      ${kpis}
      ${A.card('Registered Delivery Partners', `<div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex flex-wrap gap-1.5">${filters}</div>
        <form data-submit="pt-search" class="flex gap-1.5">
          <input name="q" value="${esc(ST.q)}" placeholder="Search code, name, phone…" class="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold">
          ${A.btn('Search', { type: 'submit', kind: 'dark' })}
        </form>
      </div>${table}`)}
    </div>`;
  }

  function paintPayouts(view) {
    const list = ST.withdrawals || [];
    const body = list.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
      <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
        <tr><th class="py-2 pr-3">Partner</th><th class="py-2 pr-3">Amount</th><th class="py-2 pr-3">Payout Destination</th><th class="py-2 pr-3">Status</th><th class="py-2 pr-3">Reference</th><th class="py-2 text-right">Actions</th></tr>
      </thead>
      <tbody class="divide-y divide-bhookzy-border/60">${list.map((w) => `
        <tr>
          <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(w.full_name)} (${esc(w.partner_code)})</div><div class="text-[11px] text-gray-500">${esc(w.phone)} · ${A.dt(w.created_at)}</div></td>
          <td class="py-2.5 pr-3 font-extrabold text-sm">${inr(w.amount)}</td>
          <td class="py-2.5 pr-3"><strong>${esc(w.payout_method.toUpperCase())}</strong> · ${
            w.payout_method === 'upi' ? esc(w.upi_id || w.payout_details?.upi_id) : `${esc(w.bank_account_holder || '')} (${esc(w.bank_account_number || w.payout_details?.account_number_masked)} · ${esc(w.bank_ifsc || w.payout_details?.ifsc)})`
          }</td>
          <td class="py-2.5 pr-3">${statusPill(w.status)}</td>
          <td class="py-2.5 pr-3">${w.transaction_ref ? `<span class="font-mono font-bold">${esc(w.transaction_ref)}</span>` : '—'}</td>
          <td class="py-2.5 text-right whitespace-nowrap">${w.status === 'pending' ? `
            <button type="button" data-act="pt-pay" data-id="${w.id}" data-status="paid" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-extrabold text-[11px]">✓ Mark Paid</button>
            <button type="button" data-act="pt-pay" data-id="${w.id}" data-status="rejected" class="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-extrabold text-[11px] ml-1">Reject</button>
          ` : `<span class="text-[11px] text-gray-400">${A.dt(w.processed_at)}</span>`}</td>
        </tr>`).join('')}
      </tbody></table></div>` : A.empty('🏦', 'No withdrawal requests yet.');

    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Partner Payout Requests & Payment History', body)}</div>`;
  }

  function paintProgram(view) {
    const p = ST.program || {};
    const form = `<form data-submit="pt-program" class="space-y-4">
      <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 font-semibold">
        Commission percentage is calculated strictly on <strong>eligible delivery charges collected</strong> (not product order value). Changes update the Partner Program page & future deliveries immediately.
      </div>
      <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        ${A.field('Partner Commission %', 'commission_pct', p.commission_pct ?? 75, { type: 'number', min: 1, max: 100, required: true })}
        ${A.field('Minimum Withdrawal (₹)', 'min_withdrawal', p.min_withdrawal ?? 100, { type: 'number', min: 10, max: 50000, required: true })}
        ${A.field('Advance Notice (Days)', 'advance_notice_days', p.advance_notice_days ?? 7, { type: 'number', min: 0, max: 90, required: true })}
        ${A.field('Policy Version', 'policy_version', p.policy_version || '1.0', { required: true, max: 20 })}
      </div>
      ${A.field('Advance Notice Banner Text', 'policy_notice', p.policy_notice || '', { required: true, max: 500 })}
      ${A.textarea('Delivery Partner Terms & Conditions (Full Text)', 'terms_text', p.terms_text || '', { rows: 14, required: true })}
      ${A.btn('Save Commission % & Publish Policy', { type: 'submit', kind: 'primary' })}
    </form>`;
    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Commission Structure & Company Policies', form)}</div>`;
  }

  function paintTickets(view) {
    const list = ST.tickets || [];
    const body = list.length ? `<div class="space-y-3">${list.map((t) => `
      <form data-submit="pt-ticket" data-id="${t.id}" class="rounded-2xl border border-bhookzy-border p-4 space-y-2.5 bg-[#FAF8F5]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div><span class="font-extrabold text-sm">${esc(t.subject)}</span> <span class="text-xs text-gray-500">· ${esc(t.full_name)} (${esc(t.partner_code)} · ${esc(t.phone)})</span></div>
          ${statusPill(t.status)}
        </div>
        <p class="text-xs text-gray-700 bg-white rounded-xl border border-bhookzy-border p-2.5">${esc(t.message)}</p>
        <div class="grid sm:grid-cols-12 gap-2 items-end">
          <div class="sm:col-span-3">${A.select('Status', 'status', [['open', 'Open'], ['in_progress', 'In Progress'], ['resolved', 'Resolved']], t.status)}</div>
          <div class="sm:col-span-7">${A.field('Admin Reply', 'admin_reply', t.admin_reply || '', { placeholder: 'Write reply visible to partner…', max: 1000 })}</div>
          <div class="sm:col-span-2">${A.btn('Update', { type: 'submit', kind: 'dark', cls: 'w-full' })}</div>
        </div>
      </form>`).join('')}</div>` : A.empty('🎧', 'No partner support tickets.');

    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Delivery Partner Support Tickets', body)}</div>`;
  }

  A.actions['pt-tab'] = (el) => { ST.tab = el.dataset.tab; renderPartners($('#pageRoot')); };
  A.actions['pt-filter'] = (el) => { ST.filterStatus = el.dataset.st || ''; renderPartners($('#pageRoot')); };
  A.submits['pt-search'] = (f) => { ST.q = (A.formData(f).q || '').trim(); renderPartners($('#pageRoot')); };

  A.actions['pt-open'] = async (el) => {
    const id = el.dataset.id;
    let d;
    try { d = await A.api('/partners/' + id); } catch (e) { return A.fail(e); }
    const p = d.partner;
    const docLabels = { photo: 'Profile Photo', aadhaar: 'Aadhaar Card', pan: 'PAN Card', dl: 'Driving Licence' };
    const m = A.modal({
      title: `${p.full_name} (${p.partner_code})`,
      side: true,
      body: `<div class="space-y-4 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">${statusPill(p.status)}<span class="text-gray-500">Registered ${A.dt(p.created_at)}</span></div>
        ${p.rejection_reason ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 font-bold text-rose-800">Note: ${esc(p.rejection_reason)}</div>` : ''}
        <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1">
          <div><strong>Phone:</strong> ${esc(p.phone)} · <strong>Emergency:</strong> ${esc(p.emergency_contact)}</div>
          <div><strong>Email:</strong> ${esc(p.email)}</div>
          <div><strong>Address:</strong> ${esc(p.address)}</div>
          <div><strong>Vehicle:</strong> ${esc(p.vehicle_type)} · <strong>Reg No:</strong> ${esc(p.vehicle_number)}</div>
          <div><strong>Aadhaar:</strong> ${esc(p.aadhaar_masked)} · <strong>PAN:</strong> ${esc(p.pan_number)} · <strong>DL:</strong> ${esc(p.dl_number)}</div>
          <div><strong>UPI:</strong> ${esc(p.upi_id || '—')} · <strong>Bank:</strong> ${p.bank_account_number ? `${esc(p.bank_account_holder || '')} (${esc(p.bank_account_number)} / ${esc(p.bank_ifsc)})` : '—'}</div>
          <div><strong>Terms Accepted:</strong> v${esc(p.terms_version)} on ${A.dt(p.terms_accepted_at)}</div>
        </div>
        <section>
          <h4 class="text-[11px] font-extrabold uppercase text-gray-500 mb-2">Confidential KYC Documents</h4>
          <div class="grid grid-cols-2 gap-2">
            ${(d.docs || []).map((doc) => `
              <a href="/api/admin/partners/${p.id}/documents/${doc.doc_type}" target="_blank" rel="noopener" class="block rounded-xl border border-bhookzy-border p-2 bg-white hover:border-bhookzy-orange text-center">
                <img src="/api/admin/partners/${p.id}/documents/${doc.doc_type}" alt="${esc(docLabels[doc.doc_type] || doc.doc_type)}" class="w-full h-28 object-cover rounded-lg mb-1">
                <span class="font-bold text-gray-700">${esc(docLabels[doc.doc_type] || doc.doc_type)}</span>
              </a>`).join('')}
          </div>
        </section>
        <section class="flex flex-wrap gap-2 pt-2 border-t border-bhookzy-border">
          ${p.status !== 'approved' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="approved" class="px-3 py-2 rounded-xl bg-emerald-600 text-white font-extrabold">✓ Approve Partner</button>` : ''}
          ${p.status !== 'rejected' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="rejected" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">✖ Reject</button>` : ''}
          ${p.status !== 'suspended' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="suspended" class="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-extrabold">⏸ Suspend</button>` : ''}
        </section>
        <section>
          <h4 class="text-[11px] font-extrabold uppercase text-gray-500 mb-1">Recent Deliveries (${(d.deliveries || []).length})</h4>
          ${(d.deliveries || []).length ? `<div class="space-y-1">${d.deliveries.slice(0, 8).map((o) => `<div class="flex justify-between py-1 border-b border-bhookzy-border/50"><span><strong>${esc(o.order_code)}</strong> · ${esc(o.status)}</span><span>Fee ${inr(o.delivery_fee)} → <strong>${inr(o.partner_earning)}</strong></span></div>`).join('')}</div>` : '<p class="text-gray-400">No deliveries yet.</p>'}
        </section>
      </div>`,
    });
    m._partnerId = p.id;
  };

  A.actions['pt-status'] = async (el) => {
    const id = el.dataset.id;
    const status = el.dataset.status;
    let reason = null;
    if (['rejected', 'suspended'].includes(status)) {
      reason = await A.confirm({
        title: `${status === 'rejected' ? 'Reject' : 'Suspend'} Partner?`,
        text: 'Enter the reason shown to this delivery partner:',
        ok: status === 'rejected' ? 'Reject Partner' : 'Suspend Partner',
        danger: true,
        input: { label: 'Reason', placeholder: 'e.g. Unclear Aadhaar image / policy violation', required: true },
      });
      if (!reason) return;
    }
    try {
      await A.api(`/partners/${id}/status`, { method: 'POST', body: { status, reason } });
      A.toast(`Partner marked ${status}`);
      A.closeTopModal();
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.actions['pt-pay'] = async (el) => {
    const id = el.dataset.id;
    const status = el.dataset.status;
    let transaction_ref = null;
    let admin_note = null;
    if (status === 'paid') {
      transaction_ref = await A.confirm({
        title: 'Mark Payout as Paid',
        text: 'Enter the UPI / Bank transfer reference number:',
        ok: 'Confirm Paid',
        input: { label: 'Transaction Reference ID', placeholder: 'e.g. UTR 412345678901', required: true },
      });
      if (!transaction_ref) return;
    } else {
      admin_note = await A.confirm({
        title: 'Reject Withdrawal Request?',
        text: 'The locked balance will return to the partner wallet.',
        ok: 'Reject Payout',
        danger: true,
        input: { label: 'Reason (optional)', placeholder: 'e.g. Invalid bank IFSC' },
      });
      if (admin_note === false || admin_note === null) return;
    }
    try {
      await A.api(`/partners/withdrawals/${id}`, { method: 'POST', body: { status, transaction_ref, admin_note } });
      A.toast(status === 'paid' ? 'Payout marked Paid' : 'Payout rejected');
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.submits['pt-program'] = async (f) => {
    const body = A.formData(f);
    try {
      await A.api('/partners/program', { method: 'PUT', body });
      A.toast('Commission % and Policies updated!');
    } catch (e) { A.fail(e); }
  };

  A.submits['pt-ticket'] = async (f) => {
    const id = f.dataset.id;
    const body = A.formData(f);
    try {
      await A.api(`/partners/tickets/${id}`, { method: 'POST', body });
      A.toast('Ticket updated');
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.pages.partners = { render: renderPartners };
})();
