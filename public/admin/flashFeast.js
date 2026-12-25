/* Bhookzy admin — FLASH FEAST: Smart Cancelled Order to Hot Deal Management. Strict CSP (no inline handlers). */
'use strict';
(() => {
  const esc = A.esc;
  const inr = A.inr;
  const num = A.num;

  const DEAL_BADGE = {
    PENDING_APPROVAL: ['Pending Approval', 'amber'],
    APPROVED: ['Approved', 'blue'],
    ACTIVE: ['Active Live', 'green'],
    SOLD_OUT: ['Sold Out', 'blue'],
    EXPIRED: ['Expired', 'gray'],
    REJECTED: ['Rejected', 'red'],
    DEACTIVATED: ['Deactivated', 'gray'],
  };

  function dealBadge(s) {
    const [l, t] = DEAL_BADGE[s] || [s, 'gray'];
    return A.badge(l, t);
  }

  function fmtLeft(expIso) {
    if (!expIso) return '—';
    const sec = Math.max(0, Math.floor((new Date(expIso).getTime() - Date.now()) / 1000));
    if (sec <= 0) return 'EXPIRED';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function getState(params = {}) {
    if (!A.state.ff) {
      A.state.ff = { tab: 'deals', q: '', status: '', eligible: '', restaurant_id: '', from: '', to: '', page: 1 };
    }
    if (params.tab) A.state.ff.tab = params.tab;
    return A.state.ff;
  }

  function kpiCard(label, val, sub = '', cls = '') {
    return `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-3.5">
      <div class="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">${label}</div>
      <div class="font-display text-xl sm:text-2xl font-extrabold mt-1 ${cls}">${val}</div>
      ${sub ? `<div class="text-[11px] text-gray-500 mt-0.5">${esc(sub)}</div>` : ''}
    </div>`;
  }

  A.pages.flashFeast = {
    async render(root, params) {
      const st = getState(params);
      const qs = new URLSearchParams(
        Object.entries({
          q: st.q, status: st.status, eligible: st.eligible,
          restaurant_id: st.restaurant_id, from: st.from, to: st.to, page: st.page, page_size: 15,
        }).filter(([, v]) => v !== '' && v != null),
      ).toString();
      const data = await A.api('/flash-feast?' + qs);
      A.state.ffData = data;
      const ov = data.overview || {};
      const s = data.settings || {};

      const headerBanner = `<div class="flex flex-wrap items-center justify-between gap-3 mb-4 bg-gradient-to-r from-bhookzy-charcoal to-[#3B1712] text-white rounded-2xl p-4 shadow-md">
        <div>
          <h2 class="font-display text-base sm:text-lg font-extrabold flex items-center gap-2">🔥 FLASH FEAST — Cancelled Order to Hot Deal Control</h2>
          <p class="text-xs text-amber-200/90 mt-0.5">Reduce food wastage &amp; recover kitchen losses · Status: <strong>${s.enabled ? 'ENABLED' : 'DISABLED'}</strong> · Max Discount: <strong>${s.max_discount_pct}%</strong> · Approval Mode: <strong>${s.require_admin_approval ? 'Admin Approval Required' : 'Direct Restaurant Publish'}</strong></p>
        </div>
        <button type="button" data-act="ff-refresh" class="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-extrabold">↻ Refresh</button>
      </div>`;

      const kpis = `<div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 mb-4">
        ${kpiCard('Cancelled', num(ov.total_cancelled), 'Total tracked')}
        ${kpiCard('Eligible', num(ov.eligible_cancelled), `${num(ov.awaiting_owner)} awaiting`, 'text-orange-600')}
        ${kpiCard('Active Deals', num(ov.active_deals), 'Live to customers', 'text-emerald-700')}
        ${kpiCard('Pending', num(ov.pending_approval), 'Need approval', ov.pending_approval ? 'text-amber-700' : '')}
        ${kpiCard('Sold Out', num(ov.sold_out_deals), '100% claimed')}
        ${kpiCard('Expired', num(ov.expired_deals), 'Auto-closed')}
        ${kpiCard('Food Saved', num(ov.food_saved_qty) + ' qty', `${num(ov.hot_deal_orders)} orders`, 'text-emerald-700')}
        ${kpiCard('Flash Revenue', inr(ov.hot_deal_revenue), 'Recovered sales', 'text-bhookzy-crimson')}
      </div>`;

      const unreadNotifs = (data.notifications || []).filter((n) => !n.is_read).length;
      const tabs = [
        ['deals', `🔥 Hot Deals (${data.hot_deals?.total || 0})`],
        ['cancelled', `✖ Cancelled Orders (${data.cancelled_orders?.total || 0})`],
        ['performance', '🏪 Restaurant Report'],
        ...(A.isOwner() ? [['settings', '⚙️ Controls & Rules']] : []),
        ['alerts', `🔔 Notifications${unreadNotifs ? ` (${unreadNotifs})` : ''}`],
      ];

      const tabBar = `<div class="flex flex-wrap gap-1.5 mb-4">${tabs.map(([k, lbl]) => `
        <button type="button" data-act="ff-tab" data-tab="${k}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold ${
          st.tab === k ? 'bg-bhookzy-charcoal text-amber-300 shadow' : 'bg-white border border-bhookzy-border text-gray-700 hover:border-bhookzy-orange'
        }">${lbl}</button>`).join('')}</div>`;

      const filterBar = ['deals', 'cancelled'].includes(st.tab) ? `<div class="bg-white rounded-2xl border border-bhookzy-border p-3 mb-4 flex flex-wrap items-center gap-2 text-xs">
        <input type="search" data-change="ff-filter" data-on="input" data-key="q" value="${esc(st.q)}" placeholder="Search code, food, kitchen…" class="flex-1 min-w-[170px] px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-semibold">
        <select data-change="ff-filter" data-key="restaurant_id" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
          <option value="">All restaurants</option>
          ${(data.restaurants || []).map((r) => `<option value="${r.id}" ${String(st.restaurant_id) === String(r.id) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
        </select>
        ${st.tab === 'deals' ? `<select data-change="ff-filter" data-key="status" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
          <option value="">All statuses</option>
          ${Object.entries(DEAL_BADGE).map(([v, [l]]) => `<option value="${v}" ${st.status === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>` : `<select data-change="ff-filter" data-key="eligible" class="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
          <option value="">All cancelled</option>
          <option value="1" ${st.eligible === '1' ? 'selected' : ''}>Prepared / Eligible</option>
          <option value="0" ${st.eligible === '0' ? 'selected' : ''}>Not Prepared</option>
        </select>`}
        <input type="date" data-change="ff-filter" data-key="from" value="${esc(st.from)}" aria-label="From date" class="px-2.5 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
        <input type="date" data-change="ff-filter" data-key="to" value="${esc(st.to)}" aria-label="To date" class="px-2.5 py-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border font-bold">
        ${st.q || st.status || st.eligible || st.restaurant_id || st.from || st.to ? '<button type="button" data-act="ff-reset" class="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 font-extrabold">Reset</button>' : ''}
      </div>` : '';

      let body = '';
      if (st.tab === 'deals') {
        const list = data.hot_deals?.items || [];
        body = list.length ? `<div class="space-y-3">${list.map((d) => `
          <div class="bg-white rounded-2xl border ${d.status === 'PENDING_APPROVAL' ? 'border-amber-300 bg-amber-50/20' : d.status === 'ACTIVE' ? 'border-emerald-300' : 'border-bhookzy-border'} p-4 text-xs space-y-2.5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="flex items-start gap-3 min-w-0">
                <img src="${esc(d.food_image || '/logo.jpg')}" alt="" class="w-16 h-16 rounded-xl object-cover border border-bhookzy-border shrink-0">
                <div class="min-w-0 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="font-display font-extrabold text-sm">${esc(d.deal_code)}</span>
                    ${dealBadge(d.status)}
                    <span class="text-[11px] text-gray-500 font-bold">from ${esc(d.original_order_code)} (${esc(d.cancelled_by)} cancel @ ${esc(d.prep_status_at_cancel)})</span>
                  </div>
                  <div class="font-extrabold text-bhookzy-charcoal text-sm">${esc(d.food_name)}</div>
                  <div class="text-gray-600 font-semibold">${esc(d.restaurant_name)} · Orig <span class="line-through">${inr(d.original_price)}</span> → <strong class="text-bhookzy-crimson">${inr(d.discounted_price)}</strong> <span class="text-emerald-700 font-extrabold">(${d.discount_percent}% OFF)</span></div>
                  <div class="text-[11px] text-gray-500">Stock: <strong>${d.available_qty}/${d.initial_qty}</strong> · Claimed Orders: <strong>${d.orders_count}</strong> · Revenue: <strong>${inr(d.revenue)}</strong> · Duration: <strong>${d.duration_hours}h</strong></div>
                </div>
              </div>
              <div class="text-right shrink-0 space-y-1">
                ${d.status === 'ACTIVE' ? `<div class="font-extrabold text-bhookzy-crimson text-sm">⏳ <span data-admin-ff-exp="${esc(d.expires_at)}">${fmtLeft(d.expires_at)}</span></div>` : `<div class="text-[11px] text-gray-400">${A.dt(d.created_at)}</div>`}
                ${d.safety_confirmed ? '<div class="text-[10.5px] font-bold text-emerald-700">✓ Safety Verified</div>' : ''}
              </div>
            </div>
            ${A.isOwner() ? `<div class="flex flex-wrap gap-2 pt-2 border-t border-bhookzy-border/60">
              ${d.status === 'PENDING_APPROVAL' ? `
                ${A.btn('✓ Approve & Go Live', { act: 'ff-admin-review', data: `data-id="${d.id}" data-action="approve"` })}
                ${A.btn('Reject', { act: 'ff-admin-review', kind: 'danger', data: `data-id="${d.id}" data-action="reject"` })}
              ` : ''}
              ${['ACTIVE', 'PENDING_APPROVAL'].includes(d.status) ? A.btn('Deactivate Deal', { act: 'ff-admin-review', kind: 'ghost', data: `data-id="${d.id}" data-action="deactivate"` }) : ''}
            </div>` : ''}
          </div>`).join('')}
          ${A.pager(data.hot_deals.page, data.hot_deals.page_size, data.hot_deals.total, 'ff-page')}</div>`
          : A.card('', A.empty('🔥', 'No Hot Deals match the current filter.'));
      } else if (st.tab === 'cancelled') {
        const list = data.cancelled_orders?.items || [];
        body = list.length ? `<div class="space-y-3">${list.map((co) => {
          const items = Array.isArray(co.items_snapshot) ? co.items_snapshot : [];
          const summary = items.map((i) => `${i.qty}× ${i.product_name} (${inr(i.unit_price)})`).join(', ');
          const pending = co.is_eligible_hot_deal && co.owner_decision === 'PENDING';
          return `<div class="bg-white rounded-2xl border ${pending ? 'border-orange-300 bg-orange-50/20' : 'border-bhookzy-border'} p-4 text-xs space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-display font-extrabold text-sm">${esc(co.order_code)}</span>
                ${co.is_eligible_hot_deal ? A.badge('Prepared · Eligible', 'green') : A.badge('Not Prepared', 'gray')}
                ${A.badge(`Cancelled by ${co.cancelled_by}`, 'blue')}
                ${A.badge(`Stage: ${String(co.prep_status_at_cancel).replace(/_/g, ' ')}`, 'orange')}
              </div>
              <span class="text-gray-500 font-semibold">${A.dt(co.cancelled_at)}</span>
            </div>
            <div class="font-bold text-bhookzy-charcoal">${esc(co.restaurant_name)} · Qty ${co.total_qty} · Orig ${inr(co.original_total)}</div>
            <div class="text-gray-700">${esc(summary)}</div>
            ${co.cancel_reason ? `<div class="text-rose-700 font-semibold">Reason: ${esc(co.cancel_reason)}</div>` : ''}
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-bhookzy-border/60">
              <span>Owner Decision: <strong>${esc(co.owner_decision)}</strong>${co.linked_deal_code ? ` · Deal ${esc(co.linked_deal_code)} (${esc(co.linked_deal_status)})` : ''}</span>
              ${A.isOwner() && pending ? `<div class="flex gap-2">
                ${A.btn('🔥 Publish Hot Deal', { act: 'ff-admin-publish', data: `data-id="${co.id}"` })}
                ${A.btn('Decline', { act: 'ff-admin-decline', kind: 'ghost', data: `data-id="${co.id}"` })}
              </div>` : ''}
            </div>
          </div>`;
        }).join('')}
        ${A.pager(data.cancelled_orders.page, data.cancelled_orders.page_size, data.cancelled_orders.total, 'ff-page')}</div>`
          : A.card('', A.empty('✖', 'No cancelled orders match the current filter.'));
      } else if (st.tab === 'performance') {
        const rows = data.by_restaurant || [];
        body = A.card('Restaurant-Wise Flash Feast Performance', rows.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
          <thead class="border-b border-bhookzy-border text-[11px] uppercase text-gray-500"><tr>
            <th class="py-2 pr-3">Restaurant</th><th class="py-2 pr-3">Cancelled</th><th class="py-2 pr-3">Eligible</th>
            <th class="py-2 pr-3">Deals</th><th class="py-2 pr-3">Active</th><th class="py-2 pr-3">Sold Out</th>
            <th class="py-2 pr-3">Food Saved</th><th class="py-2 text-right">Flash Revenue</th>
          </tr></thead>
          <tbody class="divide-y divide-bhookzy-border/60">${rows.map((r) => `<tr>
            <td class="py-2.5 pr-3 font-extrabold">${esc(r.restaurant_name)}</td>
            <td class="py-2.5 pr-3">${num(r.cancelled_count)}</td>
            <td class="py-2.5 pr-3">${num(r.eligible_count)}</td>
            <td class="py-2.5 pr-3">${num(r.deals_created)}</td>
            <td class="py-2.5 pr-3 font-bold text-emerald-700">${num(r.active_deals)}</td>
            <td class="py-2.5 pr-3">${num(r.sold_out_deals)}</td>
            <td class="py-2.5 pr-3 font-bold">${num(r.portions_saved)} qty</td>
            <td class="py-2.5 text-right font-extrabold text-bhookzy-crimson">${inr(r.revenue)}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : A.empty('🏪', 'No restaurants found.'));
      } else if (st.tab === 'settings') {
        const durs = Array.isArray(s.allowed_durations) ? s.allowed_durations.map(Number) : [1, 2];
        body = A.card('Flash Feast Global Controls & Limits', `<form data-submit="ff-settings" class="space-y-4 max-w-xl text-xs">
          <div class="space-y-2">
            ${A.check('Enable Flash Feast Hot Deals across website & kitchens', 'enabled', !!s.enabled)}
            ${A.check('Show auto Hot Deal popup when customers open the site', 'auto_popup', s.auto_popup !== false)}
            ${A.check('Require Main Admin Approval before restaurant Hot Deals go live', 'require_admin_approval', !!s.require_admin_approval)}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            ${A.field('Min Discount %', 'min_discount_pct', s.min_discount_pct ?? 20, { type: 'number', min: 5, max: 85, required: true })}
            ${A.field('Max Discount %', 'max_discount_pct', s.max_discount_pct ?? 80, { type: 'number', min: 10, max: 90, required: true })}
            ${A.field('Max Safe Holding (Hours)', 'max_holding_hours', s.max_holding_hours ?? 3, { type: 'number', min: 1, max: 6, required: true })}
          </div>
          <div>
            <span class="block text-xs font-bold text-gray-700 mb-1">Allowed Deal Durations</span>
            <div class="flex gap-4">
              ${A.check('1 Hour', 'dur_1', durs.includes(1))}
              ${A.check('2 Hours', 'dur_2', durs.includes(2))}
            </div>
          </div>
          ${A.btn('Save Flash Feast Rules', { type: 'submit' })}
        </form>`);
      } else {
        const list = data.notifications || [];
        body = A.card('Flash Feast Activity & Notifications', `<div class="space-y-2">
          ${unreadNotifs ? `<div class="mb-2">${A.btn('Mark all read', { act: 'ff-read-notifs', kind: 'ghost' })}</div>` : ''}
          ${list.length ? list.map((n) => `<div class="p-3 rounded-xl border ${n.is_read ? 'bg-[#FAF8F5] border-bhookzy-border' : 'bg-amber-50 border-amber-300'} text-xs">
            <div class="flex justify-between gap-2"><strong>${esc(n.title)}</strong><span class="text-[11px] text-gray-400">${A.dt(n.created_at)}</span></div>
            <div class="text-gray-700 mt-0.5">${esc(n.message)}</div>
          </div>`).join('') : A.empty('🔔', 'No Flash Feast notifications yet.')}
        </div>`);
      }

      root.innerHTML = headerBanner + kpis + tabBar + filterBar + body;

      const tmr = setInterval(() => {
        $$('[data-admin-ff-exp]', root).forEach((el) => { el.textContent = fmtLeft(el.dataset.adminFfExp); });
      }, 1000);
      return () => clearInterval(tmr);
    },
  };

  A.actions['ff-refresh'] = () => A.route();
  A.actions['ff-tab'] = (el) => { const st = getState(); st.tab = el.dataset.tab || 'deals'; st.page = 1; A.route(); };
  A.actions['ff-reset'] = () => { A.state.ff = { tab: getState().tab, q: '', status: '', eligible: '', restaurant_id: '', from: '', to: '', page: 1 }; A.route(); };
  A.actions['ff-page'] = (el) => { getState().page = Math.max(1, Number(el.dataset.page) || 1); A.route(); };
  A.changes['ff-filter'] = A.debounce((el) => { const st = getState(); st[el.dataset.key] = el.value; st.page = 1; A.route(); }, 180);

  A.actions['ff-read-notifs'] = async () => {
    try { await A.api('/flash-feast/notifications/read', { method: 'POST', body: {} }); A.route(); } catch (e) { A.fail(e); }
  };

  A.actions['ff-admin-review'] = async (el) => {
    const id = el.dataset.id; const action = el.dataset.action;
    let reason = '';
    if (action === 'reject') {
      reason = await A.confirm({ title: 'Reject Hot Deal?', text: 'Enter reason for rejecting this deal:', ok: 'Reject Deal', danger: true, input: { label: 'Rejection Reason', required: true } });
      if (!reason) return;
    } else if (!await A.confirm({ title: action === 'approve' ? 'Approve & Publish Live?' : 'Deactivate Hot Deal?', text: action === 'approve' ? 'Customers will see this Hot Deal immediately.' : 'Deal will be removed from customer listings.', ok: action === 'approve' ? 'Go Live' : 'Deactivate', danger: action === 'deactivate' })) {
      return;
    }
    try {
      await A.api(`/flash-feast/hot-deals/${id}/review`, { method: 'POST', body: { action, reason } });
      A.toast(`Deal ${action}d`);
      A.route();
    } catch (e) { A.fail(e); }
  };

  A.actions['ff-admin-decline'] = async (el) => {
    if (!await A.confirm({ title: 'Decline Cancelled Food?', text: 'Mark this cancelled order as Not Interested for Hot Deals?', ok: 'Decline' })) return;
    try { await A.api(`/flash-feast/cancelled-orders/${el.dataset.id}/decline`, { method: 'POST', body: {} }); A.toast('Marked declined'); A.route(); } catch (e) { A.fail(e); }
  };

  A.actions['ff-admin-publish'] = (el) => {
    const co = (A.state.ffData?.cancelled_orders?.items || []).find((x) => String(x.id) === String(el.dataset.id));
    if (!co) return;
    const s = A.state.ffData?.settings || { min_discount_pct: 20, max_discount_pct: 80, allowed_durations: [1, 2] };
    const items = Array.isArray(co.items_snapshot) ? co.items_snapshot : [];
    const maxQty = items.length === 1 ? Number(items[0].qty || 1) : 1;
    const unitOrig = items.length === 1 ? Number(items[0].unit_price || co.original_total) : Number(co.original_total);
    const m = A.modal({
      title: `Publish Hot Deal · ${co.order_code}`,
      body: `<form data-submit="ff-admin-create" data-id="${co.id}" class="space-y-3 text-xs">
        <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border"><strong>${esc(co.restaurant_name)}</strong> · Orig unit price: <strong>${inr(unitOrig)}</strong> · Max qty: <strong>${maxQty}</strong></div>
        <div class="grid grid-cols-3 gap-2">
          ${A.field(`Discount % (${s.min_discount_pct}-${s.max_discount_pct})`, 'discount_percent', Math.min(70, s.max_discount_pct || 80), { type: 'number', min: s.min_discount_pct, max: s.max_discount_pct, required: true })}
          ${A.field('Qty', 'qty', maxQty, { type: 'number', min: 1, max: maxQty, required: true })}
          ${A.select('Duration', 'duration_hours', (s.allowed_durations || [1, 2]).map((h) => [h, `${h} Hour${h > 1 ? 's' : ''}`]), (s.allowed_durations || [1])[0])}
        </div>
        ${A.check('Confirm food was prepared, never delivered & safely held', 'safety_confirmed', false)}
        ${A.field('Safety Notes (Optional)', 'safety_notes', '')}
        ${A.btn('🔥 Publish Hot Deal Live', { type: 'submit', cls: 'w-full' })}
      </form>`,
    });
    A.submits['ff-admin-create'] = async (f) => {
      const d = A.formData(f);
      if (!d.safety_confirmed) return A.toast('Please confirm food safety check first.', 'error');
      try {
        await A.api(`/flash-feast/cancelled-orders/${co.id}/hot-deal`, {
          method: 'POST',
          body: { discount_percent: Number(d.discount_percent), qty: Number(d.qty), duration_hours: Number(d.duration_hours), safety_confirmed: true, safety_notes: d.safety_notes },
        });
        m.close();
        A.toast('🔥 Hot Deal published live!');
        A.route();
      } catch (e) { A.fail(e); }
    };
  };

  A.submits['ff-settings'] = async (f) => {
    const d = A.formData(f);
    const allowed_durations = [];
    if (d.dur_1) allowed_durations.push(1);
    if (d.dur_2) allowed_durations.push(2);
    if (!allowed_durations.length) return A.toast('Enable at least one deal duration.', 'error');
    try {
      await A.api('/flash-feast/settings', {
        method: 'PUT',
        body: {
          enabled: !!d.enabled,
          auto_popup: !!d.auto_popup,
          require_admin_approval: !!d.require_admin_approval,
          min_discount_pct: Number(d.min_discount_pct),
          max_discount_pct: Number(d.max_discount_pct),
          allowed_durations,
          max_holding_hours: Number(d.max_holding_hours),
        },
      });
      A.toast('Flash Feast rules saved!');
      A.route();
    } catch (e) { A.fail(e); }
  };
})();
