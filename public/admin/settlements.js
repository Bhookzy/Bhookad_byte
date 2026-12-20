'use strict';
(() => {
  const { esc, inr } = A;
  const ST = { range: 'today', tab: 'delivery', from: '', to: '', dpData: null, rpData: null };

  const RANGES = [
    ['today', 'Today (Aaj)'],
    ['yesterday', 'Yesterday'],
    ['last7', 'Last 7 Days'],
    ['this_month', 'This Month'],
    ['all', 'All Time'],
  ];

  async function renderSettlements(root) {
    root.innerHTML = A.skeleton(4);
    try {
      const qs = new URLSearchParams({ range: ST.range });
      if (ST.range === 'custom' && ST.from && ST.to) { qs.set('from', ST.from); qs.set('to', ST.to); }
      const [dp, rp] = await Promise.all([
        A.api('/partners/settlements?' + qs),
        A.api('/restaurant-partners/settlements?' + qs),
      ]);
      ST.dpData = dp;
      ST.rpData = rp;
      paint(root);
    } catch (e) {
      root.innerHTML = A.empty('⚠', e.message);
    }
  }

  function exportCurrentCsv() {
    const isDp = ST.tab === 'delivery';
    const data = isDp ? ST.dpData : ST.rpData;
    const rows = (data && data.rows) || [];
    if (!rows.length) return A.toast('No rows to export', 'error');
    const escCsv = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = isDp
      ? ['Partner Code', 'Name', 'Phone', 'Today Deliveries', 'Today Fee Collected', 'Today Partner Share', 'Today Company Share', 'Period Deliveries', 'Period Partner Share', 'Total Paid', 'Balance Due']
      : ['Partner Code', 'Restaurant', 'Owner', 'Phone', 'Today Orders', 'Today Food Total', 'Today Kitchen Share', 'Today Platform Fee', 'Period Orders', 'Period Kitchen Share', 'Total Paid', 'Balance Due'];
    const lines = [headers.map(escCsv).join(',')].concat(rows.map((r) => (isDp
      ? [r.partner_code, r.full_name, r.phone, r.today_deliveries, r.today_delivery_fees, r.today_partner_share, r.today_company_share, r.period_deliveries, r.period_partner_share, r.total_paid, r.balance_due]
      : [r.partner_code, r.restaurant_name, r.owner_name, r.phone, r.today_orders, r.today_food_total, r.today_kitchen_share, r.today_platform_fee, r.period_orders, r.period_kitchen_share, r.total_paid, r.balance_due]
    ).map(escCsv).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bhookzy-${ST.tab}-settlements-${ST.range}.csv`;
    a.click();
  }

  function paint(root) {
    const dp = ST.dpData || { rows: [], totals: {} };
    const rp = ST.rpData || { rows: [], totals: {} };
    const dt = dp.totals || {};
    const rt = rp.totals || {};

    const rangeBar = `<div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap gap-1.5">${RANGES.map(([k, lbl]) => `
        <button type="button" data-act="st-range" data-v="${k}" class="px-3 py-1.5 rounded-xl text-xs font-extrabold ${
          ST.range === k ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'bg-white border border-bhookzy-border text-gray-700'
        }">${lbl}</button>`).join('')}
      </div>
      <button type="button" data-act="st-csv" class="px-3 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold hover:bg-gray-50">⬇ Export CSV</button>
    </div>`;

    const kpis = `<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="bg-white rounded-2xl border border-emerald-200 p-3.5">
        <div class="text-[11px] font-bold text-emerald-800">🛵 Today Deliveries (${dt.today_deliveries || 0})</div>
        <div class="font-display text-2xl font-extrabold text-emerald-900 mt-0.5">${inr(dt.today_partner_share || 0)}</div>
        <div class="text-[11px] text-gray-500">Rider Share · Co Fee: ${inr(dt.today_company_share || 0)}</div>
      </div>
      <div class="bg-white rounded-2xl border border-amber-200 p-3.5">
        <div class="text-[11px] font-bold text-amber-800">🏬 Today Kitchens (${rt.today_orders || 0})</div>
        <div class="font-display text-2xl font-extrabold text-amber-900 mt-0.5">${inr(rt.today_kitchen_share || 0)}</div>
        <div class="text-[11px] text-gray-500">Kitchen Share · Platform Fee: ${inr(rt.today_platform_fee || 0)}</div>
      </div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5">
        <div class="text-[11px] font-bold text-gray-500">🛵 Delivery Balance Due</div>
        <div class="font-display text-2xl font-extrabold text-bhookzy-crimson mt-0.5">${inr(dt.balance_due || 0)}</div>
        <div class="text-[11px] text-gray-400">Paid out: ${inr(dt.total_paid || 0)}</div>
      </div>
      <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5">
        <div class="text-[11px] font-bold text-gray-500">🏬 Kitchen Balance Due</div>
        <div class="font-display text-2xl font-extrabold text-bhookzy-crimson mt-0.5">${inr(rt.balance_due || 0)}</div>
        <div class="text-[11px] text-gray-400">Paid out: ${inr(rt.total_paid || 0)}</div>
      </div>
    </div>`;

    const subTabs = `<div class="flex gap-2">
      <button type="button" data-act="st-subtab" data-tab="delivery" class="px-4 py-2 rounded-xl text-xs font-extrabold ${
        ST.tab === 'delivery' ? 'bg-bhookzy-orange text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'
      }">🛵 Delivery Partners Ledger (${dp.rows.length})</button>
      <button type="button" data-act="st-subtab" data-tab="restaurant" class="px-4 py-2 rounded-xl text-xs font-extrabold ${
        ST.tab === 'restaurant' ? 'bg-bhookzy-orange text-white shadow' : 'bg-white border border-bhookzy-border text-gray-700'
      }">🏬 Restaurant Partners Ledger (${rp.rows.length})</button>
    </div>`;

    let tableHtml = '';
    if (ST.tab === 'delivery') {
      tableHtml = dp.rows.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
        <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
          <tr><th class="py-2 pr-3">Delivery Partner</th><th class="py-2 pr-3">Today Deliveries &amp; Share</th><th class="py-2 pr-3">Company Share</th><th class="py-2 pr-3">${esc(dp.range?.label || 'Period')}</th><th class="py-2 pr-3">Paid Out</th><th class="py-2 pr-3">Balance Due</th><th class="py-2 text-right">Settle</th></tr>
        </thead>
        <tbody class="divide-y divide-bhookzy-border/60">${dp.rows.map((r) => `
          <tr>
            <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(r.full_name)} <span class="text-[11px] text-gray-400">${esc(r.partner_code)}</span></div><div class="text-[11px] text-gray-500">${esc(r.phone)} · ${esc(r.vehicle_type)} ${r.is_online ? '<span class="text-emerald-700 font-bold">● Online</span>' : ''}</div></td>
            <td class="py-2.5 pr-3"><strong>${r.today_deliveries} rides</strong> · Fee ${inr(r.today_delivery_fees)}<div class="font-extrabold text-emerald-700">Partner: ${inr(r.today_partner_share)}</div></td>
            <td class="py-2.5 pr-3 font-semibold text-gray-600">${inr(r.today_company_share)} <span class="text-[10px] text-gray-400">(Per: ${inr(r.period_company_share)})</span></td>
            <td class="py-2.5 pr-3 font-bold">${r.period_deliveries} rides · ${inr(r.period_partner_share)}</td>
            <td class="py-2.5 pr-3 font-semibold text-gray-600">${inr(r.total_paid)}</td>
            <td class="py-2.5 pr-3 font-extrabold ${r.balance_due > 0 ? 'text-bhookzy-crimson' : 'text-gray-400'}">${inr(r.balance_due)}</td>
            <td class="py-2.5 text-right whitespace-nowrap">${r.balance_due > 0 ? `<button type="button" data-act="st-pay" data-kind="delivery" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold text-[11px]">💸 Pay / Settle</button>` : '<span class="text-[11px] text-emerald-700 font-bold">Settled ✓</span>'}</td>
          </tr>`).join('')}
        </tbody></table></div>` : A.empty('🛵', 'No delivery partners registered yet.');
    } else {
      tableHtml = rp.rows.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
        <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
          <tr><th class="py-2 pr-3">Restaurant Partner</th><th class="py-2 pr-3">Today Orders &amp; Share</th><th class="py-2 pr-3">Platform Fee</th><th class="py-2 pr-3">${esc(rp.range?.label || 'Period')}</th><th class="py-2 pr-3">Paid Out</th><th class="py-2 pr-3">Balance Due</th><th class="py-2 text-right">Settle</th></tr>
        </thead>
        <tbody class="divide-y divide-bhookzy-border/60">${rp.rows.map((r) => `
          <tr>
            <td class="py-2.5 pr-3"><div class="font-extrabold">${esc(r.restaurant_name)} <span class="text-[11px] text-gray-400">${esc(r.partner_code)}</span></div><div class="text-[11px] text-gray-500">${esc(r.owner_name)} · ${esc(r.phone)}</div></td>
            <td class="py-2.5 pr-3"><strong>${r.today_orders} orders</strong> · Food ${inr(r.today_food_total)}<div class="font-extrabold text-emerald-700">Kitchen: ${inr(r.today_kitchen_share)}</div></td>
            <td class="py-2.5 pr-3 font-semibold text-gray-600">${inr(r.today_platform_fee)} <span class="text-[10px] text-gray-400">(Per: ${inr(r.period_platform_fee)})</span></td>
            <td class="py-2.5 pr-3 font-bold">${r.period_orders} orders · ${inr(r.period_kitchen_share)}</td>
            <td class="py-2.5 pr-3 font-semibold text-gray-600">${inr(r.total_paid)}</td>
            <td class="py-2.5 pr-3 font-extrabold ${r.balance_due > 0 ? 'text-bhookzy-crimson' : 'text-gray-400'}">${inr(r.balance_due)}</td>
            <td class="py-2.5 text-right whitespace-nowrap">${r.balance_due > 0 ? `<button type="button" data-act="st-pay" data-kind="restaurant" data-id="${r.id}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold text-[11px]">💸 Pay / Settle</button>` : '<span class="text-[11px] text-emerald-700 font-bold">Settled ✓</span>'}</td>
          </tr>`).join('')}
        </tbody></table></div>` : A.empty('🏬', 'No restaurant partners registered yet.');
    }

    root.innerHTML = `<div class="space-y-4">
      ${rangeBar}
      ${kpis}
      ${subTabs}
      ${A.card(ST.tab === 'delivery' ? 'Delivery Partner Daily Earnings & Payout Ledger' : 'Restaurant Partner Daily Earnings & Payout Ledger', tableHtml)}
    </div>`;
  }

  A.actions['st-range'] = (el) => { ST.range = el.dataset.v; renderSettlements($('#pageRoot')); };
  A.actions['st-subtab'] = (el) => { ST.tab = el.dataset.tab; paint($('#pageRoot')); };
  A.actions['st-csv'] = exportCurrentCsv;

  A.actions['st-pay'] = (el) => {
    const isDp = el.dataset.kind === 'delivery';
    const list = (isDp ? ST.dpData?.rows : ST.rpData?.rows) || [];
    const r = list.find((x) => String(x.id) === el.dataset.id);
    if (!r) return;
    const title = isDp ? `${r.full_name} (${r.partner_code})` : `${r.restaurant_name} (${r.partner_code})`;
    const methods = [];
    if (r.upi_id) methods.push(['upi', `UPI (${r.upi_id})`]);
    if (r.bank_account_number) methods.push(['bank', `Bank (${r.bank_ifsc || ''} · ****${String(r.bank_account_number).slice(-4)})`]);
    if (!methods.length) methods.push(['upi', 'Direct UPI'], ['bank', 'Bank Transfer']);

    const m = A.modal({
      title: `Settle Payout — ${title}`,
      body: `<form data-submit="st-settle" data-kind="${esc(el.dataset.kind)}" data-id="${r.id}" class="space-y-3">
        <div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
          Available Balance Due: <strong class="text-sm">${inr(r.balance_due)}</strong>
        </div>
        ${A.field('Payout Amount (₹)', 'amount', r.balance_due, { type: 'number', min: 1, max: r.balance_due, required: true })}
        ${A.select('Payout Method', 'payout_method', methods, methods[0][0])}
        ${A.field('Transaction Reference / UTR *', 'transaction_ref', '', { required: true, max: 120, placeholder: 'e.g. UTR 412345678901' })}
        ${A.field('Note (Optional)', 'admin_note', '', { max: 300, placeholder: 'Daily / weekly settlement' })}
        ${A.btn('Record Paid Payout ✓', { type: 'submit', kind: 'primary', cls: 'w-full' })}
      </form>`,
    });
    void m;
  };

  A.submits['st-settle'] = async (f) => {
    const isDp = f.dataset.kind === 'delivery';
    const url = isDp ? `/partners/${f.dataset.id}/settle` : `/restaurant-partners/${f.dataset.id}/settle`;
    try {
      await A.api(url, { method: 'POST', body: A.formData(f) });
      A.closeTopModal();
      A.toast('Payout settled & recorded!');
      renderSettlements($('#pageRoot'));
    } catch (e) { A.fail(e); }
  };

  A.pages.settlements = { render: renderSettlements };
})();
