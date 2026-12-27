'use strict';
(() => {
  const { esc, inr } = A;
  const ST = { tab: 'partners', filterStatus: '', filterType: '', q: '', data: null, withdrawals: null, tickets: null, program: null };
  const VT_LABELS = {
    restaurant: '🏪 Restaurant',
    local_restaurant: '🍛 Street Eatery',
    street_stall: '🛒 Street Stall',
    food_cart: '🚐 Food Cart',
    food_outlet: '🥘 Street Outlet',
  };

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
      ['partners', '🏬 Kitchens & KYC'],
      ['payouts', '🏦 Payouts & History'],
      ['program', '⚖️ Commission & Policies'],
      ['tickets', '🎧 Support Tickets'],
    ];
    return `<div class="flex flex-wrap gap-2">${tabs.map(([id, label]) => `
      <button type="button" data-act="rp-tab" data-tab="${id}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold ${
        ST.tab === id ? 'bg-bhookzy-charcoal text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'
      }">${label}</button>`).join('')}</div>`;
  }

  async function renderRestPartners(view) {
    view.innerHTML = A.skeleton(4);
    try {
      if (ST.tab === 'partners') {
        const qs = new URLSearchParams();
        if (ST.filterStatus) qs.set('status', ST.filterStatus);
        if (ST.filterType) qs.set('vendor_type', ST.filterType);
        if (ST.q) qs.set('q', ST.q);
        ST.data = await A.api('/restaurant-partners' + (qs.toString() ? '?' + qs : ''));
        paintPartners(view);
      } else if (ST.tab === 'payouts') {
        ST.withdrawals = await A.api('/restaurant-partners/withdrawals');
        paintPayouts(view);
      } else if (ST.tab === 'program') {
        ST.program = await A.api('/restaurant-partners/program');
        paintProgram(view);
      } else {
        ST.tickets = await A.api('/restaurant-partners/tickets');
        paintTickets(view);
      }
    } catch (e) {
      view.innerHTML = A.empty('⚠', e.message);
    }
  }

  function paintPartners(view) {
    const { rows = [], summary = {} } = ST.data || {};
    const kpis = `<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="bg-white rounded-2xl border border-amber-200 p-3.5"><div class="text-[11px] font-bold text-amber-700">Pending KYC</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.pending_partners || 0}</div></div>
      <div class="bg-white rounded-2xl border border-emerald-200 p-3.5"><div class="text-[11px] font-bold text-emerald-700">Approved Kitchens</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.approved_partners || 0}</div></div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Pending Payouts</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.pending_withdrawals || 0}</div></div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500">Open Tickets</div><div class="font-display text-2xl font-extrabold mt-0.5">${summary.open_tickets || 0}</div></div>
    </div>`;

    const filters = ['', 'pending', 'approved', 'rejected', 'suspended'].map((st) => `
      <button type="button" data-act="rp-filter" data-st="${st}" class="px-3 py-1.5 rounded-xl text-xs font-bold ${
        ST.filterStatus === st ? 'bg-bhookzy-orange text-white' : 'bg-[#FAF8F5] border border-bhookzy-border text-gray-700'
      }">${st ? st[0].toUpperCase() + st.slice(1) : 'All Status'}</button>`).join('');
    const typeFilters = [['', 'All Types'], ['restaurant', '🏪 Restaurants'], ['local', '🛒 Street Stalls & Carts']].map(([vt, lbl]) => `
      <button type="button" data-act="rp-type" data-vt="${vt}" class="px-2.5 py-1 rounded-xl text-[11px] font-bold ${
        ST.filterType === vt ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-[#FAF8F5] border border-bhookzy-border text-gray-700'
      }">${lbl}</button>`).join('');

    const table = rows.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
      <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
        <tr><th class="py-2 pr-3">Outlet &amp; Owner</th><th class="py-2 pr-3">Type &amp; FSSAI</th><th class="py-2 pr-3">Orders</th><th class="py-2 pr-3">Net Earned</th><th class="py-2 pr-3">Status</th><th class="py-2 text-right">Action</th></tr>
      </thead>
      <tbody class="divide-y divide-bhookzy-border/60">${rows.map((r) => `
        <tr>
          <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(r.restaurant_name)} <span class="text-[11px] text-gray-400">${esc(r.partner_code)}</span></div><div class="text-[11px] text-gray-500">${esc(r.owner_name)} · ${esc(r.phone)} · 📍 ${esc(r.city_area)}</div></td>
          <td class="py-2.5 pr-3"><div class="font-bold">${esc(VT_LABELS[r.vendor_type || 'restaurant'] || r.vendor_type)} · ${r.food_scope === 'non_veg' ? '🍗 Non-Veg' : r.food_scope === 'both' ? '🌿🍗 Both' : '🌿 Veg'}</div><div class="text-[11px] text-gray-500">${r.fssai_number ? `FSSAI: ${esc(r.fssai_number)}` : 'Street Onboarding (No FSSAI)'}</div></td>
          <td class="py-2.5 pr-3 font-bold">${r.delivered_count} delivered</td>
          <td class="py-2.5 pr-3 font-extrabold text-emerald-700">${inr(r.total_earnings)}</td>
          <td class="py-2.5 pr-3">${statusPill(r.status)}${r.is_online ? ' <span class="text-[10px] font-bold text-emerald-700">● Online</span>' : ''}</td>
          <td class="py-2.5 text-right"><button type="button" data-act="rp-open" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-white font-extrabold text-xs">Inspect / Verify</button></td>
        </tr>`).join('')}
      </tbody></table></div>` : A.empty('🏬', 'No vendor/restaurant partner registrations yet.');

    view.innerHTML = `<div class="space-y-4">
      ${tabBar()}
      ${kpis}
      ${A.card('Registered Restaurants & Street Vendors', `<div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex flex-wrap gap-1.5 items-center">${filters}<span class="text-gray-300 px-1">|</span>${typeFilters}</div>
        <form data-submit="rp-search" class="flex gap-1.5">
          <input name="q" value="${esc(ST.q)}" placeholder="Search outlet, area, owner, phone…" class="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold">
          ${A.btn('Search', { type: 'submit', kind: 'dark' })}
        </form>
      </div>${table}`)}
    </div>`;
  }

  function paintPayouts(view) {
    const list = ST.withdrawals || [];
    const body = list.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
      <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
        <tr><th class="py-2 pr-3">Kitchen</th><th class="py-2 pr-3">Amount</th><th class="py-2 pr-3">Destination</th><th class="py-2 pr-3">Status</th><th class="py-2 pr-3">Ref</th><th class="py-2 text-right">Actions</th></tr>
      </thead>
      <tbody class="divide-y divide-bhookzy-border/60">${list.map((w) => `
        <tr>
          <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(w.restaurant_name)} (${esc(w.partner_code)})</div><div class="text-[11px] text-gray-500">${esc(w.owner_name)} · ${A.dt(w.created_at)}</div></td>
          <td class="py-2.5 pr-3 font-extrabold text-sm">${inr(w.amount)}</td>
          <td class="py-2.5 pr-3"><strong>${esc(w.payout_method.toUpperCase())}</strong> · ${
            w.payout_method === 'upi' ? esc(w.upi_id || w.payout_details?.upi_id) : `${esc(w.bank_account_holder || '')} (${esc(w.bank_account_number || w.payout_details?.account_number_masked)} · ${esc(w.bank_ifsc || w.payout_details?.ifsc)})`
          }</td>
          <td class="py-2.5 pr-3">${statusPill(w.status)}</td>
          <td class="py-2.5 pr-3">${w.transaction_ref ? `<span class="font-mono font-bold">${esc(w.transaction_ref)}</span>` : '—'}</td>
          <td class="py-2.5 text-right whitespace-nowrap">${w.status === 'pending' ? `
            <button type="button" data-act="rp-pay" data-id="${w.id}" data-status="paid" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-extrabold text-[11px]">✓ Mark Paid</button>
            <button type="button" data-act="rp-pay" data-id="${w.id}" data-status="rejected" class="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-extrabold text-[11px] ml-1">Reject</button>
          ` : `<span class="text-[11px] text-gray-400">${A.dt(w.processed_at)}</span>`}</td>
        </tr>`).join('')}
      </tbody></table></div>` : A.empty('🏦', 'No kitchen payout requests yet.');

    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Restaurant Partner Payout Requests', body)}</div>`;
  }

  function paintProgram(view) {
    const p = ST.program || {};
    const form = `<form data-submit="rp-program" class="space-y-4">
      <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 font-semibold">
        Configure the percentage of net food value credited to Restaurant Partners (default <strong>85%</strong> Kitchen Share / <strong>15%</strong> Platform Service Fee).
      </div>
      <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        ${A.field('Kitchen Share %', 'partner_share_pct', p.partner_share_pct ?? 85, { type: 'number', min: 1, max: 100, required: true })}
        ${A.field('Min Withdrawal (₹)', 'min_withdrawal', p.min_withdrawal ?? 200, { type: 'number', min: 10, max: 50000, required: true })}
        ${A.field('Advance Notice (Days)', 'advance_notice_days', p.advance_notice_days ?? 7, { type: 'number', min: 0, max: 90, required: true })}
        ${A.field('Policy Version', 'policy_version', p.policy_version || '1.0', { required: true, max: 20 })}
      </div>
      ${A.field('Advance Notice Banner', 'policy_notice', p.policy_notice || '', { required: true, max: 500 })}
      ${A.textarea('Restaurant Partner Terms & Conditions', 'terms_text', p.terms_text || '', { rows: 12, required: true })}
      ${A.btn('Save Restaurant Commission & Policies', { type: 'submit', kind: 'primary' })}
    </form>`;
    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Restaurant Revenue Share & Policies', form)}</div>`;
  }

  function paintTickets(view) {
    const list = ST.tickets || [];
    const body = list.length ? `<div class="space-y-3">${list.map((t) => `
      <form data-submit="rp-ticket" data-id="${t.id}" class="rounded-2xl border border-bhookzy-border p-4 space-y-2.5 bg-[#FAF8F5]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div><span class="font-extrabold text-sm">${esc(t.subject)}</span> <span class="text-xs text-gray-500">· ${esc(t.restaurant_name)} (${esc(t.partner_code)})</span></div>
          ${statusPill(t.status)}
        </div>
        <p class="text-xs text-gray-700 bg-white rounded-xl border border-bhookzy-border p-2.5">${esc(t.message)}</p>
        <div class="grid sm:grid-cols-12 gap-2 items-end">
          <div class="sm:col-span-3">${A.select('Status', 'status', [['open', 'Open'], ['in_progress', 'In Progress'], ['resolved', 'Resolved']], t.status)}</div>
          <div class="sm:col-span-7">${A.field('Admin Reply', 'admin_reply', t.admin_reply || '', { max: 1000 })}</div>
          <div class="sm:col-span-2">${A.btn('Update', { type: 'submit', kind: 'dark', cls: 'w-full' })}</div>
        </div>
      </form>`).join('')}</div>` : A.empty('🎧', 'No kitchen support tickets yet.');
    view.innerHTML = `<div class="space-y-4">${tabBar()}${A.card('Restaurant Support Tickets', body)}</div>`;
  }

  A.actions['rp-tab'] = (el) => { ST.tab = el.dataset.tab; renderRestPartners($('#pageRoot')); };
  A.actions['rp-filter'] = (el) => { ST.filterStatus = el.dataset.st || ''; renderRestPartners($('#pageRoot')); };
  A.actions['rp-type'] = (el) => { ST.filterType = el.dataset.vt || ''; renderRestPartners($('#pageRoot')); };
  A.submits['rp-search'] = (f) => { ST.q = (A.formData(f).q || '').trim(); renderRestPartners($('#pageRoot')); };

  A.actions['rp-open'] = async (el) => {
    let d;
    try { d = await A.api('/restaurant-partners/' + el.dataset.id); } catch (e) { return A.fail(e); }
    const p = d.partner;
    const labels = { restaurant_photo: 'Kitchen Photo', owner_photo: 'Owner Photo', fssai: 'FSSAI Cert', pan: 'PAN Card', aadhaar: 'Owner Aadhaar' };
    const areaNames = [...new Set((d.areas || []).map((a) => String(a.short_name || a.name || '').replace(/,\s*ranchi$/i, '').trim()).filter(Boolean))];
    const availAreas = areaNames.length ? areaNames : ['Morabadi', 'Lalpur', 'Kanke Road', 'Harmu', 'Main Road', 'Doranda'];
    const curAreas = new Set(Array.isArray(p.service_areas) && p.service_areas.length ? p.service_areas : [p.city_area].filter(Boolean));
    A.modal({
      title: `${p.restaurant_name} (${p.partner_code})`,
      side: true,
      body: `<div class="space-y-4 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">${statusPill(p.status)}<span class="text-gray-500">Registered ${A.dt(p.created_at)}</span></div>
        ${p.rejection_reason ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 font-bold text-rose-800">Note: ${esc(p.rejection_reason)}</div>` : ''}
        <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1">
          <div><strong>Owner:</strong> ${esc(p.owner_name)} · <strong>Phone:</strong> ${esc(p.phone)} · <strong>Email:</strong> ${esc(p.email)}</div>
          <div><strong>Address:</strong> ${esc(p.address)} (Primary Area: ${esc(p.city_area)})</div>
          <div><strong>Cuisine:</strong> ${esc(p.cuisine_text || '—')} ${p.maps_url ? `· <a href="${esc(p.maps_url)}" target="_blank" rel="noopener" class="text-bhookzy-crimson underline">Maps</a>` : ''}</div>
          <div><strong>FSSAI:</strong> ${esc(p.fssai_number || 'Not provided (Street Stall/Outlet)')}${p.gst_number ? ` · <strong>GST:</strong> ${esc(p.gst_number)}` : ''}</div>
          ${(p.pan_number || p.aadhaar_masked) ? `<div>${p.pan_number ? `<strong>PAN:</strong> ${esc(p.pan_number)}` : ''}${p.aadhaar_masked ? ` · <strong>Aadhaar:</strong> ${esc(p.aadhaar_masked)}` : ''}</div>` : ''}
          <div><strong>UPI:</strong> ${esc(p.upi_id || '—')} · <strong>Bank:</strong> ${p.bank_account_number ? `${esc(p.bank_account_holder || '')} (${esc(p.bank_account_number)} / ${esc(p.bank_ifsc)})` : '—'}</div>
          <div><strong>Linked Storefront Outlet:</strong> ${p.linked_restaurant_name ? esc(p.linked_restaurant_name) : 'Will be auto-created on Approve'}</div>
        </div>
        ${(d.docs || []).length ? `<section>
          <h4 class="text-[11px] font-extrabold uppercase text-gray-500 mb-2">Kitchen / Stall Documents</h4>
          <div class="grid grid-cols-2 gap-2">
            ${(d.docs || []).map((doc) => `
              <a href="/api/admin/restaurant-partners/${p.id}/documents/${doc.doc_type}" target="_blank" rel="noopener" class="block rounded-xl border border-bhookzy-border p-2 bg-white text-center">
                <img src="/api/admin/restaurant-partners/${p.id}/documents/${doc.doc_type}" alt="" class="w-full h-24 object-cover rounded-lg mb-1">
                <span class="font-bold text-gray-700">${esc(labels[doc.doc_type] || doc.doc_type)}</span>
              </a>`).join('')}
          </div>
        </section>` : '<div class="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] font-semibold text-emerald-800">⚡ Simplified onboarding (no heavy KYC document uploads required).</div>'}
        <form data-submit="rp-approve" data-id="${p.id}" class="space-y-3 pt-2 border-t border-bhookzy-border">
          <div class="grid sm:grid-cols-2 gap-2.5">
            ${A.select('Vendor Type Classification', 'vendor_type', [['restaurant', '🏪 Restaurant / Cloud Kitchen'], ['local_restaurant', '🍛 Street Eatery / Dhaba'], ['street_stall', '🛒 Street Food Stall'], ['food_cart', '🚐 Food Cart'], ['food_outlet', '🥘 Street Food Outlet']], p.vendor_type || 'restaurant')}
            ${A.select('Food World Classification', 'food_scope', [['veg', '🌿 Pure Veg Only'], ['non_veg', '🍗 Non-Veg Only'], ['both', '🌿🍗 Both Veg & Non-Veg']], p.food_scope || 'veg')}
          </div>
          ${A.field('Primary Locality / Area', 'city_area', p.city_area || '', { max: 80 })}
          <div class="p-2.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1.5">
            <span class="block text-[11px] font-bold text-gray-700">Discovery Areas Served</span>
            <div class="flex flex-wrap gap-2.5">${availAreas.map((a) => `<label class="inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"><input type="checkbox" data-f="rparea" value="${esc(a)}" ${curAreas.has(a) ? 'checked' : ''} class="w-3.5 h-3.5 accent-bhookzy-orange"> <span>${esc(a)}</span></label>`).join('')}</div>
          </div>
          ${A.select('Link to existing Restaurant / Vendor (or auto-create)', 'restaurant_id', [['', 'Auto-create new listing on website'], ...(d.restaurants || []).map((r) => [r.id, `${r.name} (${r.area || 'Ranchi'})`])], p.restaurant_id || '')}
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="px-3 py-2 rounded-xl bg-emerald-600 text-white font-extrabold">${p.status === 'approved' ? '✓ Save Classification & Keep Live' : '✓ Approve & Publish Live'}</button>
            ${p.status !== 'rejected' ? `<button type="button" data-act="rp-status" data-id="${p.id}" data-status="rejected" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">✖ Reject</button>` : ''}
            ${p.status !== 'suspended' ? `<button type="button" data-act="rp-status" data-id="${p.id}" data-status="suspended" class="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-extrabold">⏸ Suspend</button>` : ''}
          </div>
        </form>
      </div>`,
    });
  };

  A.submits['rp-approve'] = async (f) => {
    const id = f.dataset.id;
    const d = A.formData(f);
    const service_areas = $$('[data-f=rparea]', f).filter((c) => c.checked).map((c) => c.value);
    try {
      await A.api(`/restaurant-partners/${id}/status`, {
        method: 'POST',
        body: {
          status: 'approved',
          restaurant_id: d.restaurant_id ? Number(d.restaurant_id) : null,
          vendor_type: d.vendor_type,
          food_scope: d.food_scope,
          city_area: d.city_area,
          service_areas,
        },
      });
      A.toast('Vendor / Partner approved & live on Bhookzy!');
      A.closeTopModal();
      renderRestPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.actions['rp-status'] = async (el) => {
    const id = el.dataset.id;
    const status = el.dataset.status;
    const reason = await A.confirm({
      title: `${status === 'rejected' ? 'Reject' : 'Suspend'} Kitchen Partner?`,
      text: 'Enter the reason shown to this restaurant partner:',
      ok: status === 'rejected' ? 'Reject' : 'Suspend',
      danger: true,
      input: { label: 'Reason', placeholder: 'e.g. Invalid FSSAI document', required: true },
    });
    if (!reason) return;
    try {
      await A.api(`/restaurant-partners/${id}/status`, { method: 'POST', body: { status, reason } });
      A.toast(`Kitchen marked ${status}`);
      A.closeTopModal();
      renderRestPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.actions['rp-pay'] = async (el) => {
    const id = el.dataset.id;
    const status = el.dataset.status;
    let transaction_ref = null;
    let admin_note = null;
    if (status === 'paid') {
      transaction_ref = await A.confirm({
        title: 'Mark Kitchen Payout Paid',
        text: 'Enter Bank/UPI transaction reference:',
        ok: 'Confirm Paid',
        input: { label: 'Transaction Ref', required: true },
      });
      if (!transaction_ref) return;
    } else {
      admin_note = await A.confirm({ title: 'Reject Payout?', text: 'Amount returns to wallet.', ok: 'Reject', danger: true, input: { label: 'Note' } });
      if (admin_note === false || admin_note === null) return;
    }
    try {
      await A.api(`/restaurant-partners/withdrawals/${id}`, { method: 'POST', body: { status, transaction_ref, admin_note } });
      A.toast('Payout updated');
      renderRestPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.submits['rp-program'] = async (f) => {
    try {
      await A.api('/restaurant-partners/program', { method: 'PUT', body: A.formData(f) });
      A.toast('Restaurant commission & policy updated!');
    } catch (e) { A.fail(e); }
  };

  A.submits['rp-ticket'] = async (f) => {
    try {
      await A.api(`/restaurant-partners/tickets/${f.dataset.id}`, { method: 'POST', body: A.formData(f) });
      A.toast('Ticket updated');
      renderRestPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.pages.restaurantPartners = { render: renderRestPartners };
})();
