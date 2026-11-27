'use strict';
// Imports data that lived only in the OLD single-file website's browser storage (orders, customers, reviews and menu edits).
//   node server/scripts/import-legacy.js legacy-export.json --dry-run     (preview — nothing is written)
//   node server/scripts/import-legacy.js legacy-export.json               (import for real)
// How to produce legacy-export.json: see docs/MIGRATING_FROM_OLD_SITE.md.
//
// Safe by design: re-running it never duplicates orders; it never overwrites a price/photo you have already changed in
// the admin panel; imported payments stay "Pending" (nothing is ever marked paid automatically).
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { migrate } = require('./migrate');
const { randomToken, slugify } = require('../lib/util');
const { saveImage } = require('../lib/media');
const { bumpMenuVersion } = require('../lib/settings');

const SEED = require(path.join(__dirname, '..', '..', 'data', 'menu.seed.json'));
const SAMPLE_REVIEWS = new Set(['Rahul Verma • Kanke Road', 'Priya Singh • Morabadi']);   // demo testimonials shipped with the old site
const key = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? n : null; };
const seedByName = new Map(SEED.items.map((i) => [key(i.name), i]));

function mapStatus(s) {
  const t = String(s || '');
  if (/deliver/i.test(t)) return 'delivered';
  if (/cancel/i.test(t)) return 'cancelled';
  if (/confirm/i.test(t) && !/pending/i.test(t)) return 'confirmed';
  return 'new';
}

async function resolveImage(value, dry, rep) {
  const v = String(value || '').trim();
  if (!v) return null;
  if (/^https:\/\//i.test(v) && v.length <= 600) return v;
  const m = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) return null;
  rep.photos++;
  if (dry) return '/media/dry-run';
  try { return (await saveImage(Buffer.from(m[1], 'base64'), null)).url; } catch (e) { rep.warnings.push(`A photo could not be converted (${e.message}); skipped.`); rep.photos--; return null; }
}

