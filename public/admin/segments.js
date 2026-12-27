/* Super Admin — Dedicated Veg, Non-Veg & Local/Street Food Profit + Control Centers (Zero-Lag Cached UI) */
'use strict';
(function () {
  const esc = A.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(Number(n || 0) % 1) > 0.001 ? 2 : 0,
    maximumFractionDigits: 2,
  });

  const SEG_META = {
    veg: {
      title: '🌿 Veg World — Control & Profit',
      short: '🌿 Veg',
      route: 'vegWorld',
      grad: 'from-emerald-800 to-teal-700',
      badgeTone: 'green',
      desc: 'Track Pure-Veg sales, margins & platform profit, toggle veg kitchens, update dish stock & prices.',
    },
    nonveg: {
      title: '🍗 Non-Veg World — Control & Profit',
      short: '🍗 Non-Veg',
      route: 'nonvegWorld',
      grad: 'from-rose-800 to-bhookzy-crimson',
      badgeTone: 'red',
      desc: 'Monitor Non-Veg profit & top dishes, enable/disable Non-Veg world on the site, toggle kitchens & prices.',
    },
    local: {
      title: '🛒 Local / Street Food — Control & Profit',
      short: '🛒 Local / Street',
      route: 'localWorld',
      grad: 'from-amber-700 to-orange-600',
      badgeTone: 'orange',
      desc: 'Control street stalls & local food carts (Morabadi, Lalpur, etc.), delivery areas, stock, prices & profits.',
    },
  };

  const ST = { seg: 'veg', range: 'today', tab: 'stores', q: '', cache: new Map() };

  async function renderSegment(seg, root, { force = false } = {}) {
    ST.seg = seg;
    const key = `${seg}:${ST.range}`;
    const hit = ST.cache.get(key);
    if (hit && !force && Date.now() - hit.at < 20_000) {
      paintSegment(root, hit.data);
      return;
    }
    const data = await A.api(`/segments/${seg}?range=${encodeURIComponent(ST.range)}`);
    ST.cache.set(key, { at: Date.now(), data });
    paintSegment(root, data);
  }

  function curData() {
    const hit = ST.cache.get(`${ST.seg}:${ST.range}`);
    return hit ? hit.data : null;
  }

  function paintTabOnly() {
    const d = curData();
    const box = $('#segTabPanel');
    if (!d || !box) return;
    $$('[data-act="seg-tab"]').forEach((btn) => {
      const active = btn.dataset.tab === ST.tab;
      btn.className = `px-3.5 py-2 rounded-xl font-extrabold ${active ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'bg-white border border-bhookzy-border text-gray-700'}`;
    });
    const qLower = ST.q.toLowerCase();
    const filteredDishes = (d.dishes || []).filter((x) => !qLower || x.name.toLowerCase().includes(qLower) || (x.restaurant_name || '').toLowerCase().includes(qLower));
    box.innerHTML = ST.tab === 'stores' ? renderStoresTab(d.restaurants || [], d.segment)
      : ST.tab === 'dishes' ? renderDishesTab(filteredDishes)
      : ST.tab === 'zones' ? renderZonesTab(d.zones || [])
      : renderOrdersTab(d.orders || [], d.top_dishes || []);
  }

  function paintSegment(root, d) {
    const seg = d.segment;
    const meta = SEG_META[seg] || SEG_META.veg;
    const m = d.metrics || {};
    const p = m.period || {};
    const td = m.today || {};
    const lf = m.lifetime || {};
    const comp = d.comparison || {};
    const sc = (d.controls && d.controls.site_controls) || {};
    const br = (d.controls && d.controls.branding) || {};

    const switcher = ['veg', 'nonveg', 'local'].map((k) => {
      const sm = SEG_META[k];
      const active = k === seg;
      return `<a href="#/${sm.route}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition ${active ? 'bg-white text-bhookzy-charcoal shadow' : 'bg-white/15 text-white hover:bg-white/25'}">${sm.short}</a>`;
    }).join('');

    const compCards = ['veg', 'nonveg', 'local'].map((k) => {
      const sm = SEG_META[k];
      const c = comp[k] || {};
      const active = k === seg;
      return `
        <a href="#/${sm.route}" class="block rounded-2xl border p-3.5 transition ${active ? 'bg-white border-bhookzy-orange ring-2 ring-bhookzy-orange/25 shadow-sm' : 'bg-white/75 border-bhookzy-border hover:border-bhookzy-orange'}">
          <div class="flex items-center justify-between gap-2">
            <span class="font-display font-extrabold text-sm">${sm.short}</span>
            ${A.badge(`${c.delivered_orders || 0} deliv.`, sm.badgeTone)}
          </div>
          <div class="grid grid-cols-2 gap-2 mt-2.5 text-xs">
            <div><span class="text-[10px] text-gray-500 block uppercase font-bold">Sales</span><strong class="text-sm">${inr2(c.delivered_sales)}</strong></div>
            <div><span class="text-[10px] text-gray-500 block uppercase font-bold">Platform Profit</span><strong class="text-sm text-emerald-700">${inr2(c.platform_profit)}</strong></div>
          </div>
        </a>
      `;
    }).join('');

    root.innerHTML = `
      <div class="space-y-5">
        <section class="rounded-3xl bg-gradient-to-r ${meta.grad} text-white p-5 sm:p-6 shadow-lg space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="font-display text-xl sm:text-2xl font-extrabold">${meta.title}</h2>
              <p class="text-xs text-white/85 mt-0.5">${meta.desc}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">${switcher}</div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div class="text-xs text-white/90">Period: <strong>${esc(d.range?.label || 'Today')}</strong> (${esc(d.range?.from || '')}${d.range?.from !== d.range?.to ? ` → ${esc(d.range?.to)}` : ''})</div>
            <div class="flex flex-wrap items-center gap-2">
              <div class="flex rounded-xl bg-black/20 p-1 text-xs font-bold">
                ${[['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', '7 Days'], ['last30', '30 Days'], ['this_month', 'This Month']].map(([v, lbl]) => `
                  <button type="button" data-act="seg-range" data-v="${v}" class="px-2.5 py-1 rounded-lg ${ST.range === v ? 'bg-white text-bhookzy-charcoal' : 'text-white/85 hover:text-white'}">${lbl}</button>
                `).join('')}
              </div>
              <button type="button" data-act="seg-refresh" class="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold" title="Refresh data">↻</button>
            </div>
          </div>
        </section>

        <div class="grid sm:grid-cols-3 gap-3">${compCards}</div>

        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-gray-500 uppercase">Delivered Orders</div><div class="text-xl font-extrabold mt-0.5">${p.delivered_orders || 0}</div><div class="text-[10px] text-gray-500">${p.orders_total || 0} total • ${p.active_orders || 0} active</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-gray-500 uppercase">Delivered Sales</div><div class="text-xl font-extrabold mt-0.5">${inr2(p.delivered_sales)}</div><div class="text-[10px] text-gray-500">Avg ${inr2(p.avg_order_value)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-blue-700 uppercase">Net Food Sales</div><div class="text-xl font-extrabold text-blue-700 mt-0.5">${inr2(p.net_sales)}</div><div class="text-[10px] text-gray-500">Cost ${inr2(p.est_ingredient_cost)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-emerald-700 uppercase">Gross Margin</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${inr2(p.gross_profit)}</div><div class="text-[10px] text-gray-500">Net − food cost</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-purple-700 uppercase">Platform Profit</div><div class="text-xl font-extrabold text-purple-700 mt-0.5">${inr2(p.platform_profit)}</div><div class="text-[10px] text-gray-500">Kitchen ${inr2(p.kitchen_commission_profit)} + Deliv ${inr2(p.delivery_company_profit)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-amber-700 uppercase">Today Profit</div><div class="text-xl font-extrabold text-amber-600 mt-0.5">${inr2(td.platform_profit)}</div><div class="text-[10px] text-gray-500">Sales ${inr2(td.delivered_sales)}</div></div>
          <div class="bg-white rounded-2xl border border-bhookzy-border p-3.5"><div class="text-[10px] font-bold text-bhookzy-charcoal uppercase">Lifetime Profit</div><div class="text-xl font-extrabold mt-0.5">${inr2(lf.platform_profit)}</div><div class="text-[10px] text-gray-500">${lf.delivered_orders || 0} deliv · ${inr2(lf.delivered_sales)}</div></div>
        </div>

        <form data-submit="seg-controls" class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-display font-extrabold text-sm text-bhookzy-charcoal">🎛️ Live Storefront Controls (${meta.short})</h3>
            <button type="submit" class="px-4 py-1.5 rounded-xl bg-bhookzy-charcoal text-amber-300 text-xs font-extrabold">Save Controls ✓</button>
          </div>
          <div class="grid sm:grid-cols-3 gap-3 text-xs items-center">
            ${seg === 'veg' ? `
              ${A.select('Default Landing Food Mode', 'default_world', [['veg', '🌿 Veg World First'], ['nonveg', '🍗 Non-Veg World First']], sc.default_world || 'veg')}
              <div class="pt-4">${A.check('Show Pure-Veg / Onion-Garlic Filter', 'show_pure_veg_filter', sc.show_pure_veg_filter !== false)}</div>
              ${A.field('Veg Hero Headline', 'hero_title', br.hero_title || 'Delicious Veg Food Delivered to You')}
            ` : ''}
            ${seg === 'nonveg' ? `
              <div class="pt-4">${A.check('Enable Non-Veg World on Website', 'enable_nonveg_world', sc.enable_nonveg_world !== false)}</div>
              ${A.select('Default Landing Food Mode', 'default_world', [['veg', '🌿 Veg World First'], ['nonveg', '🍗 Non-Veg World First']], sc.default_world || 'veg')}
              ${A.field('Non-Veg Hero Headline', 'nonveg_hero_title', br.nonveg_hero_title || 'Delicious Non-Veg Food Delivered to You')}
            ` : ''}
            ${seg === 'local' ? `
              <div class="pt-4">${A.check('Show Local / Street Food Section on Website', 'show_local_food_section', sc.show_local_food_section !== false)}</div>
              <div class="pt-4">${A.check('Show Dishes Grid on Home Page', 'home_show_dishes', !!sc.home_show_dishes)}</div>
              <div class="text-[11px] text-gray-500 pt-2">Manage street stalls, Morabadi &amp; Ranchi delivery zones, and quick item prices below.</div>
            ` : ''}
          </div>
        </form>

        <div class="flex flex-wrap gap-1.5 text-xs">
          ${[
            ['stores', `🏪 Kitchens / Stalls (${(d.restaurants || []).length})`],
            ['dishes', `🍽️ Dishes & Quick Pricing (${(d.dishes || []).length})`],
            ...(seg === 'local' ? [['zones', `📍 Ranchi Areas (${(d.zones || []).length})`]] : []),
            ['orders', `🧾 Orders & Top Dishes (${(d.orders || []).length})`],
          ].map(([k, lbl]) => `
            <button type="button" data-act="seg-tab" data-tab="${k}" class="px-3.5 py-2 rounded-xl font-extrabold ${ST.tab === k ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'bg-white border border-bhookzy-border text-gray-700'}">${lbl}</button>
          `).join('')}
        </div>

        <div id="segTabPanel"></div>
      </div>
    `;
    paintTabOnly();
  }

  function renderStoresTab(rows, seg) {
    if (!rows.length) {
      return A.card('', A.empty('🏪', seg === 'local' ? 'No street stalls or local outlets found yet.' : 'No kitchens found in this segment.'));
    }
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 overflow-x-auto text-xs">
        <table class="w-full text-left">
          <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
            <tr>
              <th class="py-2 pr-3">Kitchen / Stall</th>
              <th class="py-2 pr-3">Type &amp; Area</th>
              <th class="py-2 pr-3">Period Sales</th>
              <th class="py-2 pr-3">Gross Profit</th>
              <th class="py-2 pr-3">Ordering</th>
              <th class="py-2 pr-3">Delivery</th>
              <th class="py-2 pr-3">Active</th>
              <th class="py-2 text-right">Menu</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-bhookzy-border">
            ${rows.map((r) => `
              <tr class="hover:bg-[#FAF8F5]">
                <td class="py-2.5 pr-3">
                  <div class="font-extrabold text-gray-900">${esc(r.name)}</div>
                  <div class="text-[11px] text-gray-500">${r.active_dishes}/${r.total_dishes} dishes · ${esc(r.phone || '')}</div>
                </td>
                <td class="py-2.5 pr-3">
                  <div>${A.badge(r.vendor_type === 'restaurant' ? 'Restaurant' : r.vendor_type.replace(/_/g, ' '), r.vendor_type === 'restaurant' ? 'blue' : 'orange')} ${A.badge(r.food_scope, r.food_scope === 'non_veg' ? 'red' : 'green')}</div>
                  <div class="text-[11px] text-gray-500 mt-0.5">📍 ${esc(r.area || 'Ranchi')}</div>
                </td>
                <td class="py-2.5 pr-3 font-bold">${inr2(r.period_sales)} <span class="text-gray-400 font-normal">(${r.period_delivered})</span></td>
                <td class="py-2.5 pr-3 font-extrabold text-emerald-700">${inr2(r.period_gross_profit)}</td>
                <td class="py-2.5 pr-3">
                  <button type="button" data-act="seg-rest-toggle" data-id="${r.id}" data-field="online_ordering_enabled" data-val="${r.online_ordering_enabled ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${r.online_ordering_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">
                    ${r.online_ordering_enabled ? 'Open ✓' : 'Paused'}
                  </button>
                </td>
                <td class="py-2.5 pr-3">
                  <button type="button" data-act="seg-rest-toggle" data-id="${r.id}" data-field="delivery_available" data-val="${r.delivery_available ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${r.delivery_available ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-600'}">
                    ${r.delivery_available ? 'Deliv. ON' : 'Deliv. OFF'}
                  </button>
                </td>
                <td class="py-2.5 pr-3">
                  <button type="button" data-act="seg-rest-toggle" data-id="${r.id}" data-field="is_active" data-val="${r.is_active ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${r.is_active ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-gray-200 text-gray-600'}">
                    ${r.is_active ? 'Visible' : 'Hidden'}
                  </button>
                </td>
                <td class="py-2.5 text-right whitespace-nowrap">
                  <a href="#/menu?restaurant_id=${r.id}" class="px-2.5 py-1 rounded-lg bg-white border border-bhookzy-border font-bold text-gray-700 hover:border-bhookzy-orange">Manage Dishes ↗</a>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderDishesTab(rows) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-3 text-xs">
        <form data-submit="seg-dish-search" class="flex flex-wrap gap-2 items-center justify-between">
          <div class="font-bold text-gray-600">Toggle Stock, Visibility or update base price instantaneously across the live website:</div>
          <div class="flex gap-1.5">
            <input name="q" data-change="seg-dish-q" data-on="input" value="${esc(ST.q)}" placeholder="Filter dish or kitchen…" class="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-semibold">
            <button type="submit" class="px-3 py-1.5 rounded-xl bg-bhookzy-charcoal text-white font-bold">Filter</button>
          </div>
        </form>
        ${!rows.length ? '<div class="py-8 text-center text-gray-500">No dishes match your filter.</div>' : `
          <div class="overflow-x-auto">
            <table class="w-full text-left">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr>
                  <th class="py-2 pr-3">Dish &amp; Kitchen</th>
                  <th class="py-2 pr-3">Sold</th>
                  <th class="py-2 pr-3">Stock</th>
                  <th class="py-2 pr-3">Active</th>
                  <th class="py-2 text-right">Quick Price (Default Variant)</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${rows.map((p) => `
                  <tr class="hover:bg-[#FAF8F5]">
                    <td class="py-2.5 pr-3">
                      <div class="font-extrabold text-gray-900">${esc(p.name)}</div>
                      <div class="text-[11px] text-gray-500">${esc(p.restaurant_name)} · ${esc(p.category_name || '')}</div>
                    </td>
                    <td class="py-2.5 pr-3 font-bold">${p.period_qty || 0}</td>
                    <td class="py-2.5 pr-3">
                      <button type="button" data-act="seg-dish-quick" data-id="${p.id}" data-field="in_stock" data-val="${p.in_stock ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${p.in_stock ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">
                        ${p.in_stock ? 'In Stock ✓' : 'Out of Stock'}
                      </button>
                    </td>
                    <td class="py-2.5 pr-3">
                      <button type="button" data-act="seg-dish-quick" data-id="${p.id}" data-field="is_active" data-val="${p.is_active ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${p.is_active ? 'bg-bhookzy-charcoal text-amber-300' : 'bg-gray-200 text-gray-600'}">
                        ${p.is_active ? 'Active' : 'Hidden'}
                      </button>
                    </td>
                    <td class="py-2.5 text-right whitespace-nowrap">
                      ${p.default_variant_id ? `
                        <form data-submit="seg-variant-price" data-vid="${p.default_variant_id}" data-pid="${p.id}" class="inline-flex items-center gap-1.5">
                          <span class="text-[10.5px] text-gray-500">${esc(p.default_variant_label || '')}: ₹</span>
                          <input name="price" type="number" min="1" max="100000" value="${p.price}" class="w-20 px-2 py-1 rounded-lg bg-[#FAF8F5] border border-bhookzy-border font-extrabold text-xs">
                          <button type="submit" class="px-2.5 py-1 rounded-lg bg-bhookzy-orange text-white font-extrabold text-[11px]">Save</button>
                        </form>
                      ` : '—'}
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

  function renderZonesTab(zones) {
    return `
      <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-3 text-xs">
        <div>
          <h3 class="font-display font-extrabold text-sm">Ranchi Local Delivery Areas &amp; Fees</h3>
          <p class="text-[11px] text-gray-500">Toggle localities active/inactive or adjust delivery charge &amp; free-delivery threshold live.</p>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left">
            <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
              <tr><th class="py-2 pr-3">Locality</th><th class="py-2 pr-3">Status</th><th class="py-2">Update Delivery Fee / Free Above</th></tr>
            </thead>
            <tbody class="divide-y divide-bhookzy-border">
              ${zones.map((z) => `
                <tr class="hover:bg-[#FAF8F5]">
                  <td class="py-2.5 pr-3">
                    <div class="font-extrabold">${esc(z.short_name || z.name)}</div>
                    <div class="text-[11px] text-gray-500">${esc(z.name)}</div>
                  </td>
                  <td class="py-2.5 pr-3">
                    <button type="button" data-act="seg-zone-toggle" data-id="${z.id}" data-val="${z.is_active ? '0' : '1'}" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px] ${z.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">
                      ${z.is_active ? 'Active ✓' : 'Disabled'}
                    </button>
                  </td>
                  <td class="py-2.5">
                    <form data-submit="seg-zone-fee" data-id="${z.id}" class="inline-flex flex-wrap items-center gap-1.5">
                      <span class="text-[11px] text-gray-500">Fee ₹</span>
                      <input name="delivery_charge" type="number" min="0" value="${z.delivery_charge}" class="w-16 px-2 py-1 rounded-lg bg-[#FAF8F5] border border-bhookzy-border font-bold">
                      <span class="text-[11px] text-gray-500">Free ≥ ₹</span>
                      <input name="free_delivery_threshold" type="number" min="0" value="${z.free_delivery_threshold}" class="w-20 px-2 py-1 rounded-lg bg-[#FAF8F5] border border-bhookzy-border font-bold">
                      <button type="submit" class="px-2.5 py-1 rounded-lg bg-bhookzy-charcoal text-amber-300 font-extrabold text-[11px]">Update</button>
                    </form>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderOrdersTab(orders, topDishes) {
    return `
      <div class="grid lg:grid-cols-3 gap-4 text-xs">
        <div class="bg-white rounded-2xl border border-bhookzy-border p-4 space-y-2.5">
          <h3 class="font-display font-extrabold text-sm">Top Selling Dishes (Period)</h3>
          ${!topDishes.length ? '<div class="py-6 text-center text-gray-500">No dish sales recorded in this period yet.</div>' : `
            <div class="divide-y divide-bhookzy-border">
              ${topDishes.map((x, idx) => `
                <div class="py-2 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="font-extrabold truncate">${idx + 1}. ${esc(x.name)}</div>
                    <div class="text-[11px] text-gray-500 truncate">${esc(x.restaurant_name || '')}</div>
                  </div>
                  <div class="text-right shrink-0">
                    <div class="font-extrabold text-emerald-700">${inr2(x.revenue)}</div>
                    <div class="text-[10px] text-gray-500">${x.qty} sold</div>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
        <div class="lg:col-span-2 bg-white rounded-2xl border border-bhookzy-border p-4 space-y-2.5 overflow-x-auto">
          <h3 class="font-display font-extrabold text-sm">Recent Orders in Segment (${orders.length})</h3>
          ${!orders.length ? '<div class="py-6 text-center text-gray-500">No orders in this segment yet.</div>' : `
            <table class="w-full text-left">
              <thead class="text-[11px] uppercase text-gray-500 border-b border-bhookzy-border">
                <tr><th class="py-2 pr-3">Order</th><th class="py-2 pr-3">Kitchen &amp; Customer</th><th class="py-2 pr-3">Status</th><th class="py-2 pr-3">Total</th><th class="py-2">Margin</th></tr>
              </thead>
              <tbody class="divide-y divide-bhookzy-border">
                ${orders.map((o) => {
                  const margin = (o.subtotal || 0) - (o.coupon_discount || 0) - (o.est_ingredient_cost || 0);
                  return `
                    <tr class="hover:bg-[#FAF8F5]">
                      <td class="py-2 pr-3"><a href="#/orders?open=${o.id}" class="font-extrabold text-bhookzy-crimson hover:underline">${esc(o.order_code)}</a><div class="text-[10px] text-gray-500">${A.dt(o.created_at)}</div></td>
                      <td class="py-2 pr-3"><div class="font-bold">${esc(o.restaurant_name || '')}</div><div class="text-[11px] text-gray-500">${esc(o.customer_name)}</div></td>
                      <td class="py-2 pr-3">${A.statusBadge(o.status)}</td>
                      <td class="py-2 pr-3 font-extrabold">${inr2(o.total)}</td>
                      <td class="py-2 font-bold ${margin >= 0 ? 'text-emerald-700' : 'text-rose-600'}">${inr2(margin)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          `}
        </div>
      </div>
    `;
  }

  A.actions['seg-range'] = (el) => { ST.range = el.dataset.v; renderSegment(ST.seg, $('#pageRoot')); };
  A.actions['seg-refresh'] = () => renderSegment(ST.seg, $('#pageRoot'), { force: true });
  A.actions['seg-tab'] = (el) => { ST.tab = el.dataset.tab; paintTabOnly(); };
  A.changes['seg-dish-q'] = A.debounce((el) => { ST.q = (el.value || '').trim(); paintTabOnly(); }, 120);
  A.submits['seg-dish-search'] = (f) => { ST.q = (A.formData(f).q || '').trim(); paintTabOnly(); };

  A.actions['seg-rest-toggle'] = async (el) => {
    const rid = Number(el.dataset.id); const field = el.dataset.field; const val = el.dataset.val === '1';
    try {
      await A.api(`/segments/restaurant/${rid}/toggle`, { method: 'PATCH', body: { [field]: val } });
      const d = curData();
      if (d && d.restaurants) {
        const row = d.restaurants.find((x) => Number(x.id) === rid);
        if (row) row[field] = val;
      }
      A.toast('Store status updated on live website ✓');
      paintTabOnly();
    } catch (e) { A.fail(e); }
  };

  A.actions['seg-dish-quick'] = async (el) => {
    const pid = Number(el.dataset.id); const field = el.dataset.field; const val = el.dataset.val === '1';
    try {
      await A.api(`/menu/products/${pid}/quick`, { method: 'PATCH', body: { [field]: val } });
      const d = curData();
      if (d && d.dishes) {
        const row = d.dishes.find((x) => Number(x.id) === pid);
        if (row) row[field] = val;
      }
      A.toast('Dish updated live ✓');
      paintTabOnly();
    } catch (e) { A.fail(e); }
  };

  A.submits['seg-variant-price'] = async (f) => {
    const dForm = A.formData(f);
    const nextPrice = Number(dForm.price);
    const pid = Number(f.dataset.pid);
    try {
      await A.api(`/segments/variant/${f.dataset.vid}/price`, { method: 'PATCH', body: { price: nextPrice } });
      const d = curData();
      if (d && d.dishes) {
        const row = d.dishes.find((x) => Number(x.id) === pid);
        if (row) row.price = nextPrice;
      }
      A.toast('Dish price updated live ✓');
    } catch (e) { A.fail(e); }
  };

  A.actions['seg-zone-toggle'] = async (el) => {
    const zid = Number(el.dataset.id); const val = el.dataset.val === '1';
    try {
      await A.api(`/segments/zone/${zid}/toggle`, { method: 'PATCH', body: { is_active: val } });
      const d = curData();
      if (d && d.zones) {
        const z = d.zones.find((x) => Number(x.id) === zid);
        if (z) z.is_active = val;
      }
      A.toast('Delivery area updated ✓');
      paintTabOnly();
    } catch (e) { A.fail(e); }
  };

  A.submits['seg-zone-fee'] = async (f) => {
    const dForm = A.formData(f);
    const zid = Number(f.dataset.id);
    const charge = Number(dForm.delivery_charge);
    const threshold = Number(dForm.free_delivery_threshold);
    try {
      await A.api(`/segments/zone/${zid}/toggle`, {
        method: 'PATCH',
        body: { delivery_charge: charge, free_delivery_threshold: threshold },
      });
      const d = curData();
      if (d && d.zones) {
        const z = d.zones.find((x) => Number(x.id) === zid);
        if (z) { z.delivery_charge = charge; z.free_delivery_threshold = threshold; }
      }
      A.toast('Zone delivery pricing updated ✓');
    } catch (e) { A.fail(e); }
  };

  A.submits['seg-controls'] = async (f) => {
    try {
      await A.api('/segments/controls', { method: 'PATCH', body: A.formData(f) });
      ST.cache.delete(`${ST.seg}:${ST.range}`);
      A.toast('Live storefront controls updated ✓');
    } catch (e) { A.fail(e); }
  };

  A.pages.vegWorld = { render: (root) => { ST.tab = 'stores'; return renderSegment('veg', root); } };
  A.pages.nonvegWorld = { render: (root) => { ST.tab = 'stores'; return renderSegment('nonveg', root); } };
  A.pages.localWorld = { render: (root) => { ST.tab = 'stores'; return renderSegment('local', root); } };
})();
