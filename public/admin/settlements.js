/* Super Admin — Partner Settlements (Delivery Partner 75%/25% Exact Ledger & Restaurant Partner 85%/15%) */
'use strict';
(function () {
  const esc = A.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(Number(n || 0) % 1) > 0.001 ? 2 : 0,
    maximumFractionDigits: 2,
  });

  const ST = { range: 'today', tab: 'delivery', deliveryData: null, restaurantData: null };

  async function renderSettlements(root) {
    const [dp, rp] = await Promise.all([
      A.api(`/partners/settlements?range=${encodeURIComponent(ST.range)}`),
      A.api(`/restaurant-partners/settlements?range=${encodeURIComponent(ST.range)}`),
    ]);
    ST.deliveryData = dp;
    ST.restaurantData = rp;
    paint(root);
  }

  function exportCurrentCsv() {
    if (ST.tab === 'delivery' && ST.deliveryData) {
      const rows = (ST.deliveryData.rows || []).map((r) => [
        r.partner_code, r.full_name, r.phone, r.vehicle_category || r.vehicle_type,
        r.today_deliveries, r.today_delivery_fees, r.today_partner_share, r.today_company_share,
        r.period_deliveries, r.period_partner_share, r.period_company_share,
        r.lifetime_earned, r.total_paid, r.balance_due,
      ]);
      const headers = ['Code', 'Partner Name', 'Phone', 'Vehicle', 'Today Deliveries', 'Today Delivery Fees', 'Today Partner 75%', 'Today Company 25%', 'Period Deliveries', 'Period Partner Share', 'Period Company Share', 'Lifetime Earned', 'Total Paid', 'Balance Due'];
      downloadCsv(`delivery-settlements-${ST.range}.csv`, headers, rows);
    } else if (ST.tab === 'restaurant' && ST.restaurantData) {
      const rows = (ST.restaurantData.rows || []).map((r) => [
        r.partner_code, r.owner_name, r.phone, r.restaurant_name, r.today_orders, r.today_gross, r.today_partner_share, r.today_company_share, r.period_orders, r.period_partner_share, r.total_paid, r.balance_due,
      ]);
      const headers = ['Code', 'Owner', 'Phone', 'Kitchen', 'Today Orders', 'Today Net Food', 'Today Partner 85%', 'Today Company 15%', 'Period Orders', 'Period Partner Share', 'Total Paid', 'Balance Due'];
      downloadCsv(`restaurant-settlements-${ST.range}.csv`, headers, rows);
    }
  }

  function downloadCsv(filename, headers, rows) {
    const csv = [headers, ...rows].map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  function paint(root) {
    const dp = ST.deliveryData || { rows: [], totals: {} };
    const rp = ST.restaurantData || { rows: [], totals: {} };
    const dTotals = dp.totals || {};
    const rTotals = rp.totals || {};
    const activeTotals = ST.tab === 'delivery' ? dTotals : rTotals;

    root.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-display text-xl sm:text-2xl font-extrabold text-bhookzy-charcoal">💼 Daily &amp; Period Partner Settlements</h2>
            <p class="text-xs text-gray-500 mt-0.5">Exact 75%/25% delivery charge ledger &amp; 85%/15% kitchen revenue split</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex rounded-xl bg-white border border-bhookzy-border p-1 text-xs font-bold">
              ${[['today', 'Today'], ['7d', '7 Days'], ['30d', '30 Days'], ['all', 'All Time']].map(([v, lbl]) => `
                <button type="button" data-act="st-range" data-v="${v}" class="px-2.5 py-1 rounded-lg ${ST.range === v ? 'bg-bhookzy-charcoal text-amber-300' : 'text-gray-600'}">${lbl}</button>
              `).join('')}
            </div>
            <button type="button" data-act="st-csv" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold hover:border-bhookzy-orange">⬇ Export CSV</button>
          </div>
        </div>

        <div class="flex gap-2">
          <button type="button" data-act="st-subtab" data-tab="delivery" class="px-4 py-2 rounded-2xl text-xs font-extrabold ${ST.tab === 'delivery' ? 'bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'}">🛵 Delivery Partners (${(dp.rows || []).length})</button>
          <button type="button" data-act="st-subtab" data-tab="restaurant" class="px-4 py-2 rounded-2xl text-xs font-extrabold ${ST.tab === 'restaurant' ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'}">🏪 Kitchen Partners (${(rp.rows || []).length})</button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-6 gap-3">
          ${ST.tab === 'delivery' ? `
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500 uppercase">Today Deliveries</div><div class="text-xl font-extrabold mt-0.5">${dTotals.today_deliveries || 0}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500 uppercase">Today Delivery Fees</div><div class="text-xl font-extrabold mt-0.5">${inr2(dTotals.today_delivery_fees)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-emerald-700 uppercase">Today Rider 75%</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${inr2(dTotals.today_partner_share)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-indigo-700 uppercase">Today Company 25%</div><div class="text-xl font-extrabold text-indigo-700 mt-0.5">${inr2(dTotals.today_company_share)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-blue-700 uppercase">Lifetime Co. Share</div><div class="text-xl font-extrabold text-blue-700 mt-0.5">${inr2(dTotals.lifetime_company_revenue)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-rose-700 uppercase">Balance Payable</div><div class="text-xl font-extrabold text-rose-600 mt-0.5">${inr2(dTotals.balance_due)}</div></div>
          ` : `
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500 uppercase">Today Delivered</div><div class="text-xl font-extrabold mt-0.5">${rTotals.today_orders || 0}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-gray-500 uppercase">Today Net Food</div><div class="text-xl font-extrabold mt-0.5">${inr2(rTotals.today_gross)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-emerald-700 uppercase">Today Kitchen Share</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${inr2(rTotals.today_partner_share)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-indigo-700 uppercase">Today Platform Share</div><div class="text-xl font-extrabold text-indigo-700 mt-0.5">${inr2(rTotals.today_company_share)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-blue-700 uppercase">Period Partner Share</div><div class="text-xl font-extrabold text-blue-700 mt-0.5">${inr2(activeTotals.period_partner_share)}</div></div>
            <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[11px] font-bold text-rose-700 uppercase">Total Balance Due</div><div class="text-xl font-extrabold text-rose-600 mt-0.5">${inr2(activeTotals.balance_due)}</div></div>
          `}
        </div>

        ${ST.tab === 'delivery' ? renderDeliveryTable(dp.rows || []) : renderRestaurantTable(rp.rows || [])}
      </div>
    `;
  }

  function renderDeliveryTable(rows) {
    if (!rows.length) return `<div class="bg-white rounded-2xl border border-bhookzy-border p-8 text-center text-sm text-gray-500">No delivery partners registered yet.</div>`;
    return `<div class="bg-white rounded-2xl border border-bhookzy-border p-4 overflow-x-auto"><table class="w-full text-left text-xs"><thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
      <tr><th class="py-2 pr-3">Rider</th><th class="py-2 pr-3">Today</th><th class="py-2 pr-3">Today Fees</th><th class="py-2 pr-3">Today Rider</th><th class="py-2 pr-3">Today Co.</th><th class="py-2 pr-3">Period Share</th><th class="py-2 pr-3">Paid Out</th><th class="py-2 pr-3">Pending</th><th class="py-2 pr-3">Balance Due</th><th class="py-2 text-right">Settle</th></tr>
    </thead><tbody class="divide-y divide-bhookzy-border">${rows.map((r) => `
      <tr class="hover:bg-[#FAF8F5]">
        <td class="py-2.5 pr-3"><div class="font-extrabold text-gray-900">${esc(r.full_name)} ${r.is_online ? '🟢' : ''}</div><div class="text-[11px] text-gray-500">${esc(r.partner_code)} · ${esc(r.phone)}</div></td>
        <td class="py-2.5 pr-3 font-extrabold">${r.today_deliveries}</td>
        <td class="py-2.5 pr-3">${inr2(r.today_delivery_fees)}</td>
        <td class="py-2.5 pr-3 font-bold text-emerald-700">${inr2(r.today_partner_share)}</td>
        <td class="py-2.5 pr-3 font-bold text-indigo-700">${inr2(r.today_company_share)}</td>
        <td class="py-2.5 pr-3 font-semibold">${r.period_deliveries} (${inr2(r.period_partner_share)})</td>
        <td class="py-2.5 pr-3 text-gray-600">${inr2(r.total_paid)}</td>
        <td class="py-2.5 pr-3 text-amber-700 font-bold">${r.pending_payouts > 0 ? inr2(r.pending_payouts) : '—'}</td>
        <td class="py-2.5 pr-3 font-extrabold ${r.balance_due > 0 ? 'text-rose-600' : 'text-emerald-700'}">${inr2(r.balance_due)}</td>
        <td class="py-2.5 text-right whitespace-nowrap">${r.balance_due > 0 ? `<button type="button" data-act="st-pay" data-kind="delivery" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold text-[11px]">💸 Pay / Settle</button>` : '<span class="text-[11px] text-emerald-700 font-bold">Settled ✓</span>'}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function renderRestaurantTable(rows) {
    if (!rows.length) return `<div class="bg-white rounded-2xl border border-bhookzy-border p-8 text-center text-sm text-gray-500">No restaurant partners registered yet.</div>`;
    return `<div class="bg-white rounded-2xl border border-bhookzy-border p-4 overflow-x-auto"><table class="w-full text-left text-xs"><thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
      <tr><th class="py-2 pr-3">Kitchen &amp; Owner</th><th class="py-2 pr-3">Today</th><th class="py-2 pr-3">Today Net</th><th class="py-2 pr-3">Today Share</th><th class="py-2 pr-3">Today Co.</th><th class="py-2 pr-3">Period Share</th><th class="py-2 pr-3">Paid Out</th><th class="py-2 pr-3">Balance Due</th><th class="py-2 text-right">Settle</th></tr>
    </thead><tbody class="divide-y divide-bhookzy-border">${rows.map((r) => `
      <tr class="hover:bg-[#FAF8F5]">
        <td class="py-2.5 pr-3"><div class="font-extrabold text-gray-900">${esc(r.restaurant_name || 'Kitchen')}</div><div class="text-[11px] text-gray-500">${esc(r.owner_name)} · ${esc(r.phone)}</div></td>
        <td class="py-2.5 pr-3 font-extrabold">${r.today_orders}</td>
        <td class="py-2.5 pr-3">${inr2(r.today_gross)}</td>
        <td class="py-2.5 pr-3 font-bold text-emerald-700">${inr2(r.today_partner_share)}</td>
        <td class="py-2.5 pr-3 font-bold text-indigo-700">${inr2(r.today_company_share)}</td>
        <td class="py-2.5 pr-3 font-semibold">${r.period_orders} (${inr2(r.period_partner_share)})</td>
        <td class="py-2.5 pr-3 text-gray-600">${inr2(r.total_paid)}</td>
        <td class="py-2.5 pr-3 font-extrabold ${r.balance_due > 0 ? 'text-rose-600' : 'text-emerald-700'}">${inr2(r.balance_due)}</td>
        <td class="py-2.5 text-right whitespace-nowrap">${r.balance_due > 0 ? `<button type="button" data-act="st-pay" data-kind="restaurant" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold text-[11px]">💸 Pay / Settle</button>` : '<span class="text-[11px] text-emerald-700 font-bold">Settled ✓</span>'}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  A.actions['st-range'] = (el) => { ST.range = el.dataset.v; renderSettlements($('#pageRoot')); };
  A.actions['st-subtab'] = (el) => { ST.tab = el.dataset.tab; paint($('#pageRoot')); };
  A.actions['st-csv'] = exportCurrentCsv;

  A.actions['st-pay'] = (el) => {
    const isDelivery = el.dataset.kind === 'delivery';
    const data = isDelivery ? ST.deliveryData : ST.restaurantData;
    const r = (data.rows || []).find((x) => Number(x.id) === Number(el.dataset.id));
    if (!r) return;
    const dest = [r.upi_id ? `UPI: ${r.upi_id}` : '', r.bank_account_number ? `Bank: ${r.bank_account_holder || ''} · ${r.bank_account_number} (${r.bank_ifsc || ''})` : ''].filter(Boolean).join(' | ') || 'Phone UPI / Manual';
    const step = isDelivery ? '0.01' : '1';

    A.modal({
      title: `Settle Balance · ${isDelivery ? r.full_name : r.restaurant_name}`,
      body: `<form data-submit="st-settle" data-kind="${esc(el.dataset.kind)}" data-id="${r.id}" class="space-y-3">
        <div class="rounded-xl bg-[#FAF8F5] border border-bhookzy-border p-3 text-xs space-y-1">
          <div>Available Balance Due: <strong class="text-rose-600">${inr2(r.balance_due)}</strong></div>
          <div class="text-gray-600">Saved Destination: <strong>${esc(dest)}</strong></div>
        </div>
        ${A.field('Payout Amount (₹)', 'amount', r.balance_due, { type: 'number', min: step, max: r.balance_due, step, required: true })}
        ${A.select('Payout Method', 'payout_method', [['upi', 'UPI Transfer'], ['bank', 'Bank Transfer']], r.upi_id ? 'upi' : 'bank')}
        ${A.field('Transaction Reference / UTR', 'transaction_ref', '', { required: true, placeholder: 'e.g. UTR3298472934' })}
        ${A.field('Admin Note (optional)', 'admin_note', isDelivery ? 'Settled via Super Admin' : 'Daily settlement paid')}
        <button type="submit" class="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold text-xs">Confirm Settlement Paid ✓</button>
      </form>`,
    });
  };

  A.submits['st-settle'] = async (f) => {
    const d = A.formData(f);
    const ep = f.dataset.kind === 'delivery' ? `/partners/${f.dataset.id}/settle` : `/restaurant-partners/${f.dataset.id}/settle`;
    try {
      await A.api(ep, { method: 'POST', body: d });
      A.toast('Settlement recorded as Paid ✓');
      A.closeTopModal();
      renderSettlements($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.pages.settlements = { render: renderSettlements };
})();