async function importMenu(c, menu, dry, rep) {
  const restaurants = (await c.query('SELECT id, slug FROM restaurants')).rows;
  const rBySlug = new Map(restaurants.map((r) => [r.slug, r.id]));
  const products = (await c.query('SELECT id, name, restaurant_id, image_url FROM products')).rows;
  const byName = new Map(products.map((p) => [key(p.name), p]));
  for (const it of menu) {
    const name = String(it.name || '').trim(); if (!name) continue;
    const p = byName.get(key(name)); const seed = seedByName.get(key(name));
    const legacyVariants = [{ label: it.halfLabel || 'Half', sell: int(it.sellHalf), mrp: int(it.mrpHalf), cost: int(it.costHalf) }, { label: it.fullLabel || 'Full', sell: int(it.sellFull), mrp: int(it.mrpFull), cost: int(it.costFull) }];
    if (p) {
      let changed = false;
      const vs = (await c.query('SELECT id, label, mrp, price, cost FROM product_variants WHERE product_id = $1 ORDER BY sort_order, id', [p.id])).rows;
      const pairs = vs.length === 1 ? [[vs[0], legacyVariants[1], 0]] : vs.length >= 2 ? [[vs[0], legacyVariants[0], 0], [vs[vs.length - 1], legacyVariants[1], vs.length - 1]] : [];
      for (const [v, lv, idx] of pairs) {
        if (lv.sell === null || lv.mrp === null || lv.sell > lv.mrp) continue;
        const sv = seed && seed.variants[Math.min(idx, seed.variants.length - 1)];
        const untouched = sv && v.mrp === sv.mrp && v.price === sv.price && v.cost === sv.cost;      // not edited in the new admin yet
        if (v.mrp === lv.mrp && v.price === lv.sell && v.cost === (lv.cost ?? v.cost)) continue;
        if (!untouched) { rep.warnings.push(`"${name}": price was already changed in the new admin — kept the new price.`); continue; }
        await c.query('UPDATE product_variants SET mrp = $2, price = $3, cost = $4 WHERE id = $1', [v.id, lv.mrp, lv.sell, lv.cost ?? v.cost]);
        changed = true;
      }
      if (it.inStock === false) {
        const av = (await c.query('SELECT in_stock FROM product_availability WHERE product_id = $1', [p.id])).rows[0];
        if (!av || av.in_stock) { await c.query(`INSERT INTO product_availability(product_id, in_stock) VALUES ($1, FALSE) ON CONFLICT (product_id) DO UPDATE SET in_stock = FALSE`, [p.id]); changed = true; }
      }
      const img = String(it.image || '').trim();
      if (img && img !== (seed && seed.image) && (!p.image_url || p.image_url === (seed && seed.image))) {
        const url = await resolveImage(img, dry, rep); if (url) { await c.query('UPDATE products SET image_url = $2 WHERE id = $1', [p.id, url]); changed = true; }
      }
      if (changed) rep.menuUpdated++;
    } else {
      // a dish you added in the old admin: create it under the matching kitchen
      const slug = SEED.vendors[it.vendor] || 'bhookzy-kitchen'; const rid = rBySlug.get(slug) || restaurants[0].id;
      const catName = String(it.category || 'Other').trim() || 'Other';
      let cat = (await c.query('SELECT id FROM restaurant_categories WHERE restaurant_id = $1 AND lower(name) = lower($2)', [rid, catName])).rows[0];
      if (!cat) cat = (await c.query(`INSERT INTO restaurant_categories(restaurant_id, name, slug, sort_order) VALUES ($1,$2,$3,(SELECT COALESCE(max(sort_order),0)+1 FROM restaurant_categories WHERE restaurant_id = $1)) RETURNING id`, [rid, catName, `${slugify(catName)}-${Date.now() % 10000}`])).rows[0];
      const usable = legacyVariants.filter((v) => v.sell !== null && v.mrp !== null && v.sell <= v.mrp);
      if (!usable.length) { rep.warnings.push(`"${name}": no valid price found; not created.`); continue; }
      const two = it.hasPortion && usable.length === 2;
      const vlist = two ? usable : [{ ...usable[usable.length - 1], label: 'Regular' }];
      const image = await resolveImage(it.image, dry, rep);
      const np = (await c.query(
        `INSERT INTO products(restaurant_id, category_id, name, description, keywords, image_url, food_type, is_bestseller, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,'veg',$7,(SELECT COALESCE(max(sort_order),0)+10 FROM products WHERE restaurant_id = $1)) RETURNING id`,
        [rid, cat.id, name.slice(0, 120), String(it.desc || '').slice(0, 500) || null, String(it.keywords || '').slice(0, 300) || null, image, !!it.bestseller])).rows[0];
      for (let i = 0; i < vlist.length; i++) await c.query('INSERT INTO product_variants(product_id, label, mrp, price, cost, sort_order, is_default) VALUES ($1,$2,$3,$4,$5,$6,$7)', [np.id, vlist[i].label, vlist[i].mrp, vlist[i].sell, vlist[i].cost ?? 0, i, i === vlist.length - 1]);
      if (it.inStock === false) await c.query('INSERT INTO product_availability(product_id, in_stock) VALUES ($1, FALSE)', [np.id]);
      rep.menuCreated++;
    }
  }
}

