/* Bhookzy admin — Dashboard and Sales & Reports (all numbers come from real orders in the database). */
'use strict';
const PAL = { blue: '#2a78d6', orange: '#eb6834', aqua: '#1baf7a', ink: '#52514e', grid: '#ece7df' };
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'], ['this_month', 'This month'], ['custom', 'Custom range']];
A.state.f = A.store.get('bkz_admin_filters', { range: 'today', from: '', to: '', restaurant_id: '', gran: 'day' });
A.restaurantsCache = null;
A.loadRestaurants = async (force) => { if (!A.restaurantsCache || force) A.restaurantsCache = (await A.api('/restaurants')).restaurants; return A.restaurantsCache; };

A.filterBar = async (opts = {}) => {
  const f = A.state.f; const rs = await A.loadRestaurants();
  const rsel = rs.length > 1 ? `<select data-change="filter" data-key="restaurant_id" aria-label="Restaurant" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"><option value="">All restaurants</option>${rs.map((r) => `<option value="${r.id}" ${String(f.restaurant_id) === String(r.id) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>` : '';
  return `<div class="flex flex-wrap items-center gap-2 mb-4">
    <select data-change="filter" data-key="range" aria-label="Date range" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${RANGES.map(([v, l]) => `<option value="${v}" ${f.range === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="${f.range === 'custom' ? 'flex' : 'hidden'} items-center gap-1.5"><input type="date" data-change="filter" data-key="from" value="${esc(f.from)}" max="${A.today()}" aria-label="From date" class="px-2 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"><span class="text-xs text-gray-400">to</span><input type="date" data-change="filter" data-key="to" value="${esc(f.to)}" max="${A.today()}" aria-label="To date" class="px-2 py-1.5 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"></span>
    ${rsel}${opts.extra || ''}</div>`;
};
A.changes.filter = (el) => { const f = A.state.f; f[el.dataset.key] = el.value; if (el.dataset.key === 'range' && el.value === 'custom' && !f.from) { f.from = f.to = A.today(); } A.store.set('bkz_admin_filters', f); A.route(); };
const qs = (f, extra = {}) => new URLSearchParams(Object.entries({ range: f.range, ...(f.range === 'custom' ? { from: f.from, to: f.to } : {}), ...(f.restaurant_id ? { restaurant_id: f.restaurant_id } : {}), ...extra }).filter(([, v]) => v !== '' && v != null)).toString();
A.filterQuery = qs;

const kpi = (label, value, o = {}) => `<${o.href ? `a href="${o.href}"` : 'div'} class="block bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-3.5 ${o.href ? 'hover:border-bhookzy-orange' : ''}" ${o.tip ? `title="${esc(o.tip)}"` : ''}>
  <div class="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">${label}</div><div class="font-display text-xl sm:text-2xl font-extrabold mt-1 ${o.cls || ''}">${value}</div>${o.sub ? `<div class="text-[11px] text-gray-500 mt-0.5 leading-snug">${o.sub}</div>` : ''}</${o.href ? 'a' : 'div'}>`;

/* ---------- charts (thin marks, 4px rounded data-ends, recessive grid, legend only when >1 series) ---------- */
const charts = [];
function baseOpts(money, multi) {
  return { responsive: true, maintainAspectRatio: false, animation: { duration: 250 }, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: multi, position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, color: PAL.ink, font: { size: 11, weight: '600' } } },
      tooltip: { backgroundColor: '#141518', padding: 10, cornerRadius: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${money ? A.inr(c.parsed.y ?? c.parsed.x) : A.num(c.parsed.y ?? c.parsed.x)}` } } },
    scales: { x: { grid: { display: false }, ticks: { color: PAL.ink, font: { size: 10 }, maxRotation: 0, autoSkip: true }, border: { display: false } },
      y: { beginAtZero: true, grid: { color: PAL.grid }, border: { display: false }, ticks: { color: PAL.ink, font: { size: 10 }, callback: (v) => (money ? (v >= 1000 ? '₹' + v / 1000 + 'k' : '₹' + v) : v), precision: 0 } } } };
}
function bar(canvas, labels, sets, { money = true, horizontal = false } = {}) {
  const ds = sets.map((s, i) => ({ label: s.label, data: s.data, backgroundColor: [PAL.blue, PAL.orange, PAL.aqua][i], borderRadius: 4, borderSkipped: horizontal ? 'left' : 'bottom', maxBarThickness: horizontal ? 16 : 22, categoryPercentage: 0.7, barPercentage: 0.9 }));
  const o = baseOpts(money, sets.length > 1);
  if (horizontal) { o.indexAxis = 'y'; o.scales.x.grid = { color: PAL.grid }; o.scales.x.ticks.callback = (v) => (money ? (v >= 1000 ? '₹' + v / 1000 + 'k' : '₹' + v) : v); o.scales.x.ticks.precision = 0; o.scales.y = { grid: { display: false }, border: { display: false }, ticks: { color: PAL.ink, font: { size: 10 }, callback(v) { const t = this.getLabelForValue(v); return t.length > 26 ? t.slice(0, 25) + '…' : t; } } }; o.interaction = { mode: 'nearest', intersect: true }; }
  const c = new Chart(canvas, { type: 'bar', data: { labels, datasets: ds }, options: o }); charts.push(c); return c;
}
const destroyCharts = () => { while (charts.length) charts.pop().destroy(); };
const chartBox = (id, title, h = 'h-56', note = '') => A.card(title, `<div class="${h} relative"><canvas id="${id}" role="img" aria-label="${esc(title)}"></canvas></div>${note}`);
const tableView = (head, rows) => `<details class="mt-2 text-xs"><summary class="cursor-pointer font-bold text-gray-500">View as table</summary><div class="overflow-x-auto mt-1.5"><table class="w-full text-left"><thead><tr>${head.map((h) => `<th class="py-1 pr-3 font-extrabold text-gray-500">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr class="border-t border-bhookzy-border/60">${r.map((c) => `<td class="py-1 pr-3">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
const bucketLabel = (b, g) => { try { const d = new Date(b + 'T00:00:00'); if (g === 'month') return d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }); if (g === 'week') return 'Wk ' + d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); } catch (_) { return b; } };

A.DEFS = `<details class="bg-white rounded-2xl border border-bhookzy-border p-4 text-xs text-gray-600"><summary class="cursor-pointer font-extrabold text-bhookzy-charcoal text-sm">How every number is calculated</summary><dl class="mt-3 grid sm:grid-cols-2 gap-x-6 gap-y-2.5">
  <div><dt class="font-extrabold text-bhookzy-charcoal">All orders placed</dt><dd>Value of every order received in the period, including pending and cancelled ones. This is <em>demand</em>, not sales.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Pending value</dt><dd>New orders waiting for you to confirm.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Confirmed value</dt><dd>Orders you have confirmed — in progress or delivered. Cancelled orders are never included.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Delivered sales</dt><dd>Total of orders marked <strong>Delivered</strong> (after discounts, including delivery charges). Counted on the delivery date.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Net sales</dt><dd>Delivered dishes after menu and coupon discounts, <em>excluding</em> delivery charges.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Collected</dt><dd>Money you have actually recorded as received (COD cash you marked paid + UPI you marked paid). Online payments are never marked paid automatically.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Outstanding</dt><dd>Delivered orders whose payment is not yet marked paid.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Estimated margin (not profit)</dt><dd>Net sales minus the ingredient cost you entered per dish. It ignores rent, staff, packaging, gas, commissions and tax, so it is <strong>not</strong> your profit.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Cancelled value</dt><dd>Value of cancelled orders — shown separately and excluded from sales.</dd></div>
  <div><dt class="font-extrabold text-bhookzy-charcoal">Average order value</dt><dd>Value of active (non-cancelled) orders ÷ number of active orders.</dd></div></dl></details>`;

A.renderDashStoreCard = () => {
  const el = $('#dashStoreCard'); if (!el) return;
  const st = A.state.store;
  if (!A.isOwner() || !st) { el.innerHTML = ''; el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = st.open
    ? `<div class="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-3 h-3 rounded-full bg-emerald-500 shrink-0"></span>
          <div class="min-w-0"><div class="font-display text-sm font-extrabold text-emerald-950">Store System is ON</div><div class="text-xs text-emerald-800">Website is open and accepting customer orders right now.</div></div>
        </div>
        <button type="button" data-act="toggle-store" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-sm shrink-0">Close Store</button>
      </div>`
    : `<div class="rounded-2xl border border-rose-200 bg-rose-50/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-3 h-3 rounded-full bg-rose-500 shrink-0"></span>
          <div class="min-w-0"><div class="font-display text-sm font-extrabold text-rose-950">Store System is CLOSED</div><div class="text-xs text-rose-800 truncate">${esc(st.closed_message || 'Customers cannot place orders right now.')}</div></div>
        </div>
        <button type="button" data-act="toggle-store" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm shrink-0">Turn ON Store</button>
      </div>`;
};

let chartLoading = null;
function ensureChartJs() {
  if (typeof Chart !== 'undefined') return Promise.resolve(true);
  if (chartLoading) return chartLoading;
  chartLoading = new Promise((resolve) => {
    const core = document.querySelector('script[src*="/admin/core.js"]');
    const q = core && core.src.includes('?') ? '?' + core.src.split('?')[1] : '';
    const s = document.createElement('script');
    s.src = '/admin/vendor/chart.umd.js' + q;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return chartLoading;
}

A.pages.dashboard = {
  async render(root) {
    const f = A.state.f; const q = qs(f, { granularity: f.gran });
    const [bar0, d, queue] = await Promise.all([A.filterBar({ extra: `<span class="ml-auto inline-flex rounded-xl border border-bhookzy-border bg-white overflow-hidden text-xs font-bold" role="tablist" aria-label="Chart period">${[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([v, l]) => `<button type="button" role="tab" aria-selected="${f.gran === v}" data-act="gran" data-v="${v}" class="px-3 py-2 ${f.gran === v ? 'bg-bhookzy-charcoal text-amber-300' : 'text-gray-600'}">${l}</button>`).join('')}</span>` }),
      A.api('/dashboard?' + q), A.api('/orders?status=active&page_size=8'), ensureChartJs()]);
    const s = d.summary; const ov = d.overview || {}; const inProg = s.confirmed_orders + s.preparing_orders + s.ready_orders + s.out_for_delivery_orders;
    const hdr = `<p class="text-xs text-gray-500 mb-3">Showing <strong>${esc(d.range.label)}</strong> (${esc(d.range.from)}${d.range.from !== d.range.to ? ' → ' + esc(d.range.to) : ''}) • all figures come from real orders in your database.</p>`;
    const overviewRow = `<div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 mb-3">
      ${kpi('Restaurants', num0(ov.total_restaurants || 0), { href: '#/restaurants', sub: 'Active kitchens' })}
      ${kpi('Dishes', num0(ov.total_dishes || 0), { href: '#/menu', sub: 'Active menu items' })}
      ${kpi('Total orders', num0(ov.total_orders || 0), { href: '#/orders', sub: 'All time' })}
      ${kpi('Pending orders', num0(ov.pending_orders || 0), { href: '#/orders?status=new', cls: ov.pending_orders ? 'text-bhookzy-crimson' : '', sub: 'Need confirmation' })}
      ${kpi('Pending verify', num0(ov.pending_verifications || 0), { href: '#/payments?status=verification_pending', cls: ov.pending_verifications ? 'text-blue-700' : '', sub: 'UPI verifications' })}
      ${kpi('Verified pay', num0(ov.verified_payments || 0), { href: '#/payments?status=verified', cls: 'text-bhookzy-veg', sub: 'Approved payments' })}
      ${kpi('Total revenue', inr0(ov.total_revenue || 0), { cls: 'text-bhookzy-veg', sub: 'Verified collected' })}
    </div>`;
    const sc = d.segment_comparison;
    const segCards = sc ? `<div class="grid sm:grid-cols-3 gap-3 mb-3">
      ${[
        ['veg', '🌿 Veg World', '#/vegWorld', 'border-emerald-200 bg-emerald-50/40', 'text-emerald-800'],
        ['nonveg', '🍗 Non-Veg World', '#/nonvegWorld', 'border-rose-200 bg-rose-50/40', 'text-rose-800'],
        ['local', '🛒 Local / Street Food', '#/localWorld', 'border-amber-200 bg-amber-50/40', 'text-amber-900'],
      ].map(([k, title, href, cls, txtCls]) => {
        const c = sc[k] || {};
        return `<a href="${href}" class="block rounded-2xl border ${cls} p-3.5 hover:border-bhookzy-orange transition shadow-lux-card">
          <div class="flex items-center justify-between gap-2"><span class="font-display text-sm font-extrabold ${txtCls}">${title}</span><span class="text-[11px] font-extrabold text-gray-500">${num0(c.delivered_orders || 0)} deliv →</span></div>
          <div class="grid grid-cols-3 gap-2 mt-2 text-xs">
            <div><span class="block text-[10px] font-bold text-gray-500 uppercase">Sales</span><strong>${inr0(c.delivered_sales || 0)}</strong></div>
            <div><span class="block text-[10px] font-bold text-gray-500 uppercase">Gross Profit</span><strong class="text-emerald-700">${inr0(c.gross_profit || 0)}</strong></div>
            <div><span class="block text-[10px] font-bold text-gray-500 uppercase">Co. Profit</span><strong class="text-purple-700">${inr0(c.platform_profit || 0)}</strong></div>
          </div>
        </a>`;
      }).join('')}
    </div>` : '';
    const ord = `<div class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
      ${kpi('Orders', num0(s.orders_total), { href: '#/orders', sub: 'All placed in period' })}
      ${kpi('Need action', num0(s.pending_orders), { href: '#/orders?status=new', cls: s.pending_orders ? 'text-bhookzy-crimson' : '', sub: 'New / pending confirmation' })}
      ${kpi('In progress', num0(inProg), { href: '#/orders?status=confirmed', sub: 'Confirmed → out for delivery' })}
      ${kpi('Delivered', num0(s.delivered_orders), { href: '#/orders?status=delivered', cls: 'text-bhookzy-veg' })}
      ${kpi('Cancelled', num0(s.cancelled_orders), { href: '#/orders?status=cancelled', sub: inr0(s.cancelled_value) + ' value' })}</div>`;
    const money = `<div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
      ${kpi('Delivered sales', inr0(s.delivered_sales), { cls: 'text-bhookzy-veg', sub: 'Orders marked delivered', tip: 'Total of orders marked Delivered, including delivery charges' })}
      ${kpi('Net sales', inr0(s.net_sales), { sub: 'After discounts, excl. delivery', tip: 'Delivered dishes after menu & coupon discounts, excluding delivery charges' })}
      ${kpi('Collected', inr0(s.collected_revenue), { sub: `Cash ${inr0(s.cod_collected)} • UPI/online ${inr0(s.online_collected)}`, tip: 'Only payments you have marked as paid' })}
      ${kpi('Outstanding', inr0(s.outstanding), { cls: s.outstanding ? 'text-amber-700' : '', sub: 'Delivered, not marked paid' })}
      ${kpi('All orders placed', inr0(s.gross_order_value), { sub: 'Incl. pending & cancelled' })}
      ${kpi('Confirmed value', inr0(s.confirmed_value), { sub: 'In progress + delivered' })}
      ${kpi('Avg. order value', inr0(s.avg_order_value), { sub: 'Active orders only' })}
      ${kpi('Est. margin', inr0(s.est_margin), { sub: 'Net sales − dish cost. <strong>Not profit.</strong>', tip: 'Estimated from the ingredient cost you entered. Not your net profit.' })}</div>`;
    const tot = `<div class="grid md:grid-cols-4 gap-3 mb-4">${[['Today', d.fixed.today], ['This month', d.fixed.month], ['Lifetime', d.fixed.lifetime]].map(([l, x]) => kpi(l + ' · delivered', inr0(x.delivered_sales), { sub: `${num0(x.orders)} delivered order${x.orders === 1 ? '' : 's'} • net ${inr0(x.net_sales)}` })).join('')}
      ${kpi('Customers', num0(d.customers.total_customers), { sub: `${num0(d.customers.repeat_customers)} repeat (2+ orders)`, href: A.isOwner() ? '#/customers' : null })}</div>`;
    const empty = s.orders_total === 0 ? `<div class="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">No orders in this period yet — figures will appear as soon as customers order.</div>` : '';
    const live = A.card('🛎️ Orders needing attention', queue.rows.length ? `<div class="divide-y divide-bhookzy-border/70">${queue.rows.map((o) => `<a href="#/orders?open=${o.id}" class="flex items-center justify-between gap-2 py-2 hover:bg-[#FAF8F5] -mx-2 px-2 rounded-lg"><span class="min-w-0"><span class="font-extrabold text-sm">${esc(o.order_code)}</span> <span class="text-xs text-gray-500">${esc(o.customer_name)} • ${esc(o.restaurant_name)}</span><span class="block text-[11px] text-gray-500 truncate">${esc(o.items_summary || '')}</span></span><span class="text-right shrink-0">${A.statusBadge(o.status)}<span class="block text-xs font-extrabold mt-0.5">${inr(o.total)}</span></span></a>`).join('')}</div>` : A.empty('✅', 'Nothing waiting — you are all caught up.'), `<a href="#/orders" class="text-xs font-extrabold text-bhookzy-crimson">All orders ➔</a>`);
    const rest = d.by_restaurant.length > 1 ? A.card('By restaurant', `<div class="overflow-x-auto"><table class="w-full text-xs text-left"><thead><tr class="text-gray-500"><th class="py-1">Restaurant</th><th class="text-right">Orders</th><th class="text-right">Delivered</th><th class="text-right">Delivered sales</th><th class="text-right" title="Estimated, not profit">Est. margin</th></tr></thead><tbody>${d.by_restaurant.map((r) => `<tr class="border-t border-bhookzy-border/60"><td class="py-1.5 font-bold">${esc(r.name)}</td><td class="text-right">${num0(r.orders)}</td><td class="text-right">${num0(r.delivered_orders)}</td><td class="text-right font-bold">${inr0(r.delivered_sales)}</td><td class="text-right">${inr0(r.est_margin)}</td></tr>`).join('')}</tbody></table></div>`) : '';
    root.innerHTML = '<div id="dashStoreCard" class="hidden mb-3"></div>' + overviewRow + segCards + hdr.replace('mb-3', 'mb-2') + (await Promise.resolve(bar0)) + empty + ord + money + tot
      + `<div class="grid lg:grid-cols-2 gap-3 mb-3">${chartBox('chSales', 'Order value vs delivered sales') }${chartBox('chOrders', 'Orders received')}</div>`
      + `<div class="grid lg:grid-cols-2 gap-3 mb-3">${chartBox('chPay', 'Orders by payment method', 'h-40')}${chartBox('chTop', 'Top dishes (units sold)', 'h-64')}</div>`
      + `<div class="grid lg:grid-cols-2 gap-3 mb-3">${live}${rest || A.card('Payment methods', payTable(d.payment_mix))}</div>` + A.DEFS;
    A.renderDashStoreCard();
    if (typeof Chart === 'undefined') return;
    destroyCharts();
    const labels = d.series.map((x) => bucketLabel(x.bucket, d.granularity));
    bar($('#chSales'), labels, [{ label: 'All orders placed', data: d.series.map((x) => x.order_value) }, { label: 'Delivered sales', data: d.series.map((x) => x.delivered_sales) }]);
    bar($('#chOrders'), labels, [{ label: 'Orders', data: d.series.map((x) => x.orders) }, { label: 'Cancelled', data: d.series.map((x) => x.cancelled) }], { money: false });
    bar($('#chPay'), d.payment_mix.map((x) => A.PAY[x.method] || x.method), [{ label: 'Orders', data: d.payment_mix.map((x) => x.orders) }], { money: false, horizontal: true });
    bar($('#chTop'), d.top_products.map((x) => x.name), [{ label: 'Units sold', data: d.top_products.map((x) => x.qty) }], { money: false, horizontal: true });
    const salesSec = $('#chSales')?.closest('section');
    const topSec = $('#chTop')?.closest('section');
    ['chSales', 'chOrders', 'chPay', 'chTop'].forEach((id) => { if (!(id === 'chPay' ? d.payment_mix : id === 'chTop' ? d.top_products : d.series).length) $('#' + id).parentElement.innerHTML = '<p class="h-full flex items-center justify-center text-xs text-gray-400">No data for this period</p>'; });
    if (salesSec && d.series.length) salesSec.insertAdjacentHTML('beforeend', tableView(['Period', 'All orders', 'Delivered sales'], d.series.map((x, i) => [labels[i], inr(x.order_value), inr(x.delivered_sales)])));
    if (topSec && d.top_products.length) topSec.insertAdjacentHTML('beforeend', tableView(['Dish', 'Units', 'Revenue'], d.top_products.map((x) => [esc(x.name), num(x.qty), inr(x.revenue)])));
    A.onNewOrders = () => { if (A.state.page === 'dashboard') A.route(); };
    return () => { destroyCharts(); A.onNewOrders = null; };
  },
};
const num0 = (n) => A.num(n); const inr0 = (n) => A.inr(n);
const payTable = (mix) => (mix.length ? `<table class="w-full text-xs text-left"><thead><tr class="text-gray-500"><th class="py-1">Method</th><th class="text-right">Orders</th><th class="text-right">Value</th><th class="text-right">Collected</th></tr></thead><tbody>${mix.map((m) => `<tr class="border-t border-bhookzy-border/60"><td class="py-1.5 font-bold">${esc(A.PAY[m.method] || m.method)}</td><td class="text-right">${num0(m.orders)}</td><td class="text-right">${inr0(m.value)}</td><td class="text-right">${inr0(m.collected)}</td></tr>`).join('')}</tbody></table>` : A.empty('💳', 'No orders yet'));
A.actions.gran = (el) => { A.state.f.gran = el.dataset.v; A.store.set('bkz_admin_filters', A.state.f); A.route(); };

/* ---------------- Sales & Reports ---------------- */
A.pages.reports = {
  async render(root) {
    const f = A.state.f; const bar0 = await A.filterBar(); const d = await A.api('/reports/sales?' + qs(f)); const s = d.summary;
    const ex = (type, fmt, label) => `<a href="/api/admin/reports/export?${qs(f, { type, format: fmt })}" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border hover:border-bhookzy-orange text-xs font-extrabold" download>${label}</a>`;
    const rows = [['Orders placed', num0(s.orders_total), ''], ['All orders placed (value)', inr0(s.gross_order_value), 'Includes pending & cancelled'], ['Pending value', inr0(s.pending_value), 'Awaiting confirmation'], ['In-progress value', inr0(s.in_progress_value), 'Confirmed → out for delivery'], ['Confirmed value', inr0(s.confirmed_value), 'In progress + delivered'],
      ['Delivered sales', inr0(s.delivered_sales), `${num0(s.delivered_orders)} orders`], ['− Coupon discounts (delivered)', inr0(s.delivered_coupon_discounts), ''], ['− Delivery charges (delivered)', inr0(s.delivered_delivery_charges), 'Collected from customers, not item sales'], ['Net sales', inr0(s.net_sales), 'Dishes after discounts, excl. delivery'],
      ['Cancelled value', inr0(s.cancelled_value), `${num0(s.cancelled_orders)} orders — not in sales`], ['Collected (marked paid)', inr0(s.collected_revenue), `Cash ${inr0(s.cod_collected)} • UPI/online ${inr0(s.online_collected)}`], ['Outstanding', inr0(s.outstanding), 'Delivered, not marked paid'], ['Estimated margin', inr0(s.est_margin), 'Not profit — see definitions']];
    root.innerHTML = `${bar0}<p class="text-xs text-gray-500 mb-3">Period: <strong>${esc(d.range.label)}</strong> (${esc(d.range.from)} → ${esc(d.range.to)})</p>
      <div class="flex flex-wrap gap-2 mb-4"><span class="text-xs font-bold text-gray-500 self-center">Download:</span>${ex('orders', 'csv', '⬇ Orders (CSV)')}${ex('orders', 'xlsx', '⬇ Orders (Excel)')}${ex('sales', 'csv', '⬇ Daily sales (CSV)')}${ex('sales', 'xlsx', '⬇ Daily sales (Excel)')}${ex('items', 'csv', '⬇ Dish sales (CSV)')}${ex('items', 'xlsx', '⬇ Dish sales (Excel)')}</div>
      <div class="grid lg:grid-cols-2 gap-3 mb-3">${A.card('Summary — each line is a separate metric', `<table class="w-full text-sm"><tbody>${rows.map(([l, v, n]) => `<tr class="border-t border-bhookzy-border/60 first:border-0"><td class="py-2 pr-2"><span class="font-bold">${l}</span>${n ? `<span class="block text-[11px] text-gray-500">${n}</span>` : ''}</td><td class="text-right font-extrabold">${v}</td></tr>`).join('')}</tbody></table>`)}
      ${A.card('Payment methods', payTable(d.payment_mix))}</div>
      ${A.card('Day by day', d.daily.length ? `<div class="overflow-x-auto"><table class="w-full text-xs text-left whitespace-nowrap"><thead><tr class="text-gray-500"><th class="py-1">Date</th><th class="text-right">Orders</th><th class="text-right">All orders ₹</th><th class="text-right">Delivered</th><th class="text-right">Delivered sales</th><th class="text-right">Cancelled ₹</th><th class="text-right">Coupons</th><th class="text-right">Collected</th><th class="text-right">Outstanding</th></tr></thead><tbody>${d.daily.map((r) => `<tr class="border-t border-bhookzy-border/60"><td class="py-1.5 font-bold">${esc(r.date)}</td><td class="text-right">${num0(r.orders)}</td><td class="text-right">${inr0(r.gross_order_value)}</td><td class="text-right">${num0(r.delivered_orders)}</td><td class="text-right font-bold">${inr0(r.delivered_sales)}</td><td class="text-right">${inr0(r.cancelled_value)}</td><td class="text-right">${inr0(r.coupon_discounts)}</td><td class="text-right">${inr0(r.collected)}</td><td class="text-right">${inr0(r.outstanding)}</td></tr>`).join('')}</tbody></table></div>` : A.empty('📭', 'No orders in this period'))}
      <div class="grid lg:grid-cols-2 gap-3 my-3">${A.card('By restaurant', d.by_restaurant.length ? `<table class="w-full text-xs text-left"><thead><tr class="text-gray-500"><th class="py-1">Restaurant</th><th class="text-right">Orders</th><th class="text-right">Delivered sales</th><th class="text-right">Est. margin</th></tr></thead><tbody>${d.by_restaurant.map((r) => `<tr class="border-t border-bhookzy-border/60"><td class="py-1.5 font-bold">${esc(r.name)}</td><td class="text-right">${num0(r.orders)}</td><td class="text-right">${inr0(r.delivered_sales)}</td><td class="text-right">${inr0(r.est_margin)}</td></tr>`).join('')}</tbody></table>` : A.empty('🏪', 'No data'))}
      ${A.card('Best-selling dishes', d.top_products.length ? `<table class="w-full text-xs text-left"><thead><tr class="text-gray-500"><th class="py-1">Dish</th><th class="text-right">Units</th><th class="text-right">Revenue</th></tr></thead><tbody>${d.top_products.map((r) => `<tr class="border-t border-bhookzy-border/60"><td class="py-1.5 font-bold">${esc(r.name)}</td><td class="text-right">${num0(r.qty)}</td><td class="text-right">${inr0(r.revenue)}</td></tr>`).join('')}</tbody></table>` : A.empty('🍽️', 'No dishes sold yet'))}</div>${A.DEFS}`;
  },
};
