/* Super Admin — Delivery Partners KYC, 3-category compliance, Live Assignments, Withdrawals & Config */
'use strict';
(function () {
  const esc = A.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(Number(n || 0) % 1) > 0.001 ? 2 : 0,
    maximumFractionDigits: 2,
  });

  const ST = { tab: 'list', filterStatus: '', q: '' };

  const STATUS_BADGE = {
    pending: A.badge('Pending Review', 'amber'),
    correction_requested: A.badge('Correction Requested', 'orange'),
    approved: A.badge('Approved', 'green'),
    rejected: A.badge('Rejected', 'red'),
    suspended: A.badge('Suspended', 'red'),
  };

  const WD_BADGE = {
    pending: A.badge('Pending', 'amber'),
    approved: A.badge('Approved', 'blue'),
    processing: A.badge('Processing', 'violet'),
    paid: A.badge('Paid ✓', 'green'),
    rejected: A.badge('Rejected', 'red'),
  };

  const VEH_LABEL = {
    bicycle: '🚲 Bicycle',
    e_vehicle: '⚡ E-Vehicle',
    other: '🏍️ Motor Vehicle',
  };

  const STAGE_LABELS = {
    unassigned: ['Unassigned', 'gray'],
    assigned: ['Assigned', 'amber'],
    accepted: ['Accepted', 'blue'],
    reached_pickup: ['At Pickup', 'orange'],
    picked_up: ['Picked Up', 'violet'],
    out_for_delivery: ['Out for Delivery', 'violet'],
    delivered: ['Delivered', 'green'],
    cancelled: ['Cancelled', 'red'],
  };
  const stageBadge = (st) => {
    const [lbl, tone] = STAGE_LABELS[st] || [st || 'Unknown', 'gray'];
    return A.badge(lbl, tone);
  };

  let cachedPartnersPayload = null;

  async function renderPartners(view) {
    const [listData, progData, wdData, ticketData] = await Promise.all([
      A.api(`/partners?${new URLSearchParams({ ...(ST.filterStatus ? { status: ST.filterStatus } : {}), ...(ST.q ? { q: ST.q } : {}) }).toString()}`),
      A.api('/partners/program'),
      A.api('/partners/withdrawals'),
      A.api('/partners/tickets'),
    ]);
    cachedPartnersPayload = { listData, progData, wdData, ticketData };
    paintPartners(view);
  }

  function paintPartners(view) {
    if (!cachedPartnersPayload) return;
    const { listData, progData, wdData, ticketData } = cachedPartnersPayload;

    const c = listData.counts || {};
    const approvedPartners = (listData.rows || []).filter((p) => p.status === 'approved');

    view.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-display text-xl sm:text-2xl font-extrabold text-bhookzy-charcoal">🛵 Delivery Partner Management</h2>
            <p class="text-xs text-gray-500 mt-0.5">Conditional KYC verification, live assignments, ${progData.commission_pct}%/${100 - progData.commission_pct}% delivery split & ₹${progData.min_withdrawal} min withdrawal</p>
          </div>
          <div class="flex flex-wrap gap-1.5 text-xs">
            <button type="button" data-act="pt-tab" data-tab="list" class="px-3 py-1.5 rounded-xl font-extrabold ${ST.tab === 'list' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">Partners (${c.total || 0})</button>
            <button type="button" data-act="pt-tab" data-tab="live" class="px-3 py-1.5 rounded-xl font-extrabold ${ST.tab === 'live' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">Live Deliveries ${c.live_deliveries ? `<span class="ml-1 px-1.5 py-0.5 rounded-full bg-indigo-500 text-white text-[10px]">${c.live_deliveries}</span>` : ''}</button>
            <button type="button" data-act="pt-tab" data-tab="withdrawals" class="px-3 py-1.5 rounded-xl font-extrabold ${ST.tab === 'withdrawals' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">Withdrawals ${c.pending_withdrawals ? `<span class="ml-1 px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">${c.pending_withdrawals}</span>` : ''}</button>
            <button type="button" data-act="pt-tab" data-tab="tickets" class="px-3 py-1.5 rounded-xl font-extrabold ${ST.tab === 'tickets' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">Support ${c.open_tickets ? `<span class="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px]">${c.open_tickets}</span>` : ''}</button>
            <button type="button" data-act="pt-tab" data-tab="program" class="px-3 py-1.5 rounded-xl font-extrabold ${ST.tab === 'program' ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-white border border-bhookzy-border text-gray-700'}">Program & Rules</button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-6 gap-3">
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500 uppercase">Total Partners</div><div class="text-xl font-extrabold mt-0.5">${c.total || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-amber-700 uppercase">Pending KYC</div><div class="text-xl font-extrabold text-amber-600 mt-0.5">${c.pending || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-orange-700 uppercase">Correction Req.</div><div class="text-xl font-extrabold text-orange-600 mt-0.5">${c.correction_requested || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-emerald-700 uppercase">Approved</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${c.approved || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-blue-700 uppercase">Online Now</div><div class="text-xl font-extrabold text-blue-700 mt-0.5">${c.online_now || 0}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-rose-700 uppercase">Active Payouts</div><div class="text-xl font-extrabold text-rose-600 mt-0.5">${c.pending_withdrawals || 0}</div></div>
        </div>

        ${ST.tab === 'list' ? renderPartnerListTab(listData.rows || []) : ''}
        ${ST.tab === 'live' ? renderLiveAssignmentsTab(listData.live_assignments || [], approvedPartners) : ''}
        ${ST.tab === 'withdrawals' ? renderWithdrawalsTab(wdData.rows || []) : ''}
        ${ST.tab === 'tickets' ? renderTicketsTab(ticketData.rows || []) : ''}
        ${ST.tab === 'program' ? renderProgramTab(progData) : ''}
      </div>
    `;
  }

  function renderPartnerListTab(rows) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-1.5 text-xs">
            ${[['', 'All'], ['pending', 'Pending'], ['correction_requested', 'Correction Req.'], ['approved', 'Approved'], ['suspended', 'Suspended'], ['rejected', 'Rejected']].map(([val, lbl]) => `
              <button type="button" data-act="pt-filter" data-st="${val}" class="px-3 py-1 rounded-xl font-bold ${ST.filterStatus === val ? 'bg-bhookzy-orange text-white' : 'bg-[#FAF8F5] text-gray-700 border border-bhookzy-border'}">${lbl}</button>
            `).join('')}
          </div>
          <form data-submit="pt-search" class="flex gap-1.5">
            <input name="q" value="${esc(ST.q)}" placeholder="Name, phone, city, code…" class="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs font-semibold">
            <button type="submit" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-white text-xs font-bold">Search</button>
          </form>
        </div>

        ${!rows.length ? '<div class="text-sm text-gray-500 text-center py-8">No delivery partners match your filters.</div>' : `
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr>
                  <th class="py-2 pr-3">Partner</th>
                  <th class="py-2 pr-3">Vehicle & City</th>
                  <th class="py-2 pr-3">Status</th>
                  <th class="py-2 pr-3">Bank</th>
                  <th class="py-2 pr-3">Deliveries</th>
                  <th class="py-2 pr-3">Earned / Bal</th>
                  <th class="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${rows.map((r) => `
                  <tr class="hover:bg-[#FAF8F5]">
                    <td class="py-2.5 pr-3">
                      <div class="font-extrabold text-gray-900">${esc(r.full_name)} ${r.is_online ? '<span class="inline-block w-2 h-2 rounded-full bg-emerald-500 ml-1" title="Online Now"></span>' : ''}</div>
                      <div class="text-[11px] text-gray-500">${esc(r.partner_code)} · ${esc(r.phone)}</div>
                    </td>
                    <td class="py-2.5 pr-3">
                      <div class="font-bold text-gray-800">${VEH_LABEL[r.vehicle_category] || esc(r.vehicle_type)}</div>
                      <div class="text-[11px] text-gray-500">${esc(r.vehicle_number || (r.vehicle_category === 'bicycle' ? 'No RC needed' : r.vehicle_ev_exempt ? 'Exempt EV' : '—'))} · ${esc(r.city || '—')}</div>
                    </td>
                    <td class="py-2.5 pr-3">${STATUS_BADGE[r.status] || esc(r.status)}</td>
                    <td class="py-2.5 pr-3">${r.bank_verified ? A.badge('Verified', 'green') : A.badge('Unverified', 'gray')}</td>
                    <td class="py-2.5 pr-3 font-bold">${r.completed_deliveries} done ${r.active_deliveries ? `<span class="text-blue-600">(${r.active_deliveries} live)</span>` : ''}</td>
                    <td class="py-2.5 pr-3 font-bold">${inr2(r.total_earnings)} <span class="text-emerald-700 font-normal">(Due ${inr2(r.available_balance)})</span></td>
                    <td class="py-2.5 text-right"><button type="button" data-act="pt-open" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-white font-extrabold text-xs">Inspect / Verify</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  function renderLiveAssignmentsTab(orders, approvedPartners) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-3">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="font-display font-extrabold text-base">Live Delivery Monitor & Manual Assign</h3>
            <p class="text-[11px] text-gray-500">Monitor active stages from assignment through pickup & delivery, or assign an approved online rider.</p>
          </div>
        </div>
        ${!orders.length ? '<div class="text-sm text-gray-500 text-center py-8">No active orders waiting for or out on delivery right now.</div>' : `
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr>
                  <th class="py-2 pr-3">Order</th>
                  <th class="py-2 pr-3">Kitchen → Area</th>
                  <th class="py-2 pr-3">Order / Stage</th>
                  <th class="py-2 pr-3">Fee → Partner</th>
                  <th class="py-2 pr-3">Assigned Rider</th>
                  <th class="py-2 text-right">Assign / Reassign</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${orders.map((o) => `
                  <tr class="hover:bg-[#FAF8F5]">
                    <td class="py-2.5 pr-3">
                      <div class="font-extrabold">${esc(o.order_code)}</div>
                      <div class="text-[11px] text-gray-500">${o.delivery_distance_km ? `${o.delivery_distance_km} km` : '—'}</div>
                    </td>
                    <td class="py-2.5 pr-3">
                      <div class="font-bold text-gray-900">${esc(o.restaurant_name || 'Kitchen')}</div>
                      <div class="text-[11px] text-gray-500">→ ${esc(o.customer_name)} (${esc(o.address_area)})</div>
                    </td>
                    <td class="py-2.5 pr-3 space-y-1">
                      <div>${A.statusBadge(o.status)}</div>
                      <div>${stageBadge(o.delivery_stage)}</div>
                    </td>
                    <td class="py-2.5 pr-3">
                      <div>Fee: <strong>${inr2(o.delivery_fee)}</strong></div>
                      <div class="text-emerald-700 font-bold">Partner: ${inr2(o.partner_earning)}</div>
                    </td>
                    <td class="py-2.5 pr-3">
                      ${o.partner_id ? `<div class="font-bold">${esc(o.partner_name)}</div><div class="text-[11px] text-gray-500">${esc(o.partner_code)} · ${esc(o.partner_phone)}</div>` : A.badge('Waiting in Pool', 'amber')}
                    </td>
                    <td class="py-2.5 text-right">
                      <form data-submit="pt-assign" data-order="${o.id}" class="inline-flex items-center gap-1.5">
                        <select name="partner_id" class="px-2 py-1 rounded-lg bg-[#FAF8F5] border border-bhookzy-border text-[11px] font-semibold">
                          <option value="">Pool (Unassigned)</option>
                          ${approvedPartners.map((p) => `<option value="${p.id}" ${Number(o.partner_id) === Number(p.id) ? 'selected' : ''}>${esc(p.full_name)} ${p.is_online ? '🟢' : '⚪'}</option>`).join('')}
                        </select>
                        <button type="submit" class="px-2.5 py-1 rounded-lg bg-bhookzy-charcoal text-amber-300 font-extrabold text-[11px]">Assign</button>
                      </form>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  function renderWithdrawalsTab(rows) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4">
        <div class="flex items-center justify-between mb-3">
          <h3 class="font-display font-extrabold text-base">Partner Payout & Withdrawal Requests</h3>
          <span class="text-[11px] text-gray-500">Flow: Pending → Approved → Processing → Paid (or Rejected)</span>
        </div>
        ${!rows.length ? '<div class="text-sm text-gray-500 text-center py-8">No withdrawal requests yet.</div>' : `
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr>
                  <th class="py-2 pr-3">Partner</th>
                  <th class="py-2 pr-3">Amount</th>
                  <th class="py-2 pr-3">Bank / UPI Destination</th>
                  <th class="py-2 pr-3">Status</th>
                  <th class="py-2 pr-3">UTR / Note</th>
                  <th class="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${rows.map((w) => {
                  const open = ['pending', 'approved', 'processing'].includes(w.status);
                  return `
                    <tr class="hover:bg-[#FAF8F5]">
                      <td class="py-2.5 pr-3">
                        <div class="font-extrabold">${esc(w.partner_name)}</div>
                        <div class="text-[11px] text-gray-500">${esc(w.partner_code)} · ${esc(w.partner_phone)}</div>
                      </td>
                      <td class="py-2.5 pr-3 font-extrabold text-bhookzy-charcoal">${inr2(w.amount)}</td>
                      <td class="py-2.5 pr-3">
                        <div class="text-[11px]">${esc(w.payout_method.toUpperCase())}: ${esc(w.payout_details)}</div>
                        <div class="mt-0.5">${w.bank_verified ? A.badge('Bank Verified ✓', 'green') : A.badge('Bank Unverified', 'amber')}</div>
                      </td>
                      <td class="py-2.5 pr-3">${WD_BADGE[w.status] || esc(w.status)}</td>
                      <td class="py-2.5 pr-3 text-[11px] text-gray-600">
                        <div>${esc(w.transaction_ref || '—')}</div>
                        ${w.admin_note ? `<div class="text-[10px] text-gray-500">${esc(w.admin_note)}</div>` : ''}
                      </td>
                      <td class="py-2.5 text-right whitespace-nowrap space-x-1">
                        ${w.status === 'pending' ? `<button type="button" data-act="pt-pay" data-id="${w.id}" data-status="approved" class="px-2 py-1 rounded-lg bg-blue-600 text-white font-extrabold text-[11px]">Approve</button>` : ''}
                        ${['pending', 'approved'].includes(w.status) ? `<button type="button" data-act="pt-pay" data-id="${w.id}" data-status="processing" class="px-2 py-1 rounded-lg bg-violet-600 text-white font-extrabold text-[11px]">Processing</button>` : ''}
                        ${open ? `
                          <button type="button" data-act="pt-pay" data-id="${w.id}" data-status="paid" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-extrabold text-[11px]">✓ Paid</button>
                          <button type="button" data-act="pt-pay" data-id="${w.id}" data-status="rejected" class="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-extrabold text-[11px]">Reject</button>
                        ` : `<span class="text-[11px] text-gray-400">${A.dt(w.processed_at)}</span>`}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  function renderTicketsTab(rows) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-3">
        <h3 class="font-display font-extrabold text-base">Partner Support Complaints</h3>
        ${!rows.length ? '<div class="text-sm text-gray-500 text-center py-8">No complaints submitted yet.</div>' : rows.map((t) => `
          <form data-submit="pt-ticket" data-id="${t.id}" class="rounded-2xl border border-bhookzy-border p-4 space-y-2.5 bg-[#FAF8F5]">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div><span class="font-extrabold text-sm text-gray-900">${esc(t.subject)}</span> · <span class="text-xs text-gray-500">${esc(t.partner_name)} (${esc(t.partner_code)})</span></div>
              ${A.badge(t.status, t.status === 'resolved' ? 'green' : t.status === 'in_progress' ? 'blue' : 'amber')}
            </div>
            <p class="text-xs text-gray-700">${esc(t.message)}</p>
            <div class="grid sm:grid-cols-4 gap-2 pt-1">
              <select name="status" class="px-2.5 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">
                <option value="open" ${t.status === 'open' ? 'selected' : ''}>Open</option>
                <option value="in_progress" ${t.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
                <option value="resolved" ${t.status === 'resolved' ? 'selected' : ''}>Resolved</option>
              </select>
              <input name="admin_reply" value="${esc(t.admin_reply || '')}" placeholder="Official reply to partner…" class="sm:col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-semibold">
              <button type="submit" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-amber-300 font-extrabold text-xs">Update Ticket</button>
            </div>
          </form>
        `).join('')}
      </div>
    `;
  }

  function renderProgramTab(prog) {
    return `
      <form data-submit="pt-program" class="bg-white rounded-2xl border border-bhookzy-border p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-bhookzy-border pb-3">
          <div>
            <h3 class="font-display font-extrabold text-base">Commission %, ₹700 Withdrawal & Compliance Rules</h3>
            <p class="text-[11px] text-gray-500">All settings take effect immediately across Registration, Partner Wallet & Ledger calculations.</p>
          </div>
          ${A.badge(`v${prog.policy_version || '1.1'}`, 'blue')}
        </div>
        <div class="grid sm:grid-cols-4 gap-3">
          ${A.field('Partner Share (% of Delivery Fee)', 'commission_pct', prog.commission_pct ?? 75, { type: 'number', min: 1, max: 100, required: true })}
          ${A.field('Min Withdrawal Threshold (₹)', 'min_withdrawal', prog.min_withdrawal ?? 700, { type: 'number', min: 50, max: 50000, required: true })}
          ${A.field('Free-Delivery Incentive (₹/order)', 'free_delivery_incentive', prog.free_delivery_incentive ?? 0, { type: 'number', min: 0, max: 500 })}
          ${A.field('Advance Notice (Days)', 'advance_notice_days', prog.advance_notice_days ?? 7, { type: 'number', min: 0, max: 90, required: true })}
        </div>
        <div class="grid sm:grid-cols-3 gap-3 items-end">
          ${A.field('Policy Version', 'policy_version', prog.policy_version ?? '1.1', { required: true })}
          <div class="sm:col-span-2 p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border">
            ${A.check('Require Driving Licence & Vehicle RC for ALL E-Vehicles (uncheck to allow exempt e-bikes)', 'ev_requires_license_rc', !!prog.ev_requires_license_rc)}
          </div>
        </div>
        ${A.field('Partner Advance Notice Banner', 'policy_notice', prog.policy_notice || '', { required: true })}
        ${A.textarea('Full Terms & Conditions (Displayed at Partner Registration)', 'terms_text', prog.terms_text || '', { rows: 10, max: 15000 })}
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white font-extrabold text-xs shadow">Save Program & Policies</button>
      </form>
    `;
  }

  A.actions['pt-tab'] = (el) => { ST.tab = el.dataset.tab; if (cachedPartnersPayload) paintPartners($('#pageRoot')); else renderPartners($('#pageRoot')); };
  A.actions['pt-filter'] = (el) => { ST.filterStatus = el.dataset.st || ''; renderPartners($('#pageRoot')); };
  A.submits['pt-search'] = (f) => { ST.q = (A.formData(f).q || '').trim(); renderPartners($('#pageRoot')); };

  A.actions['pt-open'] = async (el) => {
    try {
      const data = await A.api(`/partners/${el.dataset.id}`);
      const p = data.partner;
      const w = data.wallet || {};
      const docLabels = { photo: 'Profile Photo', aadhaar: 'Aadhaar Card', pan: 'PAN Card', dl: 'Driving Licence (Front)', dl_back: 'Driving Licence (Back)', rc: 'Vehicle RC' };
      const docsHtml = (data.documents || []).map((d) => `
        <a href="/api/admin/partners/${p.id}/documents/${esc(d.doc_type)}" target="_blank" rel="noopener"
           class="block rounded-2xl border border-bhookzy-border overflow-hidden bg-[#FAF8F5] hover:border-bhookzy-orange">
          <img src="/api/admin/partners/${p.id}/documents/${esc(d.doc_type)}" alt="${esc(d.doc_type)}" class="w-full h-36 object-cover bg-white">
          <div class="px-2.5 py-1.5 text-[11px] font-extrabold text-center text-gray-800">${docLabels[d.doc_type] || esc(d.doc_type)} ↗</div>
        </a>
      `).join('');

      const body = `
        <div class="space-y-4 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-bhookzy-border">
            <div>
              <div class="font-display text-lg font-extrabold">${esc(p.full_name)}</div>
              <div class="text-gray-500">${esc(p.partner_code)} · Joined ${A.dt(p.created_at)}</div>
            </div>
            <div class="flex flex-wrap gap-1.5 items-center">
              ${STATUS_BADGE[p.status] || ''}
              ${p.bank_verified ? A.badge('Bank Verified ✓', 'green') : A.badge('Bank Pending', 'amber')}
            </div>
          </div>

          ${p.correction_note ? `<div class="p-3 rounded-xl bg-orange-50 border border-orange-200 text-orange-900"><strong>Correction Note Sent:</strong> ${esc(p.correction_note)}</div>` : ''}
          ${p.rejection_reason ? `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800"><strong>Reason:</strong> ${esc(p.rejection_reason)}</div>` : ''}

          <div class="grid sm:grid-cols-2 gap-3 bg-[#FAF8F5] rounded-2xl p-3.5 border border-bhookzy-border">
            <div><span class="text-gray-500">Mobile:</span> <strong>${esc(p.phone)}</strong></div>
            <div><span class="text-gray-500">Email:</span> <strong>${esc(p.email)}</strong></div>
            <div><span class="text-gray-500">Emergency:</span> <strong>${esc(p.emergency_contact)}</strong></div>
            <div><span class="text-gray-500">City / PIN:</span> <strong>${esc(p.city || '—')} — ${esc(p.pin_code || '—')}</strong></div>
            <div class="sm:col-span-2"><span class="text-gray-500">Address:</span> <strong>${esc(p.address)}</strong></div>
            <div><span class="text-gray-500">Category:</span> <strong>${VEH_LABEL[p.vehicle_category] || esc(p.vehicle_type)}</strong> ${p.vehicle_category === 'e_vehicle' ? (p.vehicle_ev_exempt ? '(Exempt EV)' : '(Registered EV)') : ''}</div>
            <div><span class="text-gray-500">Vehicle No:</span> <strong>${esc(p.vehicle_number || 'Not required')}</strong></div>
            <div><span class="text-gray-500">Aadhaar:</span> <strong>${esc(p.aadhaar_masked)}</strong></div>
            <div><span class="text-gray-500">PAN:</span> <strong>${esc(p.pan_number)}</strong></div>
            <div><span class="text-gray-500">DL Number:</span> <strong>${esc(p.dl_number || 'Not required')}</strong></div>
            <div class="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-bhookzy-border/70">
              <div><span class="text-gray-500">Bank / UPI:</span> <strong>${esc(p.bank_account_holder || '-')} · ${esc(p.bank_account_number || '-')} (${esc(p.bank_ifsc || '-')})</strong> ${p.upi_id ? `· UPI: <strong>${esc(p.upi_id)}</strong>` : ''}</div>
              <button type="button" data-act="pt-bank-verify" data-id="${p.id}" data-v="${p.bank_verified ? '0' : '1'}" class="px-2.5 py-1 rounded-lg ${p.bank_verified ? 'bg-gray-200 text-gray-800' : 'bg-emerald-600 text-white'} font-extrabold text-[11px]">
                ${p.bank_verified ? 'Unverify Bank' : '✓ Verify Bank Details'}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-4 gap-2 text-center">
            <div class="p-2.5 rounded-xl bg-white border border-bhookzy-border"><div class="text-[10px] text-gray-500">Total Earned</div><div class="font-extrabold text-sm">${inr2(w.total_earnings)}</div></div>
            <div class="p-2.5 rounded-xl bg-white border border-bhookzy-border"><div class="text-[10px] text-gray-500">Available Bal</div><div class="font-extrabold text-sm text-emerald-700">${inr2(w.available_balance)}</div></div>
            <div class="p-2.5 rounded-xl bg-white border border-bhookzy-border"><div class="text-[10px] text-gray-500">Pending Payout</div><div class="font-extrabold text-sm text-amber-600">${inr2(w.pending_withdrawal)}</div></div>
            <div class="p-2.5 rounded-xl bg-white border border-bhookzy-border"><div class="text-[10px] text-gray-500">Paid Out</div><div class="font-extrabold text-sm text-blue-700">${inr2(w.paid_out)}</div></div>
          </div>

          <div>
            <div class="font-extrabold text-gray-800 mb-2">Uploaded KYC &amp; Vehicle Documents (Admin-Only Private View)</div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">${docsHtml || '<p class="text-gray-500">No documents found</p>'}</div>
          </div>

          <div class="flex flex-wrap gap-2 pt-2 border-t border-bhookzy-border">
            ${p.status !== 'approved' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="approved" class="px-3 py-2 rounded-xl bg-emerald-600 text-white font-extrabold">✓ Approve Partner</button>` : ''}
            ${p.status !== 'correction_requested' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="correction_requested" class="px-3 py-2 rounded-xl bg-orange-50 border border-orange-200 text-orange-800 font-extrabold">✏ Request Doc Correction</button>` : ''}
            ${p.status !== 'rejected' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="rejected" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">✖ Reject</button>` : ''}
            ${p.status !== 'suspended' ? `<button type="button" data-act="pt-status" data-id="${p.id}" data-status="suspended" class="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-extrabold">⏸ Suspend</button>` : ''}
          </div>

          ${(data.orders || []).length ? `
            <div>
              <div class="font-extrabold text-gray-800 mb-1.5">Recent Deliveries (${data.orders.length})</div>
              <div class="max-h-40 overflow-y-auto space-y-1">
                ${data.orders.map((o) => `
                  <div class="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-[#FAF8F5] text-[11px]">
                    <span><strong>${esc(o.order_code)}</strong> · ${esc(o.restaurant_name || '')} (${o.delivery_distance_km ? `${o.delivery_distance_km} km` : '—'}) · ${stageBadge(o.delivery_stage)}</span>
                    <span class="font-bold text-emerald-700">Fee ${inr2(o.delivery_fee)} → ${inr2(o.partner_earning)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;

      A.modal({ title: `Inspect Partner · ${p.full_name}`, body, wide: true });
    } catch (e) { A.fail(e); }
  };

  A.actions['pt-bank-verify'] = async (el) => {
    try {
      const bankVerified = el.dataset.v === '1';
      await A.api(`/partners/${el.dataset.id}/bank-verify`, { method: 'PATCH', body: { bank_verified: bankVerified } });
      A.toast(bankVerified ? 'Bank account marked Verified ✓' : 'Bank verification cleared');
      A.closeTopModal();
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.actions['pt-status'] = async (el) => {
    const partnerId = el.dataset.id;
    const status = el.dataset.status;
    let reason = '';
    if (status === 'correction_requested') {
      reason = await A.confirm({
        title: 'Request Document Corrections',
        text: 'Tell the partner clearly which document/photo or bank detail needs correction. They can re-upload immediately from /partner.',
        ok: 'Send Correction Request',
        input: { label: 'Correction Instructions', placeholder: 'e.g. Aadhaar photo is blurry / please re-upload clear PAN image', required: true },
      });
      if (!reason) return;
    } else if (status === 'rejected' || status === 'suspended') {
      reason = await A.confirm({
        title: status === 'suspended' ? 'Suspend Delivery Partner?' : 'Reject Application?',
        text: 'Provide a clear reason (the partner will see this when they sign in).',
        ok: status === 'suspended' ? 'Suspend Partner' : 'Reject Application',
        danger: true,
        input: { label: 'Reason', placeholder: 'e.g. Blurred Aadhaar or policy violation', required: true },
      });
      if (!reason) return;
    }
    try {
      await A.api(`/partners/${partnerId}/status`, { method: 'POST', body: { status, reason } });
      A.toast(`Partner status updated to ${status}`);
      A.closeTopModal();
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.submits['pt-assign'] = async (f) => {
    const d = A.formData(f);
    try {
      await A.api('/partners/assign-order', {
        method: 'POST',
        body: { order_id: Number(f.dataset.order), partner_id: d.partner_id ? Number(d.partner_id) : null },
      });
      A.toast(d.partner_id ? 'Delivery partner assigned!' : 'Order returned to dispatch pool');
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.actions['pt-pay'] = async (el) => {
    const wdId = el.dataset.id;
    const status = el.dataset.status;
    let transaction_ref = '';
    let admin_note = '';

    if (status === 'paid') {
      transaction_ref = await A.confirm({
        title: 'Mark Withdrawal Paid',
        text: 'Enter the Bank Transfer / UPI UTR transaction reference ID:',
        ok: 'Confirm Payout Paid ✓',
        input: { label: 'Transaction Reference / UTR', placeholder: 'e.g. UTR3298472934', required: true },
      });
      if (!transaction_ref) return;
    } else if (status === 'rejected') {
      admin_note = await A.confirm({
        title: 'Reject Withdrawal Request?',
        text: 'The locked balance will immediately return to the partner’s wallet.',
        ok: 'Reject Request',
        danger: true,
        input: { label: 'Reason', placeholder: 'e.g. Bank IFSC mismatch', required: true },
      });
      if (!admin_note) return;
    }

    try {
      await A.api(`/partners/withdrawals/${wdId}`, { method: 'PATCH', body: { status, transaction_ref, admin_note } });
      A.toast(`Withdrawal marked ${status}`);
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.submits['pt-program'] = async (f) => {
    try {
      await A.api('/partners/program', { method: 'PUT', body: A.formData(f) });
      A.toast('Program rules & Terms updated!');
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.submits['pt-ticket'] = async (f) => {
    const d = A.formData(f);
    try {
      await A.api(`/partners/tickets/${f.dataset.id}`, { method: 'PATCH', body: d });
      A.toast('Support ticket updated');
      renderPartners($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.pages.partners = { render: renderPartners };
})();
