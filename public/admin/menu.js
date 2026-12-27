/* Bhookzy admin — Menu & Dishes, Categories and Restaurants. Ingredient cost is only ever shown to signed-in admins. */
'use strict';
A.state.m = { tab: 'dishes', restaurant_id: '', category_id: '', status: '', q: '', page: 1, sel: new Set() };
const thumb = (u) => (!u ? '' : /^\/media\/[A-Za-z0-9_-]+$/.test(u) ? u + '/thumb' : u);
const pic = (u, cls = 'w-12 h-12') => (u ? `<img src="${esc(thumb(u))}" loading="lazy" alt="" class="${cls} rounded-xl object-cover bg-orange-50 shrink-0">` : `<span class="${cls} rounded-xl bg-orange-50 flex items-center justify-center text-lg shrink-0" aria-hidden="true">🍽️</span>`);
const LBL = 'text-xs font-bold text-gray-700';
const INP = 'w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-sm font-semibold focus:outline-none focus:border-bhookzy-orange';
const num2 = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
const toIstLocal = (iso) => { if (!iso) return ''; try { return new Date(iso).toLocaleString('sv-SE', { timeZone: A.TZ }).replace(' ', 'T').slice(0, 16); } catch (_) { return ''; } };
const fromIstLocal = (v) => (v ? `${v}:00+05:30` : '');
let catCache = [];

