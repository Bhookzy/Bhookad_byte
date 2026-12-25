/* Bhookzy admin — Coupons, Customers, Reviews, Settings (+ delivery zones), Team, Activity log. Owner-only pages. */
'use strict';
const BI = 'w-full px-2.5 py-1.5 rounded-lg bg-white border border-bhookzy-border text-sm font-semibold';
const DAYN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ============================== Coupons ============================== */
let coupons = [];
A.pages.coupons = {
  async render(root) {
    const [c, rs] = await Promise.all([A.api('/coupons'), A.loadRestaurants()]); coupons = c.coupons;
    const status = (x) => { const t = A.today(); if (!x.is_active) return A.badge('Off', 'gray'); if (x.expires_on && x.expires_on < t) return A.badge('Expired', 'red'); if (x.starts_on && x.starts_on > t) return A.badge('Scheduled', 'blue'); if (x.usage_limit && x.redeemed >= x.usage_limit) return A.badge('Used up', 'amber'); return A.badge('Live', 'green'); };
    root.innerHTML = `<div class="flex items-center justify-between mb-3 gap-2"><p class="text-xs text-gray-500">Customers apply codes at checkout. Discounts are always re-checked on the server.</p>${A.btn('+ New coupon', { act: 'new-coupon', cls: 'shrink-0' })}</div>
      ${coupons.length ? `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card divide-y divide-bhookzy-border/70">${coupons.map((x) => `<button type="button" data-act="edit-coupon" data-id="${x.id}" class="w-full text-left p-3 flex items-center gap-3 hover:bg-[#FAF8F5]"><span class="font-display font-extrabold text-sm px-2.5 py-1 rounded-lg bg-amber-50 border border-dashed border-amber-400">${esc(x.code)}</span><span class="flex-1 min-w-0"><span class="block text-sm font-bold">${x.discount_type === 'percent' ? x.discount_value + '% off' + (x.max_discount ? ` (up to ${inr(x.max_discount)})` : '') : inr(x.discount_value) + ' off'}${x.min_order ? ` • min ${inr(x.min_order)}` : ''}</span><span class="block text-[11px] text-gray-500 truncate">${esc(x.description || '')}${x.expires_on ? ` • until ${esc(x.expires_on)}` : ''} • used ${x.redeemed}${x.usage_limit ? '/' + x.usage_limit : ''}×${x.is_public ? '' : ' • hidden code'}</span></span>${status(x)}</button>`).join('')}</div>` : A.card('', A.empty('🎟️', 'No coupons yet.'))}`;
    A.restaurantsCache = rs;
  },
};
const couponForm = (c) => `<form data-submit="save-coupon" data-id="${c ? c.id : ''}" class="space-y-3">
  <div class="grid grid-cols-2 gap-3">${A.field('Code', 'code', c?.code, { required: true, max: 20, attrs: 'style="text-transform:uppercase"', hint: 'Letters / numbers, e.g. WELCOME20' })}${A.select('Type', 'discount_type', [['flat', 'Flat ₹ off'], ['percent', 'Percent % off']], c?.discount_type || 'flat')}
  ${A.field('Value', 'discount_value', c?.discount_value, { type: 'number', required: true, min: 1, hint: '₹ or %' })}${A.field('Max discount ₹', 'max_discount', c?.max_discount ?? '', { type: 'number', min: 0, hint: 'For % coupons. Blank = none' })}
  ${A.field('Minimum order ₹', 'min_order', c?.min_order ?? 0, { type: 'number', min: 0 })}${A.select('Applies to', 'restaurant_id', [['', 'All restaurants'], ...(A.restaurantsCache || []).map((r) => [r.id, r.name])], c?.restaurant_id ?? '')}
  ${A.field('Starts on', 'starts_on', c?.starts_on || '', { type: 'date' })}${A.field('Expires on (last day)', 'expires_on', c?.expires_on || '', { type: 'date' })}
  ${A.field('Total uses limit', 'usage_limit', c?.usage_limit ?? '', { type: 'number', min: 0, hint: 'Blank = unlimited total' })}${A.field('Per customer ID limit', 'per_customer_limit', 1, { type: 'number', min: 1, max: 1, attrs: 'readonly', hint: 'Enforced: 1 use per ID / mobile' })}</div>
  ${A.field('Description (shown to customers)', 'description', c?.description, { max: 160 })}
  <div class="flex flex-wrap gap-x-5">${A.check('Active', 'is_active', c ? c.is_active : true)}${A.check('Show in public offers list', 'is_public', c ? c.is_public : true)}</div>
  <div class="flex gap-2">${A.btn(c ? 'Save coupon' : 'Create coupon', { type: 'submit', cls: 'flex-1' })}${c ? A.btn('Delete', { act: 'del-coupon', kind: 'danger', data: `data-id="${c.id}"` }) : ''}</div></form>`;
let cpModal = null;
A.actions['new-coupon'] = () => { cpModal = A.modal({ title: 'New coupon', body: couponForm(null) }); };
A.actions['edit-coupon'] = (el) => { cpModal = A.modal({ title: 'Edit coupon', body: couponForm(coupons.find((x) => String(x.id) === el.dataset.id)) }); };
A.submits['save-coupon'] = async (f) => { const d = A.formData(f); const id = f.dataset.id; try { await A.api(id ? '/coupons/' + id : '/coupons', { method: id ? 'PUT' : 'POST', body: d }); cpModal.close(); A.toast('Coupon saved'); A.route(); } catch (e) { A.fail(e); } };
A.actions['del-coupon'] = async (el) => { if (!(await A.confirm({ title: 'Delete coupon?', text: 'Past orders keep the discount they received. You can also just switch it off.', ok: 'Delete', danger: true }))) return; try { await A.api('/coupons/' + el.dataset.id, { method: 'DELETE' }); cpModal.close(); A.toast('Coupon deleted'); A.route(); } catch (e) { A.fail(e); } };

/* ============================== Customers ============================== */
A.state.cu = { q: '', page: 1 };
A.pages.customers = {
  async render(root) {
    const s = A.state.cu;
    root.innerHTML = `<div class="flex gap-2 mb-3"><input type="search" data-change="cfilter" data-on="input" value="${esc(s.q)}" placeholder="Search name or phone…" aria-label="Search customers" class="flex-1 px-3 py-2 rounded-xl bg-white border border-bhookzy-border text-sm font-semibold"></div><div id="custList">${A.skeleton(4)}</div>`;
    await loadCust();
  },
};
async function loadCust() {
  const s = A.state.cu; const box = $('#custList'); if (!box) return;
  try {
    const r = await A.api(`/customers?q=${encodeURIComponent(s.q)}&page=${s.page}&page_size=30`); if (!$('#custList')) return;
    box.innerHTML = r.customers.length ? `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card divide-y divide-bhookzy-border/70">${r.customers.map((c) => `<button type="button" data-act="open-cust" data-id="${c.id}" class="w-full text-left p-3 flex items-center gap-3 hover:bg-[#FAF8F5]"><span class="w-9 h-9 rounded-full bg-amber-100 text-amber-900 flex items-center justify-center font-extrabold shrink-0">${esc((c.name || '?').trim().charAt(0).toUpperCase())}</span><span class="flex-1 min-w-0"><span class="block font-extrabold text-sm truncate">${esc(c.name)} ${c.is_repeat ? A.badge('Repeat', 'violet') : ''}</span><span class="block text-[11px] text-gray-500">${esc(c.phone)} • last order ${c.last_order_at ? A.dt(c.last_order_at, false) : '—'}</span></span><span class="text-right shrink-0"><span class="block text-xs font-extrabold">${inr(c.total_spent)}</span><span class="block text-[11px] text-gray-500">${c.orders} order${c.orders === 1 ? '' : 's'}</span></span></button>`).join('')}</div>${A.pager(r.page, r.page_size, r.total, 'cpage')}` : A.card('', A.empty('👥', s.q ? 'No customers match.' : 'No customers yet — they are added automatically when they order.'));
  } catch (e) { box.innerHTML = A.card('', A.empty('⚠️', e.message)); }
}
A.changes.cfilter = A.debounce((el) => { A.state.cu.q = el.value.trim(); A.state.cu.page = 1; loadCust(); }, 280);
A.actions.cpage = (el) => { A.state.cu.page = Math.max(1, Number(el.dataset.page)); loadCust(); };
A.actions['open-cust'] = async (el) => {
  try {
    const r = await A.api('/customers/' + el.dataset.id); const c = r.customer;
    const m = A.modal({ title: c.name, body: `<div class="space-y-3 text-sm"><div class="flex flex-wrap gap-2 items-center"><a href="tel:${esc(c.phone)}" class="font-bold text-bhookzy-crimson">📞 ${esc(c.phone)}</a><a href="https://wa.me/91${esc(String(c.phone).replace(/\D/g, '').slice(-10))}" target="_blank" rel="noopener noreferrer" class="px-3 py-1 rounded-lg bg-[#25D366] text-white text-xs font-extrabold">WhatsApp</a><span class="text-xs text-gray-500">Customer since ${A.dt(c.created_at, false)}</span></div>
      <form data-submit="cust-notes" data-id="${c.id}" class="space-y-2">${A.textarea('Private notes', 'notes', c.notes, { rows: 2, max: 500 })}${A.btn('Save note', { type: 'submit', kind: 'dark' })}</form>
      <h3 class="text-xs font-extrabold uppercase text-gray-500">Orders (${r.orders.length})</h3>${r.orders.length ? `<div class="divide-y divide-bhookzy-border/70 border border-bhookzy-border rounded-xl">${r.orders.map((o) => `<a href="#/orders?open=${o.id}" data-act="close-modal" class="flex items-center gap-2 p-2.5 hover:bg-[#FAF8F5]"><span class="flex-1 min-w-0"><span class="font-extrabold text-xs">${esc(o.order_code)}</span> ${A.statusBadge(o.status)}<span class="block text-[11px] text-gray-500 truncate">${A.dt(o.created_at)} • ${esc(o.items_summary || '')}</span></span><span class="text-xs font-extrabold">${inr(o.total)}</span></a>`).join('')}</div>` : '<p class="text-xs text-gray-500">No orders.</p>'}</div>` });
    A.submits['cust-notes'] = async (f) => { try { await A.api('/customers/' + f.dataset.id, { method: 'PATCH', body: A.formData(f) }); A.toast('Note saved'); } catch (e2) { A.fail(e2); } };
    void m;
  } catch (e) { A.fail(e); }
};

/* ============================== Reviews ============================== */
A.state.rv = 'pending';
A.pages.reviews = {
  async render(root) {
    const st = A.state.rv; const r = await A.api('/reviews?status=' + st);
    root.innerHTML = `<div class="flex gap-1.5 mb-3">${[['pending', 'Waiting'], ['approved', 'Published'], ['hidden', 'Hidden']].map(([v, l]) => `<button type="button" data-act="rv-tab" data-v="${v}" aria-pressed="${st === v}" class="px-3 py-1.5 rounded-full text-xs font-extrabold border ${st === v ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white border-bhookzy-border'}">${l}</button>`).join('')}</div>
      ${r.reviews.length ? `<div class="space-y-2">${r.reviews.map((x) => A.card('', `<div class="flex items-start justify-between gap-2"><div><div class="font-extrabold text-sm">${esc(x.customer_name)} <span class="text-amber-500 tracking-tight">${'★'.repeat(x.rating)}${'☆'.repeat(5 - x.rating)}</span> ${x.is_verified_order ? A.badge('Verified Order', 'green') : ''}</div><div class="text-[11px] text-gray-500">${A.dt(x.created_at)}${x.restaurant_name ? ' • ' + esc(x.restaurant_name) : ''}${x.product_name ? ' • Dish: ' + esc(x.product_name) : ''}${x.order_code ? ' • ' + esc(x.order_code) : ''}</div></div></div>${x.comment ? `<p class="text-sm mt-2 whitespace-pre-wrap">${esc(x.comment)}</p>` : '<p class="text-xs italic text-gray-400 mt-2">(Private kitchen feedback only — no public app review)</p>'}${x.feedback_text ? `<div class="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs"><strong class="text-amber-900 block">💬 Private Feedback to Kitchen:</strong><span class="text-gray-800 whitespace-pre-wrap">${esc(x.feedback_text)}</span></div>` : ''}${x.partner_reply ? `<div class="mt-1.5 p-2 rounded-xl bg-[#FAF8F5] border border-bhookzy-border text-xs"><strong>🏬 Kitchen Reply:</strong> ${esc(x.partner_reply)}</div>` : ''}<div class="flex gap-2 mt-3">${x.status !== 'approved' ? A.btn('Publish', { act: 'rv-set', data: `data-id="${x.id}" data-s="approved"` }) : ''}${x.status !== 'hidden' ? A.btn('Hide', { act: 'rv-set', kind: 'ghost', data: `data-id="${x.id}" data-s="hidden"` }) : ''}${A.btn('Delete', { act: 'rv-del', kind: 'danger', data: `data-id="${x.id}"` })}</div>`)).join('')}</div>` : A.card('', A.empty('⭐', st === 'pending' ? 'No reviews waiting for approval.' : 'Nothing here.'))}`;
  },
};
A.actions['rv-tab'] = (el) => { A.state.rv = el.dataset.v; A.route(); };
A.actions['rv-set'] = async (el) => { try { await A.api('/reviews/' + el.dataset.id, { method: 'PATCH', body: { status: el.dataset.s } }); A.toast('Updated'); A.route(); } catch (e) { A.fail(e); } };
A.actions['rv-del'] = async (el) => { if (!(await A.confirm({ title: 'Delete review?', text: 'This cannot be undone.', ok: 'Delete', danger: true }))) return; try { await A.api('/reviews/' + el.dataset.id, { method: 'DELETE' }); A.route(); } catch (e) { A.fail(e); } };

/* ============================== Settings ============================== */
A.state.st = 'service';
let S = {}; let zones = [];
const STABS = [['service', '🛵 Delivery & service'], ['business', '🏢 Business & contact'], ['look', '🎨 Website look'], ['payment', '💳 Payments']];
A.pages.settings = {
  async render(root, params) {
    if (params.tab) A.state.st = params.tab;
    [S, zones] = await Promise.all([A.api('/settings').then((r) => r.settings), A.api('/zones').then((r) => r.zones)]);
    const t = A.state.st;
    root.innerHTML = `<div class="flex gap-1.5 overflow-x-auto pb-2 mb-2" role="tablist">${STABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${t === k}" data-act="st-tab" data-v="${k}" class="shrink-0 px-3.5 py-2 rounded-xl text-xs font-extrabold border ${t === k ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal' : 'bg-white border-bhookzy-border text-gray-700'}">${l}</button>`).join('')}</div><div class="space-y-3 max-w-3xl" id="settingsBody">${panel(t)}</div>`;
    A.onStoreChange = (r) => {
      if (r.service) S.service = r.service;
      if (A.state.page === 'settings' && A.state.st === 'service') { const b = $('#settingsBody'); if (b) b.innerHTML = panel('service'); }
    };
    return () => { A.onStoreChange = null; };
  },
};
A.actions['st-tab'] = (el) => { A.state.st = el.dataset.v; A.route(); };
const sform = (group, title, inner, note = '') => A.card(title, `<form data-submit="save-setting" data-group="${group}" class="space-y-3">${inner}${note ? `<p class="text-[11px] text-gray-500">${note}</p>` : ''}${A.btn('Save', { type: 'submit' })}</form>`);
function panel(t) {
  const { service: sv, business: b, whatsapp: w, branding: br, social: so, footer: ft, hours: h, payment: p, cloudinary: cl = {} } = S;
  if (t === 'service') return sform('service', 'Order acceptance', `${A.check('Accepting orders', 'accepting_orders', sv.accepting_orders, { hint: 'Turn off to stop new orders (menu stays visible)' })}${A.check('Temporarily closed (show closed banner)', 'temporarily_closed', sv.temporarily_closed)}${A.field('Message shown when closed', 'closed_message', sv.closed_message, { max: 200 })}${A.check('Restrict orders to scheduled opening hours below', 'enforce_hours', sv.enforce_hours, { hint: 'Optional — leave off to control open/close manually with the Store ON/CLOSED button' })}`)
    + sform('hours', 'Opening hours (whole store)', `<div class="grid grid-cols-2 gap-3">${A.field('Opens', 'open', h.open, { type: 'time' })}${A.field('Closes', 'close', h.close, { type: 'time' })}</div><div class="flex flex-wrap gap-x-4">${[1, 2, 3, 4, 5, 6, 0].map((d) => A.check(DAYN[d], 'day' + d, h.days.includes(d))).join('')}</div>`, 'Used when a restaurant has no hours of its own. Each restaurant can set its own hours on the Restaurants page.')
    + sform('service', 'Delivery defaults', `<div class="grid grid-cols-3 gap-3">${A.field('Delivery charge ₹', 'default_delivery_charge', sv.default_delivery_charge, { type: 'number', min: 0 })}${A.field('Free delivery above ₹', 'default_free_delivery_threshold', sv.default_free_delivery_threshold, { type: 'number', min: 0 })}${A.field('Min order ₹', 'min_order_value', sv.min_order_value, { type: 'number', min: 0 })}</div>${A.textarea('Delivery info text (shown to customers)', 'delivery_info', sv.delivery_info, { rows: 2, max: 300 })}<input type="hidden" name="_keep_service">`, 'Restaurants and delivery areas can override these.')
    + A.card('Delivery areas', `<div class="divide-y divide-bhookzy-border/70">${zones.map((z) => `<div class="py-2 flex items-center gap-2"><span class="flex-1 min-w-0"><span class="font-bold text-sm">${esc(z.name)}</span> ${z.is_default ? A.badge('Default', 'blue') : ''}${z.is_active ? '' : A.badge('Off', 'gray')}${z.is_custom_area ? A.badge('Customer types area', 'violet') : ''}<span class="block text-[11px] text-gray-500">Delivery ${inr(z.delivery_charge)} • free above ${inr(z.free_delivery_threshold)} • min ${inr(z.min_order_value)}</span></span>${A.btn('Edit', { act: 'edit-zone', kind: 'ghost', data: `data-id="${z.id}"` })}</div>`).join('')}</div>`, A.btn('+ Add area', { act: 'new-zone', kind: 'ghost' }));
  if (t === 'business') return sform('business', 'Business, contacts & Google Maps', `<div class="grid sm:grid-cols-2 gap-3">${A.field('Business name', 'name', b.name, { required: true, max: 60 })}${A.field('Tagline', 'tagline', b.tagline, { max: 120 })}${A.field('Primary Phone (10 digits)', 'phone', b.phone, { required: true, inputmode: 'tel' })}${A.field('Email', 'email', b.email, { type: 'email', required: true })}${A.field('Address', 'address', b.address, { max: 240 })}${A.field('Google Maps link', 'maps_url', b.maps_url || '', { type: 'url', placeholder: 'https://maps.google.com/?q=...' })}${A.field('Service area text', 'service_area_text', b.service_area_text, { max: 120 })}${A.field('Contact numbers (comma separated)', 'contact_numbers_text', (b.contact_numbers && b.contact_numbers.length ? b.contact_numbers : [b.phone]).join(', '), { hint: 'Shown in website footer. Add or remove numbers separated by commas.' })}</div>`)
    + sform('whatsapp', 'WhatsApp', `<div class="grid sm:grid-cols-2 gap-3">${A.field('Order WhatsApp number', 'order_number', w.order_number, { required: true, inputmode: 'tel', hint: 'With country code, e.g. 919110062453. Orders open WhatsApp to this number.' })}${A.field('Support WhatsApp number', 'support_number', w.support_number, { required: true, inputmode: 'tel' })}</div>`)
    + sform('social', 'Social links', `<div class="grid sm:grid-cols-2 gap-3">${['instagram', 'facebook', 'youtube', 'x'].map((k) => A.field(k === 'x' ? 'X (Twitter)' : k[0].toUpperCase() + k.slice(1), k, so[k], { type: 'url', placeholder: 'https://…' })).join('')}</div>`, 'Leave blank to hide an icon.')
    + sform('footer', 'Footer', A.field('Footer text', 'text', ft.text, { max: 240 }));
  if (t === 'look') {
    const cloudStatus = cl.env_configured ? A.badge('Cloudinary Active (Env)', 'green') : (cl.cloud_name && cl.api_key && cl.has_secret) ? A.badge('Cloudinary Connected', 'green') : A.badge('Built-in DB Storage', 'blue');
    return sform('branding', 'Logo, hero photo & announcement', `${A.imageField('Website Logo', 'logo_url', br.logo_url)}${A.field('Hero headline', 'hero_title', br.hero_title, { required: true, max: 100 })}${A.textarea('Hero bullet points (one per line, max 5)', 'hero_bullets', (br.hero_bullets || []).join('\n'), { rows: 4, max: 450 })}${A.imageField('Hero photo', 'hero_image', br.hero_image)}${A.check('Show announcement banner', 'banner_enabled', br.banner_enabled)}${A.field('Banner text', 'banner_text', br.banner_text, { max: 200, placeholder: 'e.g. Flat ₹50 off this weekend — use code WEEKEND50' })}`)
      + sform('cloudinary', `Cloudinary Image Storage ${cloudStatus}`, `<div class="grid sm:grid-cols-3 gap-3">${A.field('Cloud Name', 'cloud_name', cl.cloud_name || '', { max: 100, placeholder: 'your-cloud-name' })}${A.field('API Key', 'api_key', cl.api_key || '', { max: 100, placeholder: '1234567890' })}${A.field('API Secret', 'api_secret', '', { type: 'password', max: 200, placeholder: cl.has_secret ? 'Saved (leave blank to keep)' : 'Enter API secret' })}</div>`, 'Optional: connect Cloudinary so uploaded logos, restaurant photos, and dish images are hosted on Cloudinary. Leave blank to keep storing images automatically in PostgreSQL.');
  }
  const rzpStatus = p.razorpay_enabled ? A.badge('Razorpay Active', 'green') : A.badge(`Using Manual UPI (${esc(p.upi_number || '9110062453')})`, 'blue');
  return sform('payment', `Payment, UPI & Razorpay ${rzpStatus}`, `${A.check('Cash on Delivery (COD)', 'cod_enabled', p.cod_enabled)}${A.check('Online UPI / QR Payment (Active Now)', 'upi_whatsapp_enabled', p.upi_whatsapp_enabled)}
    <div class="grid sm:grid-cols-3 gap-3">${A.field('UPI Number (10 digits)', 'upi_number', p.upi_number || '9110062453', { inputmode: 'numeric', max: 10 })}${A.field('UPI ID', 'upi_id', p.upi_id || '9110062453@upi', { max: 80, placeholder: '9110062453@upi' })}${A.field('Payee Name', 'upi_name', p.upi_name || 'Bhookzy', { max: 60 })}</div>
    ${A.imageField('Custom UPI QR image (optional — auto-generated QR used if blank)', 'upi_qr_url', p.upi_qr_url || '')}
    ${A.check('Allow customers to upload payment screenshots & UTR for manual verification', 'manual_verification_enabled', p.manual_verification_enabled !== false)}
    <div class="pt-3 mt-2 border-t border-bhookzy-border space-y-2.5">
      <div class="flex items-center justify-between gap-2"><span class="text-xs font-extrabold uppercase tracking-wider text-gray-700">Razorpay Gateway (Optional / Future Switch)</span>${p.has_razorpay_secret ? A.badge('Secret Saved', 'violet') : ''}</div>
      <p class="text-[11px] text-gray-500">Keep Razorpay unchecked while using your UPI number (<strong>${esc(p.upi_number || '9110062453')}</strong>). Whenever you want Razorpay in future, enter your Razorpay Key ID &amp; Key Secret below and enable it.</p>
      ${A.check('Enable Razorpay Online Payment Gateway', 'razorpay_enabled', p.razorpay_enabled)}
      <div class="grid sm:grid-cols-2 gap-3">${A.field('Razorpay Key ID', 'razorpay_key_id', p.razorpay_key_id || '', { max: 120, placeholder: 'rzp_live_... or rzp_test_...' })}${A.field('Razorpay Key Secret', 'razorpay_key_secret', '', { type: 'password', max: 200, placeholder: p.has_razorpay_secret ? 'Saved (leave blank to keep)' : 'Enter Razorpay key secret' })}</div>
    </div>`,
    'UPI orders stay pending until verified in the Payments tab; Razorpay orders auto-confirm on verified payment.');
}
A.submits['save-setting'] = async (f) => {
  const group = f.dataset.group; const d = A.formData(f); let body = d;
  if (group === 'hours') body = { open: d.open, close: d.close, days: [0, 1, 2, 3, 4, 5, 6].filter((x) => d['day' + x]) };
  else if (group === 'branding') body = { ...d, hero_bullets: String(d.hero_bullets || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5) };
  else if (group === 'business') {
    const nums = String(d.contact_numbers_text || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    delete body.contact_numbers_text;
    body = { ...d, contact_numbers: nums };
  }
  else if (group === 'service') { delete body._keep_service; body = { ...S.service, ...body }; }
  const btn = $('button[type=submit]', f); btn.disabled = true;
  try { const r = await A.api('/settings/' + group, { method: 'PUT', body }); S[group] = r.settings[group]; if (r.store && A.setStoreState) A.setStoreState(r.store); if (group === 'cloudinary' || group === 'payment') { const b = $('#settingsBody'); if (b) b.innerHTML = panel(A.state.st); } A.toast('Saved — live on the website'); } catch (e) { A.fail(e); } finally { btn.disabled = false; }
};
let zModal = null;
const zoneForm = (z) => `<form data-submit="save-zone" data-id="${z ? z.id : ''}" class="space-y-3">${A.field('Area name', 'name', z?.name, { required: true, max: 120 })}${A.field('Short name (shown in cart)', 'short_name', z?.short_name, { required: true, max: 60 })}<div class="grid grid-cols-3 gap-3">${A.field('Delivery ₹', 'delivery_charge', z?.delivery_charge ?? 20, { type: 'number', min: 0 })}${A.field('Free above ₹', 'free_delivery_threshold', z?.free_delivery_threshold ?? 149, { type: 'number', min: 0 })}${A.field('Min order ₹', 'min_order_value', z?.min_order_value ?? 0, { type: 'number', min: 0 })}</div>${A.field('Sort order', 'sort_order', z?.sort_order ?? zones.length + 1, { type: 'number', min: 0 })}${A.check('Active', 'is_active', z ? z.is_active : true)}${A.check('Default area', 'is_default', z?.is_default)}${A.check('Customer types their own area (for “other nearby” zones)', 'is_custom_area', z?.is_custom_area)}<div class="flex gap-2">${A.btn(z ? 'Save area' : 'Add area', { type: 'submit', cls: 'flex-1' })}${z ? A.btn('Delete', { act: 'del-zone', kind: 'danger', data: `data-id="${z.id}"` }) : ''}</div></form>`;
A.actions['new-zone'] = () => { zModal = A.modal({ title: 'New delivery area', body: zoneForm(null) }); };
A.actions['edit-zone'] = (el) => { zModal = A.modal({ title: 'Edit delivery area', body: zoneForm(zones.find((z) => String(z.id) === el.dataset.id)) }); };
A.submits['save-zone'] = async (f) => { const id = f.dataset.id; try { await A.api(id ? '/zones/' + id : '/zones', { method: id ? 'PUT' : 'POST', body: A.formData(f) }); zModal.close(); A.toast('Delivery area saved'); A.route(); } catch (e) { A.fail(e); } };
A.actions['del-zone'] = async (el) => { if (!(await A.confirm({ title: 'Delete this area?', text: 'Orders already placed are not affected.', ok: 'Delete', danger: true }))) return; try { await A.api('/zones/' + el.dataset.id, { method: 'DELETE' }); zModal.close(); A.toast('Area deleted'); A.route(); } catch (e) { A.fail(e); } };

/* ============================== Team ============================== */
let team = [];
A.pages.team = {
  async render(root) {
    const [t, rs] = await Promise.all([A.api('/team'), A.loadRestaurants(true)]); team = t.team;
    root.innerHTML = `<div class="flex items-start justify-between gap-3 mb-3"><p class="text-xs text-gray-500">Owners can do everything. <strong>Restaurant managers</strong> only see orders, menu and sales of the restaurants you give them — never other restaurants' money.</p>${A.btn('+ Add team member', { act: 'new-member', cls: 'shrink-0' })}</div>
      <div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card divide-y divide-bhookzy-border/70">${team.map((m) => `<button type="button" data-act="edit-member" data-id="${m.id}" class="w-full text-left p-3 flex items-center gap-3 hover:bg-[#FAF8F5] ${m.is_active ? '' : 'opacity-60'}"><span class="flex-1 min-w-0"><span class="block font-extrabold text-sm">${esc(m.full_name)} ${A.badge(m.role === 'owner' ? 'Owner' : 'Manager', m.role === 'owner' ? 'violet' : 'blue')} ${m.is_active ? '' : A.badge('Disabled', 'gray')}${m.id === A.user.id ? ' <span class="text-[11px] text-gray-400">(you)</span>' : ''}</span><span class="block text-[11px] text-gray-500 truncate">${esc(m.email)} • last sign-in ${m.last_login_at ? A.dt(m.last_login_at) : 'never'}${m.role === 'manager' ? ' • ' + (m.restaurant_ids.map((id) => (rs.find((r) => r.id === id) || {}).name).filter(Boolean).join(', ') || 'no restaurants') : ''}</span></span></button>`).join('')}</div>`;
  },
};
const restChecks = (sel) => (A.restaurantsCache || []).map((r) => `<label class="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-rid="${r.id}" ${sel.includes(r.id) ? 'checked' : ''} class="w-4 h-4 accent-bhookzy-orange"> ${esc(r.name)}</label>`).join('');
let tmModal = null;
A.actions['new-member'] = () => { tmModal = A.modal({ title: 'Add team member', body: `<form data-submit="save-member" class="space-y-3">${A.field('Full name', 'full_name', '', { required: true, max: 80 })}${A.field('Email (used to sign in)', 'email', '', { type: 'email', required: true })}${A.field('Temporary password', 'password', '', { type: 'password', required: true, hint: 'At least 10 characters with letters and a number. Share it privately; they can change it after signing in.', attrs: 'autocomplete="new-password"' })}${A.select('Role', 'role', [['manager', 'Restaurant manager'], ['owner', 'Owner (full access)']], 'manager', { attrs: 'data-change="role-sel"' })}<div id="mgrRests" class="p-3 rounded-xl border border-bhookzy-border space-y-1"><span class="text-xs font-bold text-gray-700">Can manage these restaurants</span>${restChecks([])}</div>${A.btn('Create account', { type: 'submit' })}</form>` }); };
A.changes['role-sel'] = (el) => { $('#mgrRests', el.closest('form')).classList.toggle('hidden', el.value === 'owner'); };
const pickedRests = (f) => $$('[data-rid]', f).filter((c) => c.checked).map((c) => Number(c.dataset.rid));
A.submits['save-member'] = async (f) => { const d = A.formData(f); try { await A.api('/team', { method: 'POST', body: { ...d, restaurant_ids: d.role === 'manager' ? pickedRests(f) : [] } }); tmModal.close(); A.toast('Account created'); A.route(); } catch (e) { A.fail(e); } };
A.actions['edit-member'] = (el) => {
  const m = team.find((x) => String(x.id) === el.dataset.id); const self = m.id === A.user.id;
  tmModal = A.modal({ title: m.full_name, body: `<form data-submit="update-member" data-id="${m.id}" class="space-y-3"><p class="text-xs text-gray-500">${esc(m.email)} • ${m.role === 'owner' ? 'Owner' : 'Restaurant manager'}</p>${A.field('Full name', 'full_name', m.full_name, { required: true, max: 80 })}
    ${m.role === 'manager' ? `<div class="p-3 rounded-xl border border-bhookzy-border space-y-1"><span class="text-xs font-bold text-gray-700">Can manage these restaurants</span>${restChecks(m.restaurant_ids)}</div>` : ''}
    ${A.field('Reset password (optional)', 'new_password', '', { type: 'password', hint: 'Leaving this blank keeps the current password. Setting one signs them out everywhere.', attrs: 'autocomplete="new-password"' })}${self ? '<p class="text-[11px] text-gray-500">You cannot disable your own account.</p>' : A.check('Account active', 'is_active', m.is_active)}${A.btn('Save', { type: 'submit' })}</form>` });
};
A.submits['update-member'] = async (f) => { const d = A.formData(f); const m = team.find((x) => String(x.id) === f.dataset.id); const body = { full_name: d.full_name }; if (d.new_password) body.new_password = d.new_password; if (d.is_active !== undefined) body.is_active = d.is_active; if (m.role === 'manager') body.restaurant_ids = pickedRests(f); try { await A.api('/team/' + m.id, { method: 'PATCH', body }); tmModal.close(); A.toast('Saved'); A.route(); } catch (e) { A.fail(e); } };

/* ============================== Activity log ============================== */
A.pages.activity = {
  async render(root) {
    const r = await A.api('/activity');
    root.innerHTML = r.activity.length ? A.card('Last 150 actions', `<div class="divide-y divide-bhookzy-border/70 text-xs">${r.activity.map((a) => `<div class="py-2 flex gap-2"><span class="w-28 shrink-0 text-gray-500">${A.dt(a.created_at)}</span><span class="flex-1 min-w-0"><strong>${esc(a.full_name || 'System')}</strong> • ${esc(String(a.action).replace(/_/g, ' '))}${a.entity ? ` <span class="text-gray-500">${esc(a.entity)}${a.entity_id ? ' #' + esc(a.entity_id) : ''}</span>` : ''}${a.details && Object.keys(a.details).length ? `<span class="block text-gray-400 truncate">${esc(JSON.stringify(a.details))}</span>` : ''}</span></div>`).join('')}</div>`) : A.card('', A.empty('📜', 'No activity yet.'));
  },
};