async function importOrders(c, orders, users, dry, rep) {
  const restaurants = (await c.query('SELECT id, name FROM restaurants ORDER BY sort_order, id')).rows;
  const rName = new Map(restaurants.map((r) => [r.id, r.name]));
  const products = (await c.query('SELECT id, name, restaurant_id FROM products')).rows;
  const byName = new Map(products.map((p) => [key(p.name), p]));
  const variants = (await c.query('SELECT id, product_id, label, cost FROM product_variants ORDER BY sort_order, id')).rows;
  const zones = (await c.query('SELECT id, name FROM delivery_zones')).rows;
  const upsertCustomer = async (name, phone, when) => (await c.query(
    `INSERT INTO customers(phone, name, last_order_at) VALUES ($1,$2,$3) ON CONFLICT (phone) DO UPDATE SET last_order_at = GREATEST(customers.last_order_at, EXCLUDED.last_order_at) RETURNING id, (xmax = 0) AS inserted`,
    [phone, String(name || 'Customer').slice(0, 80), when || null])).rows[0];

  for (const u of users) {
    const phone = String(u.phone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(phone)) continue;
    const r = await upsertCustomer(u.name, phone, null); if (r.inserted) rep.customers++;
  }
  for (const o of orders) {
    const code = String(o.orderId || '').toUpperCase();
    const phone = String(o.customerPhone || '').replace(/\D/g, '').slice(-10);
    if (!/^BKZ-\d{6}$/.test(code) || !/^[6-9]\d{9}$/.test(phone) || !Array.isArray(o.items) || !o.items.length) { rep.ordersSkipped++; rep.warnings.push(`Order ${code || '(no id)'} skipped: incomplete data.`); continue; }
    if ((await c.query('SELECT 1 FROM orders WHERE order_code = $1', [code])).rows[0]) { rep.ordersSkipped++; continue; }
    const when = new Date(o.timestamp); const createdAt = Number.isNaN(+when) ? new Date() : when;
    const cust = await upsertCustomer(o.customerName, phone, createdAt); if (cust.inserted) rep.customers++;

    const lines = o.items.map((it) => {
      const raw = String(it.name || '').trim(); const m = /^(.*?)\s*\((Half|Full|Regular)\)\s*$/i.exec(raw);
      const p = byName.get(key(raw)) || (m && byName.get(key(m[1]))) || null;
      const qty = Math.max(1, int(it.qty) || 1); const unit = int(it.unitPrice) ?? 0;
      const vs = p ? variants.filter((v) => v.product_id === p.id) : [];
      const v = (m && vs.find((x) => key(x.label) === key(m[2]))) || vs[vs.length - 1] || null;
      return { p, v, label: m ? m[2] : (v ? v.label : 'Regular'), name: (p ? p.name : (m ? m[1] : raw)).slice(0, 160), qty, unit, spice: it.spice ? String(it.spice).slice(0, 30) : null, addons: Array.isArray(it.addons) ? it.addons : [] };
    });
    const rid = (lines.find((l) => l.p) || {}).p ? lines.find((l) => l.p).p.restaurant_id : restaurants[0].id;
    const subtotal = lines.reduce((s, l) => s + l.unit * l.qty, 0);
    const mrpTotal = Math.max(subtotal, int(o.itemMrpTotal) || subtotal);
    const coupon = Math.min(int(o.promoDiscount) || 0, subtotal); const delivery = int(o.deliveryFee) || 0;
    const total = subtotal - coupon + delivery;
    const notes = [`Imported from the old website (legacy order ${code}).`, int(o.grandTotal) !== null && int(o.grandTotal) !== total ? `Legacy total was ₹${int(o.grandTotal)}; recalculated from the items.` : '', o.accountType ? `Legacy account type: ${o.accountType}` : ''].filter(Boolean).join(' ');
    const full = String(o.fullAddress || '').trim(); const lm = /\(Landmark:\s*(.*?)\)\s*$/i.exec(full);
    const house = (lm ? full.slice(0, lm.index) : full).replace(/,\s*$/, '').trim().slice(0, 200) || 'Address not recorded';
    const zone = zones.find((z) => full.toLowerCase().includes(z.name.toLowerCase()));
    const status = mapStatus(o.status); const pay = o.paymentMode === 'COD' ? 'cod' : 'upi_whatsapp';
    const cost = lines.reduce((s, l) => s + (l.v ? l.v.cost * l.qty : 0), 0);

    const ord = (await c.query(
      `INSERT INTO orders(order_code, restaurant_id, restaurant_name, customer_id, customer_name, customer_phone, address_tag, address_house, address_area, address_landmark, zone_id, status,
          mrp_total, subtotal, item_discount, coupon_discount, delivery_fee, total, est_ingredient_cost, payment_method, idempotency_key, tracking_token, internal_notes, source,
          created_at, confirmed_at, delivered_at, cancelled_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'legacy_import',$24,$25,$26,$27) RETURNING id`,
      [code, rid, rName.get(rid), cust.id, String(o.customerName || 'Customer').slice(0, 80), phone, ['Home', 'Work', 'Other'].includes(o.addressTag) ? o.addressTag : 'Home', house, zone ? zone.name : 'Ranchi', lm ? lm[1].slice(0, 120) : null, zone ? zone.id : null, status,
        mrpTotal, subtotal, mrpTotal - subtotal, coupon, delivery, total, cost, pay, `legacy-${code}`, randomToken(24), notes,
        createdAt, ['confirmed', 'delivered'].includes(status) ? createdAt : null, status === 'delivered' ? createdAt : null, status === 'cancelled' ? createdAt : null])).rows[0];
    for (const l of lines) {
      await c.query(
        `INSERT INTO order_items(order_id, restaurant_id, product_id, variant_id, product_name, variant_label, spice, addons, qty, unit_price, unit_mrp, unit_cost, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)`,
        [ord.id, l.p ? l.p.restaurant_id : rid, l.p ? l.p.id : null, l.v ? l.v.id : null, l.name, l.label, l.spice, JSON.stringify(l.addons.map((a) => ({ id: null, name: String(a).slice(0, 60), price: 0, cost: 0 }))), l.qty, l.unit, l.unit, l.v ? l.v.cost : 0, l.unit * l.qty]);
    }
    await c.query(`INSERT INTO payments(order_id, method, status, amount_due, amount_received) VALUES ($1,$2,'pending',$3,0)`, [ord.id, pay, total]);
    await c.query(`INSERT INTO order_status_history(order_id, from_status, to_status, note, created_at) VALUES ($1,NULL,$2,'Imported from the old website',$3)`, [ord.id, status, createdAt]);
    rep.orders++;
  }
}