/* ============================== Menu page ============================== */
A.pages.menu = {
  async render(root, params) {
    const m = A.state.m; if (params.tab) m.tab = params.tab;
    const rs = await A.loadRestaurants();
    if (m.restaurant_id && !rs.some((r) => String(r.id) === String(m.restaurant_id))) m.restaurant_id = '';
    catCache = (await A.api('/menu/categories')).categories;
    const tabs = [['dishes', '🍽️ Dishes'], ['categories', '🗂 Categories']];
    root.innerHTML = `<div class="flex gap-2 mb-3" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${m.tab === k}" data-act="menu-tab" data-v="${k}" class="px-4 py-2 rounded-xl text-xs font-extrabold border ${m.tab === k ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white border-bhookzy-border text-gray-700'}">${l}</button>`).join('')}</div><div id="menuBody"></div>`;
    if (m.tab === 'categories') return renderCategories();
    await renderDishes(rs);
  },
};
A.actions['menu-tab'] = (el) => { A.state.m.tab = el.dataset.v; A.route(); };
const catsOf = (rid) => catCache.filter((c) => String(c.restaurant_id) === String(rid));

/* ---------------- Dishes list ---------------- */
async function renderDishes(rs) {
  const m = A.state.m; const body = $('#menuBody');
  const cats = m.restaurant_id ? catsOf(m.restaurant_id) : [];
  if (m.category_id && !cats.some((c) => String(c.id) === String(m.category_id))) m.category_id = '';
  body.innerHTML = `<div class="flex flex-wrap items-center gap-2 mb-3">
    <input type="search" data-change="mfilter" data-on="input" data-key="q" value="${esc(m.q)}" placeholder="Search dishes…" aria-label="Search dishes" class="flex-1 min-w-[160px] px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold">
    ${rs.length > 1 ? `<select data-change="mfilter" data-key="restaurant_id" aria-label="Restaurant" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold"><option value="">All restaurants</option>${rs.map((r) => `<option value="${r.id}" ${String(m.restaurant_id) === String(r.id) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>` : ''}
    <select data-change="mfilter" data-key="category_id" aria-label="Category" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold" ${m.restaurant_id ? '' : 'disabled'}><option value="">${m.restaurant_id ? 'All categories' : 'Pick a restaurant for categories'}</option>${cats.map((c) => `<option value="${c.id}" ${String(m.category_id) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <select data-change="mfilter" data-key="status" aria-label="Status" class="px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-bold">${[['', 'All dishes'], ['veg', '🌿 Veg only'], ['non_veg', '🍗 Non-Veg only'], ['active', 'Visible'], ['inactive', 'Hidden'], ['out_of_stock', 'Out of stock'], ['bestseller', 'Bestsellers']].map(([v, l]) => `<option value="${v}" ${m.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${A.btn('+ Add dish', { act: 'new-dish' })}</div>
    <p class="text-[11px] text-gray-500 mb-2">Changes appear on the website within a minute. ${m.category_id ? 'Use ↑ ↓ to set the order shown to customers.' : 'Pick a category to re-order its dishes.'}</p>
    <div id="bulkBar" class="hidden sticky top-14 z-10 mb-2 p-2.5 rounded-xl bg-bhookzy-charcoal text-white flex flex-wrap items-center gap-2 text-xs font-bold"></div>
    <div id="dishList">${A.skeleton(4)}</div>`;
  await loadDishes();
}
let dishRows = [];
async function loadDishes() {
  const m = A.state.m; const box = $('#dishList'); if (!box) return;
  const size = m.category_id ? 200 : 50;
  const p = new URLSearchParams(Object.entries({ restaurant_id: m.restaurant_id, category_id: m.category_id, status: m.status, q: m.q, page: m.category_id ? 1 : m.page, page_size: size }).filter(([, v]) => v !== '' && v != null));
  try {
    const r = await A.api('/menu/products?' + p); dishRows = r.products; if (!$('#dishList')) return;
    box.innerHTML = r.products.length ? `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card overflow-hidden"><label class="flex items-center gap-2 px-3 py-2 bg-[#FAF8F5] border-b border-bhookzy-border text-xs font-bold text-gray-600"><input type="checkbox" data-change="dsel-all" class="w-4 h-4 accent-bhookzy-orange"> Select all on this page</label><div class="divide-y divide-bhookzy-border/70">${r.products.map((x, i) => dishRow(x, i, r.products.length)).join('')}</div></div>${m.category_id ? `<p class="text-xs text-gray-500 mt-3">${r.total} dishes</p>` : A.pager(r.page, r.page_size, r.total, 'dpage')}`
      : A.card('', A.empty('🍽️', m.q || m.status || m.category_id ? 'No dishes match these filters.' : 'No dishes yet — add your first one.'));
    updateBulk();
  } catch (e) { box.innerHTML = A.card('', A.empty('⚠️', e.message)); }
}
const dishRow = (p, i, n) => {
  const prices = (p.variants || []).filter((v) => v.is_active).map((v) => `${v.label === 'Regular' ? '' : esc(v.label) + ' '}${inr(v.price)}${v.mrp > v.price ? ` <s class="text-gray-400">${inr(v.mrp)}</s>` : ''}`).join(' • ');
  const tg = (k, on, label, tone) => `<button type="button" data-act="qtoggle" data-id="${p.id}" data-k="${k}" data-v="${!on}" aria-pressed="${on}" title="${esc(label)}: click to turn ${on ? 'off' : 'on'}" class="px-2 py-1 rounded-lg text-[11px] font-extrabold border ${on ? tone : 'bg-white text-gray-400 border-bhookzy-border'}">${label}</button>`;
  const mv = A.state.m.category_id ? `<span class="flex flex-col"><button type="button" data-act="mv-dish" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move up">▲</button><button type="button" data-act="mv-dish" data-i="${i}" data-d="1" ${i === n - 1 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move down">▼</button></span>` : '';
  return `<div class="flex items-center gap-2.5 p-2.5 sm:p-3 ${p.is_active ? '' : 'opacity-60'}"><input type="checkbox" data-change="dsel" data-id="${p.id}" ${A.state.m.sel.has(p.id) ? 'checked' : ''} aria-label="Select ${esc(p.name)}" class="w-4 h-4 accent-bhookzy-orange shrink-0">${mv}${pic(p.image_url)}
    <button type="button" data-act="edit-dish" data-id="${p.id}" class="min-w-0 flex-1 text-left"><span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm border-2 ${p.food_type === 'veg' || p.food_type === 'vegan' ? 'border-emerald-600' : 'border-rose-600'} flex items-center justify-center shrink-0"><span class="w-1 h-1 rounded-full ${p.food_type === 'veg' || p.food_type === 'vegan' ? 'bg-emerald-600' : 'bg-rose-600'}"></span></span><span class="font-extrabold text-sm truncate">${esc(p.name)}</span>${p.food_type === 'non_veg' || p.food_type === 'egg' ? A.badge('Non-Veg', 'red') : ''}</span>
      <span class="block text-[11px] text-gray-500 truncate">${esc(p.restaurant_name)} • ${esc(p.category_name)}</span><span class="block text-xs font-bold mt-0.5">${prices}</span></button>
    <div class="flex flex-wrap gap-1 justify-end max-w-[120px] sm:max-w-none">${tg('is_active', p.is_active, 'Visible', 'bg-emerald-50 text-emerald-800 border-emerald-300')}${tg('in_stock', p.in_stock, 'In stock', 'bg-blue-50 text-blue-800 border-blue-300')}${tg('is_bestseller', p.is_bestseller, '★', 'bg-amber-50 text-amber-800 border-amber-300')}</div></div>`;
};
A.changes.mfilter = A.debounce((el) => { const m = A.state.m; m[el.dataset.key] = el.value.trim ? el.value.trim() : el.value; m.page = 1; if (el.dataset.key === 'restaurant_id') m.category_id = ''; m.sel.clear(); if (el.dataset.key === 'q') loadDishes(); else A.route(); }, 260);
A.actions.dpage = (el) => { A.state.m.page = Math.max(1, Number(el.dataset.page)); loadDishes(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
A.actions.qtoggle = async (el) => { try { await A.api(`/menu/products/${el.dataset.id}/quick`, { method: 'PATCH', body: { [el.dataset.k]: el.dataset.v === 'true' } }); await loadDishes(); } catch (e) { A.fail(e); } };
A.actions['mv-dish'] = async (el) => {
  const i = Number(el.dataset.i); const j = i + Number(el.dataset.d); if (j < 0 || j >= dishRows.length) return;
  const ids = dishRows.map((x) => x.id); [ids[i], ids[j]] = [ids[j], ids[i]];
  try { await A.api('/menu/products/reorder', { method: 'POST', body: { ids } }); await loadDishes(); } catch (e) { A.fail(e); }
};
A.changes.dsel = (el) => { const id = Number(el.dataset.id); if (el.checked) A.state.m.sel.add(id); else A.state.m.sel.delete(id); updateBulk(); };
A.changes['dsel-all'] = (el) => { dishRows.forEach((p) => (el.checked ? A.state.m.sel.add(p.id) : A.state.m.sel.delete(p.id))); $$('[data-change="dsel"]').forEach((c) => { c.checked = el.checked; }); updateBulk(); };
function updateBulk() {
  const bar = $('#bulkBar'); if (!bar) return; const n = A.state.m.sel.size; bar.classList.toggle('hidden', !n);
  bar.innerHTML = n ? `<span>${n} selected</span>${[['enable', 'Show'], ['disable', 'Hide'], ['in_stock', 'In stock'], ['out_of_stock', 'Out of stock']].map(([a, l]) => `<button type="button" data-act="bulk" data-a="${a}" class="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25">${l}</button>`).join('')}<button type="button" data-act="bulk" data-a="delete" class="px-2.5 py-1 rounded-lg bg-rose-600">Delete</button><button type="button" data-act="bulk-clear" class="ml-auto px-2.5 py-1 rounded-lg bg-white/10">Clear</button>` : '';
}
A.actions['bulk-clear'] = () => { A.state.m.sel.clear(); $$('[data-change="dsel"],[data-change="dsel-all"]').forEach((c) => { c.checked = false; }); updateBulk(); };
A.actions.bulk = async (el) => {
  const ids = [...A.state.m.sel]; const a = el.dataset.a; if (!ids.length) return;
  if (a === 'delete' && !(await A.confirm({ title: `Delete ${ids.length} dish${ids.length > 1 ? 'es' : ''}?`, text: 'This cannot be undone. Past orders keep their own record. Tip: “Hide” removes a dish from the website without deleting it.', ok: 'Delete', danger: true }))) return;
  try { const r = await A.api('/menu/products/bulk', { method: 'POST', body: { ids, action: a } }); A.toast(`${r.count} dish${r.count > 1 ? 'es' : ''} updated`); A.state.m.sel.clear(); await loadDishes(); } catch (e) { A.fail(e); }
};

/* ---------------- Dish editor ---------------- */
const mini = (label, f, val, o = {}) => `<label class="${o.cls || ''}"><span class="${LBL} ${o.private ? 'text-amber-800' : ''}">${label}</span><input data-f="${f}" type="${o.type || 'text'}" value="${esc(val ?? '')}" ${o.inputmode ? `inputmode="${o.inputmode}"` : ''} ${o.min !== undefined ? `min="${o.min}"` : ''} ${o.max ? `maxlength="${o.max}"` : ''} ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''} class="${INP} mt-0.5"></label>`;
const variantRow = (v = {}) => `<div data-vrow data-id="${v.id || ''}" class="grid grid-cols-6 sm:grid-cols-12 gap-1.5 items-end p-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border">
  ${mini('Size', 'label', v.label ?? '', { cls: 'col-span-6 sm:col-span-3', max: 40, placeholder: 'Half / Full / Regular' })}${mini('MRP ₹', 'mrp', v.mrp ?? '', { type: 'number', min: 0, inputmode: 'numeric', cls: 'col-span-2 sm:col-span-2' })}${mini('Selling ₹', 'price', v.price ?? '', { type: 'number', min: 0, inputmode: 'numeric', cls: 'col-span-2 sm:col-span-2' })}${mini('Cost ₹ 🔒', 'cost', v.cost ?? 0, { type: 'number', min: 0, inputmode: 'numeric', cls: 'col-span-2 sm:col-span-2', private: true })}
  <label class="col-span-3 sm:col-span-2 flex items-center gap-1.5 pb-1.5 text-xs font-bold"><input type="checkbox" data-f="is_active" ${v.is_active === false ? '' : 'checked'} class="w-4 h-4 accent-bhookzy-orange"> Active</label><button type="button" data-act="rm-row" class="col-span-3 sm:col-span-1 pb-1 text-rose-600 text-xs font-extrabold" aria-label="Remove size">✕ Remove</button></div>`;
const addonRow = (a = {}) => `<div data-arow data-id="${a.id || ''}" class="grid grid-cols-6 sm:grid-cols-12 gap-1.5 items-end p-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border">
  ${mini('Add-on name', 'name', a.name ?? '', { cls: 'col-span-6 sm:col-span-5', max: 60, placeholder: 'Extra cheese' })}${mini('Price ₹', 'price', a.price ?? '', { type: 'number', min: 0, inputmode: 'numeric', cls: 'col-span-3 sm:col-span-2' })}${mini('Cost ₹ 🔒', 'cost', a.cost ?? 0, { type: 'number', min: 0, inputmode: 'numeric', cls: 'col-span-3 sm:col-span-2', private: true })}
  <label class="col-span-3 sm:col-span-2 flex items-center gap-1.5 pb-1.5 text-xs font-bold"><input type="checkbox" data-f="is_active" ${a.is_active === false ? '' : 'checked'} class="w-4 h-4 accent-bhookzy-orange"> Active</label><button type="button" data-act="rm-row" class="col-span-3 sm:col-span-1 pb-1 text-rose-600 text-xs font-extrabold" aria-label="Remove add-on">✕</button></div>`;
A.actions['add-variant'] = (el) => { $('#variantRows', el.closest('form')).insertAdjacentHTML('beforeend', variantRow({ label: '', cost: 0 })); };
A.actions['add-addon'] = (el) => { $('#addonRows', el.closest('form')).insertAdjacentHTML('beforeend', addonRow({ cost: 0 })); };
A.actions['rm-row'] = (el) => { const row = el.closest('[data-vrow],[data-arow]'); if (row.matches('[data-vrow]') && $$('[data-vrow]', row.parentElement).length <= 1) return A.toast('A dish needs at least one size / price', 'error'); row.remove(); };

let dishModal = null;
A.actions['new-dish'] = async () => { const rs = await A.loadRestaurants(); const m = A.state.m; openDish(null, { restaurant_id: m.restaurant_id || rs[0]?.id, category_id: m.category_id }); };
A.actions['edit-dish'] = async (el) => { try { const r = await A.api('/menu/products/' + el.dataset.id); openDish(r.product); } catch (e) { A.fail(e); } };
async function openDish(p, defaults = {}) {
  const rs = await A.loadRestaurants(); if (!rs.length) return A.toast('Add a restaurant first (Restaurants page).', 'error');
  const isNew = !p; const rid = p ? p.restaurant_id : defaults.restaurant_id; const cats = catsOf(rid);
  if (!cats.length && rs.length) { /* may be empty for new restaurant */ }
  const av = p ? p.availability : { in_stock: true };
  const variants = p ? p.variants : [{ label: 'Regular', cost: 0 }];
  dishModal = A.modal({ title: isNew ? 'Add dish' : 'Edit dish', wide: true, body: `<form data-submit="save-dish" data-id="${p ? p.id : ''}" class="space-y-4">
    <div class="grid sm:grid-cols-2 gap-3">${A.field('Dish name', 'name', p?.name, { required: true, max: 120 })}
      <div class="grid grid-cols-2 gap-2">${rs.length > 1 || isNew ? A.select('Restaurant', 'restaurant_id', rs.map((r) => [r.id, r.name]), rid, { attrs: 'data-change="dish-rest"' }) : `<input type="hidden" name="restaurant_id" value="${rid}">`}${A.select('Category', 'category_id', cats.length ? cats.map((c) => [c.id, c.name]) : [['', 'Add a category first']], p?.category_id ?? defaults.category_id ?? cats[0]?.id)}</div></div>
    ${A.textarea('Description (shown to customers)', 'description', p?.description, { rows: 2, max: 500 })}
    <div class="grid sm:grid-cols-2 gap-3">${A.imageField('Photo', 'image_url', p?.image_url)}<div class="space-y-3">${A.select('Food world / Type', 'food_type', [['veg', '🌿 Veg (Green World)'], ['non_veg', '🍗 Non-Veg (Red World)'], ['egg', '🥚 Egg (Non-Veg World)'], ['vegan', '🌱 Vegan'], ['other', '🍽️ Other']], p?.food_type || 'veg')}${A.field('Search keywords', 'keywords', p?.keywords, { max: 300, placeholder: 'paneer, chicken, tikka, biryani…' })}</div></div>
    <section class="space-y-2"><div class="flex items-center justify-between"><h3 class="text-sm font-extrabold">Sizes & prices</h3>${A.btn('+ Add size', { act: 'add-variant', kind: 'ghost' })}</div>
      <p class="text-[11px] text-gray-500">Customers see MRP (struck through) and Selling price. <strong class="text-amber-800">🔒 Cost</strong> is your private ingredient cost — it is never sent to the website.</p><div id="variantRows" class="space-y-2">${variants.map(variantRow).join('')}</div></section>
    <section class="space-y-2"><div class="flex items-center justify-between"><h3 class="text-sm font-extrabold">Add-ons <span class="text-xs font-semibold text-gray-500">(optional)</span></h3>${A.btn('+ Add add-on', { act: 'add-addon', kind: 'ghost' })}</div><div id="addonRows" class="space-y-2">${(p?.addons || []).map(addonRow).join('')}</div></section>
    <div class="grid sm:grid-cols-2 gap-3">${A.field('Spice options', 'spice_options', (p?.spice_options || []).join(', '), { hint: 'Comma separated, e.g. Mild, Medium, Spicy. Leave empty for none.' })}${A.field('Prep time (minutes)', 'prep_time_min', p?.prep_time_min ?? '', { type: 'number', min: 0, inputmode: 'numeric', hint: 'Blank = use the restaurant default' })}</div>
    <section class="p-3 rounded-xl border border-bhookzy-border space-y-2"><h3 class="text-sm font-extrabold">Availability</h3>${A.check('In stock', 'in_stock', av.in_stock !== false)}
      <div class="grid sm:grid-cols-3 gap-2">${A.field('Sold daily from', 'available_from', av.available_from || '', { type: 'time', hint: 'Optional daily window' })}${A.field('…until', 'available_to', av.available_to || '', { type: 'time' })}${A.field('Unavailable until', 'unavailable_until', toIstLocal(av.unavailable_until), { type: 'datetime-local', hint: 'Auto-returns after this time' })}</div></section>
    <div class="flex flex-wrap gap-x-5">${A.check('Visible on website', 'is_active', p ? p.is_active : true)}${A.check('Bestseller', 'is_bestseller', p?.is_bestseller)}${A.check('Featured', 'is_featured', p?.is_featured)}</div>
    <div class="flex gap-2 sticky -bottom-4 sm:-bottom-5 -mx-4 sm:-mx-5 px-4 sm:px-5 pb-4 sm:pb-5 pt-3 bg-white border-t border-bhookzy-border">${A.btn(isNew ? 'Add dish' : 'Save changes', { type: 'submit', cls: 'flex-1' })}${isNew ? '' : A.btn('Delete', { act: 'del-dish', kind: 'danger', data: `data-id="${p.id}"` })}</div></form>` });
}
A.changes['dish-rest'] = (el) => { const sel = $('select[name=category_id]', el.closest('form')); const cats = catsOf(el.value); sel.innerHTML = cats.length ? cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('') : '<option value="">Add a category first</option>'; };
A.submits['save-dish'] = async (f) => {
  const g = (row, k) => { const el = $(`[data-f="${k}"]`, row); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : ''; };
  const d = A.formData(f); const id = f.dataset.id;
  const variants = $$('[data-vrow]', f).map((r) => { const price = num2(g(r, 'price')); const mrp = g(r, 'mrp') === '' ? price : num2(g(r, 'mrp')); return { id: r.dataset.id ? Number(r.dataset.id) : null, label: g(r, 'label') || 'Regular', mrp, price, cost: num2(g(r, 'cost')), is_active: g(r, 'is_active') }; });
  if (variants.some((v) => v.price <= 0)) return A.toast('Enter a selling price for every size', 'error');
  if (!d.category_id) return A.toast('Choose a category (add one under the Categories tab first)', 'error');
  const addons = $$('[data-arow]', f).map((r) => ({ id: r.dataset.id ? Number(r.dataset.id) : null, name: g(r, 'name'), price: num2(g(r, 'price')), cost: num2(g(r, 'cost')), is_active: g(r, 'is_active') })).filter((a) => a.name);
  const body = { restaurant_id: Number(d.restaurant_id), category_id: Number(d.category_id), name: d.name, description: d.description, keywords: d.keywords, image_url: d.image_url, food_type: d.food_type, is_bestseller: d.is_bestseller, is_featured: d.is_featured, is_active: d.is_active,
    prep_time_min: d.prep_time_min, spice_options: d.spice_options.split(',').map((s) => s.trim()).filter(Boolean), variants, addons,
    availability: { in_stock: d.in_stock, available_from: d.available_from, available_to: d.available_to, unavailable_until: fromIstLocal(d.unavailable_until) } };
  const btn = $('button[type=submit]', f); btn.disabled = true;
  try { await A.api(id ? '/menu/products/' + id : '/menu/products', { method: id ? 'PUT' : 'POST', body }); dishModal.close(); A.toast(id ? 'Dish saved' : 'Dish added'); catCache = (await A.api('/menu/categories')).categories; if (A.state.page === 'menu') loadDishes(); } catch (e) { A.fail(e); } finally { btn.disabled = false; }
};
A.actions['del-dish'] = async (el) => {
  if (!(await A.confirm({ title: 'Delete this dish?', text: 'It disappears from the website for good. Past orders keep their own record. Consider turning “Visible on website” off instead.', ok: 'Delete dish', danger: true }))) return;
  try { await A.api('/menu/products/' + el.dataset.id, { method: 'DELETE' }); dishModal.close(); A.toast('Dish deleted'); loadDishes(); } catch (e) { A.fail(e); }
};

/* ---------------- Categories ---------------- */
function renderCategories() {
  const rs = A.restaurantsCache || [];
  const html = rs.map((r) => { const cs = catsOf(r.id); return A.card(esc(r.name), cs.length ? `<div class="divide-y divide-bhookzy-border/70">${cs.map((c, i) => `<div class="flex items-center gap-2.5 py-2 ${c.is_active ? '' : 'opacity-60'}"><span class="flex flex-col"><button type="button" data-act="mv-cat" data-r="${r.id}" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move up">▲</button><button type="button" data-act="mv-cat" data-r="${r.id}" data-i="${i}" data-d="1" ${i === cs.length - 1 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move down">▼</button></span>${pic(c.image_url, 'w-10 h-10')}<span class="flex-1 min-w-0"><span class="font-extrabold text-sm">${esc(c.name)}</span> ${c.is_active ? '' : A.badge('Hidden', 'gray')}<span class="block text-[11px] text-gray-500">${c.item_count} dish${c.item_count === 1 ? '' : 'es'}</span></span>${A.btn('Edit', { act: 'edit-cat', kind: 'ghost', data: `data-id="${c.id}"` })}<button type="button" data-act="del-cat" data-id="${c.id}" class="text-rose-600 text-xs font-extrabold px-1" aria-label="Delete category ${esc(c.name)}">✕</button></div>`).join('')}</div>` : A.empty('🗂', 'No categories yet'), A.btn('+ Category', { act: 'new-cat', kind: 'ghost', data: `data-r="${r.id}"` })); }).join('<div class="h-3"></div>');
  $('#menuBody').innerHTML = html || A.card('', A.empty('🏪', 'Add a restaurant first.'));
}
const reloadCats = async () => { catCache = (await A.api('/menu/categories')).categories; if (A.state.m.tab === 'categories') renderCategories(); };
A.actions['mv-cat'] = async (el) => { const cs = catsOf(el.dataset.r); const i = Number(el.dataset.i); const j = i + Number(el.dataset.d); if (j < 0 || j >= cs.length) return; const ids = cs.map((c) => c.id); [ids[i], ids[j]] = [ids[j], ids[i]]; try { await A.api('/menu/categories/reorder', { method: 'POST', body: { ids } }); await reloadCats(); } catch (e) { A.fail(e); } };
const catForm = (c, rid) => `<form data-submit="save-cat" data-id="${c ? c.id : ''}" class="space-y-3"><input type="hidden" name="restaurant_id" value="${rid}">${A.field('Category name', 'name', c?.name, { required: true, max: 60 })}${A.imageField('Image (optional)', 'image_url', c?.image_url)}${A.check('Visible on website', 'is_active', c ? c.is_active : true)}${A.btn(c ? 'Save' : 'Add category', { type: 'submit' })}</form>`;
let catModal = null;
A.actions['new-cat'] = (el) => { catModal = A.modal({ title: 'New category', body: catForm(null, el.dataset.r) }); };
A.actions['edit-cat'] = (el) => { const c = catCache.find((x) => String(x.id) === el.dataset.id); catModal = A.modal({ title: 'Edit category', body: catForm(c, c.restaurant_id) }); };
A.submits['save-cat'] = async (f) => { const d = A.formData(f); const id = f.dataset.id; try { await A.api(id ? '/menu/categories/' + id : '/menu/categories', { method: id ? 'PUT' : 'POST', body: { ...d, restaurant_id: Number(d.restaurant_id) } }); catModal.close(); A.toast('Category saved'); await reloadCats(); } catch (e) { A.fail(e); } };
A.actions['del-cat'] = async (el) => { if (!(await A.confirm({ title: 'Delete category?', text: 'Only empty categories can be deleted. To hide one that has dishes, edit it and turn off “Visible on website”.', ok: 'Delete', danger: true }))) return; try { await A.api('/menu/categories/' + el.dataset.id, { method: 'DELETE' }); A.toast('Category deleted'); await reloadCats(); } catch (e) { A.fail(e); } };

/* ============================== Restaurants ============================== */
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const VENDOR_TYPES = [
  ['restaurant', '🏪 Restaurant / Cloud Kitchen'],
  ['local_restaurant', '🍛 Street Eatery / Dhaba'],
  ['street_stall', '🛒 Street Food Stall'],
  ['food_cart', '🚐 Food Cart'],
  ['food_outlet', '🥘 Street Food Outlet'],
];
const vendorBadge = (vt) => {
  const found = VENDOR_TYPES.find((x) => x[0] === (vt || 'restaurant')) || VENDOR_TYPES[0];
  return A.badge(found[1], vt && vt !== 'restaurant' ? 'orange' : 'blue');
};
let restList = [];
let adminZonesCache = [];
A.state.restFilter = '';
A.pages.restaurants = {
  async render(root) {
    const [rs, zr] = await Promise.all([A.loadRestaurants(true), A.api('/zones').catch(() => ({ zones: [] }))]);
    restList = rs;
    adminZonesCache = (zr.zones || []).filter((z) => z.is_active && !z.is_custom_area);
    const f = A.state.restFilter || '';
    const shown = restList.filter((r) => (f === 'restaurant' ? (!r.vendor_type || r.vendor_type === 'restaurant') : f === 'local' ? (r.vendor_type && r.vendor_type !== 'restaurant') : true));
    const pills = [['', `All (${restList.length})`], ['restaurant', '🏪 Restaurants'], ['local', '🛒 Street Food & Stalls']].map(([k, l]) => `<button type="button" data-act="rest-vtype" data-v="${k}" class="px-3 py-1.5 rounded-xl text-xs font-extrabold border ${f === k ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white border-bhookzy-border text-gray-700'}">${l}</button>`).join('');
    root.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-2 mb-3"><div class="flex flex-wrap gap-1.5">${pills}</div>${A.btn('+ Add restaurant / vendor', { act: 'new-rest', cls: 'shrink-0' })}</div><div class="space-y-3">${shown.map((r, i) => A.card('', `<div class="flex gap-3 ${r.is_active ? '' : 'opacity-70'}">${pic(r.logo_url, 'w-14 h-14')}<div class="flex-1 min-w-0"><div class="flex flex-wrap items-center gap-1.5"><h2 class="font-display font-extrabold">${esc(r.name)}</h2>${vendorBadge(r.vendor_type)}${r.food_scope === 'non_veg' ? A.badge('🍗 Non-Veg', 'red') : r.food_scope === 'both' ? A.badge('🌿🍗 Veg & Non-Veg', 'amber') : A.badge('🌿 Pure Veg', 'green')}${r.is_active ? A.badge('Active', 'green') : A.badge('Inactive', 'gray')}${r.online_ordering_enabled ? '' : A.badge('Ordering paused', 'amber')}${r.is_featured ? A.badge('Featured', 'violet') : ''}</div>
      <p class="text-xs text-gray-500">${esc(r.cuisine_text || '')} ${r.area ? '• 📍 ' + esc(r.area) : ''}${(r.service_areas || []).length ? ` (${esc(r.service_areas.join(', '))})` : ''}</p><p class="text-xs text-gray-600 mt-1">${num(r.item_count)} dishes • ${num(r.category_count)} categories • ${num(r.order_count)} orders • min order ${inr(r.min_order_value)} • ${r.delivery_charge === null ? 'default delivery charge' : 'delivery ' + inr(r.delivery_charge)}</p></div>
      <span class="flex flex-col shrink-0"><button type="button" data-act="mv-rest" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move up">▲</button><button type="button" data-act="mv-rest" data-i="${i}" data-d="1" ${i === shown.length - 1 ? 'disabled' : ''} class="w-7 h-5 text-xs disabled:opacity-30" aria-label="Move down">▼</button></span></div>
      <div class="flex flex-wrap gap-2 mt-3">${A.btn('Edit', { act: 'edit-rest', data: `data-id="${r.id}"`, kind: 'dark' })}${A.btn(r.online_ordering_enabled ? 'Pause ordering' : 'Resume ordering', { act: 'rest-flag', kind: 'ghost', data: `data-id="${r.id}" data-k="online_ordering_enabled"` })}${A.btn(r.is_active ? 'Deactivate' : 'Activate', { act: 'rest-flag', kind: 'ghost', data: `data-id="${r.id}" data-k="is_active"` })}${r.order_count === 0 ? A.btn('Delete', { act: 'del-rest', kind: 'danger', data: `data-id="${r.id}"` }) : ''}<a href="#/menu" data-act="menu-for" data-id="${r.id}" class="px-4 py-2 rounded-xl bg-white border border-bhookzy-border text-xs font-extrabold">Manage menu</a></div>`)).join('')}</div>${shown.length ? '' : A.card('', A.empty('🏪', 'No outlets match this filter.'))}`;
  },
};
A.actions['rest-vtype'] = (el) => { A.state.restFilter = el.dataset.v || ''; A.route(); };
A.actions['menu-for'] = (el) => { A.state.m.restaurant_id = el.dataset.id; A.state.m.category_id = ''; A.state.m.tab = 'dishes'; };
A.actions['mv-rest'] = async (el) => { const i = Number(el.dataset.i); const j = i + Number(el.dataset.d); if (j < 0 || j >= restList.length) return; const ids = restList.map((r) => r.id); [ids[i], ids[j]] = [ids[j], ids[i]]; try { await A.api('/restaurants/reorder', { method: 'POST', body: { ids } }); A.route(); } catch (e) { A.fail(e); } };
A.actions['rest-flag'] = async (el) => {
  const r = restList.find((x) => String(x.id) === el.dataset.id); const k = el.dataset.k; const turningOff = r[k];
  if (turningOff && !(await A.confirm({ title: k === 'is_active' ? `Deactivate ${r.name}?` : `Pause ordering at ${r.name}?`, text: k === 'is_active' ? 'It disappears from the website. Existing orders and history are kept. You can activate it again any time.' : 'Customers can still see the menu but cannot place orders until you resume.', ok: k === 'is_active' ? 'Deactivate' : 'Pause', danger: true }))) return;
  try { await A.api('/restaurants/' + r.id, { method: 'PUT', body: { ...r, [k]: !r[k] } }); A.toast('Updated'); A.route(); } catch (e) { A.fail(e); }
};
A.actions['del-rest'] = async (el) => { if (!(await A.confirm({ title: 'Delete restaurant?', text: 'This also deletes its categories and dishes. It has no orders, so nothing in your history is lost.', ok: 'Delete', danger: true }))) return; try { await A.api('/restaurants/' + el.dataset.id, { method: 'DELETE' }); A.toast('Restaurant deleted'); A.route(); } catch (e) { A.fail(e); } };
let restModal = null;
A.actions['new-rest'] = () => openRest(null);
A.actions['edit-rest'] = (el) => openRest(restList.find((x) => String(x.id) === el.dataset.id));
const contactRow = (val = '') => `<div data-crow class="flex items-center gap-2"><input type="tel" data-f="cphone" value="${esc(val)}" maxlength="20" inputmode="tel" placeholder="10-digit phone or helpline" class="${INP} flex-1"><button type="button" data-act="rm-cphone" class="px-2 py-1.5 text-rose-600 text-xs font-extrabold" aria-label="Remove number">✕</button></div>`;
A.actions['add-cphone'] = (el) => { $('#contactRows', el.closest('form')).insertAdjacentHTML('beforeend', contactRow('')); };
A.actions['rm-cphone'] = (el) => { const box = el.closest('#contactRows'); if ($$('[data-crow]', box).length <= 1) { $('[data-f=cphone]', el.closest('[data-crow]')).value = ''; return; } el.closest('[data-crow]').remove(); };

function openRest(r) {
  const hrs = r ? r.hours : DAYS.map((_, d) => ({ day_of_week: d, opens_at: '17:00', closes_at: '22:30', is_closed: false }));
  const phones = r && Array.isArray(r.contact_numbers) && r.contact_numbers.length ? r.contact_numbers : (r?.phone ? [r.phone] : ['']);
  const areaNames = [...new Set(adminZonesCache.map((z) => String(z.short_name || z.name || '').replace(/,\s*ranchi$/i, '').trim()).filter(Boolean))];
  const fallbackAreas = areaNames.length ? areaNames : ['Morabadi', 'Lalpur', 'Kanke Road', 'Harmu', 'Main Road', 'Doranda'];
  const curAreas = new Set(Array.isArray(r?.service_areas) ? r.service_areas : []);
  restModal = A.modal({ title: r ? `Edit ${r.name}` : 'Add restaurant / street vendor', wide: true, body: `<form data-submit="save-rest" data-id="${r ? r.id : ''}" class="space-y-4"><input type="hidden" name="sort_order" value="${r ? r.sort_order : restList.length * 10 + 10}">
    <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">${A.field('Outlet / Kitchen name', 'name', r?.name, { required: true, max: 80 })}${A.select('Vendor Type', 'vendor_type', VENDOR_TYPES, r?.vendor_type || 'restaurant')}${A.select('Kitchen Food World', 'food_scope', [['veg', '🌿 Pure Veg Only'], ['non_veg', '🍗 Non-Veg Kitchen'], ['both', '🌿🍗 Both Veg & Non-Veg']], r?.food_scope || 'veg')}${A.field('Cuisine line', 'cuisine_text', r?.cuisine_text, { max: 160, placeholder: 'Chaat • Momos • North Indian' })}</div>
    ${A.textarea('Short description', 'description', r?.description, { rows: 2, max: 600 })}
    <div class="grid sm:grid-cols-2 gap-3">${A.imageField('Logo', 'logo_url', r?.logo_url)}${A.imageField('Cover image', 'cover_url', r?.cover_url)}</div>
    <div class="grid sm:grid-cols-2 gap-3">${A.field('Primary Area (e.g. Morabadi, Lalpur)', 'area', r?.area, { max: 80, attrs: 'list="adminAreasDatalist"' })}<datalist id="adminAreasDatalist">${fallbackAreas.map((a) => `<option value="${esc(a)}">`).join('')}</datalist>${A.field('Address', 'address', r?.address, { max: 240 })}</div>
    <div class="p-3 rounded-xl bg-[#FAF8F5] border border-bhookzy-border space-y-1.5">
      <span class="block text-xs font-bold text-gray-700">Discovery &amp; Service Areas (Localities served by this outlet)</span>
      <div class="flex flex-wrap gap-3">${fallbackAreas.map((a) => `<label class="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"><input type="checkbox" data-f="sarea" value="${esc(a)}" ${curAreas.has(a) ? 'checked' : ''} class="w-4 h-4 accent-bhookzy-orange"> <span>${esc(a)}</span></label>`).join('')}</div>
    </div>
    <div class="grid sm:grid-cols-2 gap-3">
      <div class="space-y-1.5"><div class="flex items-center justify-between"><span class="text-xs font-bold text-gray-700">Contact numbers</span>${A.btn('+ Add number', { act: 'add-cphone', kind: 'ghost' })}</div><div id="contactRows" class="space-y-1.5">${phones.map(contactRow).join('')}</div></div>
      <div>${A.field('Google Maps link', 'maps_url', r?.maps_url, { type: 'url', max: 500, placeholder: 'https://maps.google.com/?q=...', hint: 'Shown on the restaurant card on the website.' })}</div>
    </div>
    <section class="p-3 rounded-xl border border-bhookzy-border space-y-2"><h3 class="text-sm font-extrabold">Delivery & ordering</h3><div class="grid grid-cols-2 sm:grid-cols-4 gap-3">${A.field('Min order ₹', 'min_order_value', r?.min_order_value ?? 0, { type: 'number', min: 0 })}${A.field('Delivery charge ₹', 'delivery_charge', r?.delivery_charge ?? '', { type: 'number', min: 0, hint: 'Blank = site default' })}${A.field('Free delivery above ₹', 'free_delivery_above', r?.free_delivery_above ?? '', { type: 'number', min: 0, hint: 'Blank = site default' })}${A.field('Prep time (min)', 'prep_time_min', r?.prep_time_min ?? 20, { type: 'number', min: 0 })}${A.field('Delivery est. from (min)', 'est_delivery_min', r?.est_delivery_min ?? 25, { type: 'number', min: 0 })}${A.field('…to (min)', 'est_delivery_max', r?.est_delivery_max ?? 35, { type: 'number', min: 0 })}</div>
      <div class="flex flex-wrap gap-x-5">${A.check('Delivery available', 'delivery_available', r ? r.delivery_available : true)}${A.check('Accepting online orders', 'online_ordering_enabled', r ? r.online_ordering_enabled : true)}${A.check('Active (shown on website)', 'is_active', r ? r.is_active : true)}${A.check('Featured', 'is_featured', r?.is_featured)}</div></section>
    <section class="p-3 rounded-xl border border-bhookzy-border"><h3 class="text-sm font-extrabold mb-2">Opening hours</h3><div class="space-y-1.5" id="hoursGrid">${[1, 2, 3, 4, 5, 6, 0].map((d) => { const h = hrs.find((x) => x.day_of_week === d); return `<div class="flex items-center gap-2 text-xs" data-hrow data-d="${d}"><span class="w-20 font-bold">${DAYS[d]}</span><label class="flex items-center gap-1"><input type="checkbox" data-f="closed" ${h.is_closed ? 'checked' : ''} class="w-4 h-4 accent-bhookzy-orange"> Closed</label><input type="time" data-f="open" value="${h.opens_at}" class="${INP} !w-auto" aria-label="${DAYS[d]} opens"><span>to</span><input type="time" data-f="close" value="${h.closes_at}" class="${INP} !w-auto" aria-label="${DAYS[d]} closes"></div>`; }).join('')}</div><p class="text-[11px] text-gray-500 mt-1.5">If closing time is earlier than opening time (e.g. 18:00 → 01:00) it means after midnight.</p></section>
    <details class="text-sm"><summary class="cursor-pointer text-xs font-extrabold text-gray-600">More (map position, rating)</summary><div class="grid sm:grid-cols-4 gap-3 mt-2">${A.field('Latitude', 'latitude', r?.latitude ?? '', { type: 'number', step: 'any' })}${A.field('Longitude', 'longitude', r?.longitude ?? '', { type: 'number', step: 'any' })}${A.field('Rating (0–5)', 'rating', r?.rating ?? '', { type: 'number', step: '0.1', min: 0, hint: 'Leave blank to hide' })}${A.field('Rating note', 'rating_count_text', r?.rating_count_text, { max: 40, placeholder: 'e.g. 120+ ratings' })}</div></details>
    <div class="sticky -bottom-4 sm:-bottom-5 -mx-4 sm:-mx-5 px-4 sm:px-5 pb-4 sm:pb-5 pt-3 bg-white border-t border-bhookzy-border">${A.btn(r ? 'Save outlet' : 'Add outlet', { type: 'submit', cls: 'w-full' })}</div></form>` });
}
A.submits['save-rest'] = async (f) => {
  const d = A.formData(f); const id = f.dataset.id; const btn = $('button[type=submit]', f); btn.disabled = true;
  const contact_numbers = $$('[data-f=cphone]', f).map((el) => el.value.trim()).filter(Boolean);
  const service_areas = $$('[data-f=sarea]', f).filter((el) => el.checked).map((el) => el.value);
  const hours = $$('[data-hrow]', f).map((row) => ({ day_of_week: Number(row.dataset.d), opens_at: $('[data-f=open]', row).value || '17:00', closes_at: $('[data-f=close]', row).value || '22:30', is_closed: $('[data-f=closed]', row).checked })).sort((a, b) => a.day_of_week - b.day_of_week);
  try {
    const r = await A.api(id ? '/restaurants/' + id : '/restaurants', { method: id ? 'PUT' : 'POST', body: { ...d, contact_numbers, phone: contact_numbers[0] || '', service_areas } });
    await A.api(`/restaurants/${r.restaurant.id}/hours`, { method: 'PUT', body: { hours } });
    restModal.close(); A.toast('Outlet saved'); A.restaurantsCache = null; A.route();
  } catch (e) { A.fail(e); } finally { btn.disabled = false; }
};