async function importReviews(c, reviews, rep) {
  for (const r of reviews) {
    const name = String(r.name || '').trim(); const comment = String(r.text || '').trim(); const stars = Math.min(5, Math.max(1, int(r.stars) || 0));
    if (!name || !comment || !int(r.stars) || SAMPLE_REVIEWS.has(name)) continue;
    if ((await c.query('SELECT 1 FROM reviews WHERE customer_name = $1 AND comment = $2', [name.slice(0, 80), comment.slice(0, 600)])).rows[0]) continue;
    await c.query(`INSERT INTO reviews(customer_name, rating, comment, status) VALUES ($1,$2,$3,'pending')`, [name.slice(0, 80), stars, comment.slice(0, 600)]);
    rep.reviews++;
  }
}

(async () => {
  const file = process.argv[2]; const dry = process.argv.includes('--dry-run');
  if (!file || file.startsWith('--')) { console.log('Usage: node server/scripts/import-legacy.js <legacy-export.json> [--dry-run]\nSee docs/MIGRATING_FROM_OLD_SITE.md'); process.exit(1); }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`Could not read ${file}: ${e.message}`); process.exit(1); }
  const arr = (v) => (Array.isArray(v) ? v : []);
  const rep = { customers: 0, orders: 0, ordersSkipped: 0, reviews: 0, menuUpdated: 0, menuCreated: 0, photos: 0, warnings: [] };
  try {
    await migrate({ quiet: true });
    if (!(await db.query('SELECT 1 FROM restaurants LIMIT 1')).rows[0]) throw new Error('No restaurants found. Run "npm run seed" (or start the server once) before importing.');
    await db.tx(async (c) => {
      if (arr(data.menu).length) await importMenu(c, arr(data.menu), dry, rep);
      await importOrders(c, arr(data.orders), arr(data.users), dry, rep);
      await importReviews(c, arr(data.reviews), rep);
      if (dry) throw new Error('__DRY_RUN__');
      await bumpMenuVersion(c);
    });
  } catch (e) {
    if (e.message !== '__DRY_RUN__') { console.error(`Import failed — nothing was changed.\n${e.stack || e.message}`); await db.close(); process.exit(1); }
  }
  console.log(`${dry ? 'DRY RUN — nothing was saved.\n' : ''}Orders imported: ${rep.orders} (skipped ${rep.ordersSkipped} already-present/invalid)\nCustomers added: ${rep.customers}\nReviews queued for approval: ${rep.reviews}\nMenu: ${rep.menuUpdated} dishes updated, ${rep.menuCreated} created, ${rep.photos} photos converted`);
  if (rep.warnings.length) console.log(`\nNotes:\n - ${[...new Set(rep.warnings)].slice(0, 40).join('\n - ')}`);
  await db.close();
})();
