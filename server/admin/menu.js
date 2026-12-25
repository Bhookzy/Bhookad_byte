'use strict';
const express = require('express');
const multer = require('multer');
const db = require('../db');
const config = require('../config');
const { asyncH, parse, slugify, notFound, conflict, forbidden, badRequest } = require('../lib/util');
const { z, text, optText, money, id, bool, imageUrl, timeStr } = require('../lib/schemas');
const { assertRestaurantAccess, audit } = require('../middleware/auth');
const { bumpMenuVersion } = require('../lib/settings');
const { saveImage } = require('../lib/media');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
const changed = async (req, c) => { await bumpMenuVersion(c); req.app.locals.invalidateMenuCache(); };

// ---------------------------------------------------------------------------------------------------------
// Image upload (stored in the database, resized to WebP)
// ---------------------------------------------------------------------------------------------------------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
router.post('/upload', rateLimit({ windowMs: 3600_000, max: 200, name: 'upload' }), upload.single('image'), asyncH(async (req, res) => {
  if (!req.file) throw badRequest('Choose an image to upload.', 'NO_FILE');
  const img = await saveImage(req.file.buffer, req.admin.id);
  await audit(req, 'upload_image', 'media', img.id, { bytes: img.bytes });
  res.status(201).json({ url: img.url, thumb_url: `${img.url}/thumb`, width: img.width, height: img.height });
}));

// ---------------------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------------------
const catSchema = z.object({ restaurant_id: id, name: text(2, 60), image_url: imageUrl, is_active: bool.default(true) });

router.get('/categories', asyncH(async (req, res) => {
  const params = []; let where = 'TRUE';
  if (req.query.restaurant_id) { assertRestaurantAccess(req, Number(req.query.restaurant_id)); params.push(Number(req.query.restaurant_id)); where += ` AND c.restaurant_id = $${params.length}`; }
  if (!req.scope.all) { params.push(req.scope.restaurantIds.length ? req.scope.restaurantIds : [0]); where += ` AND c.restaurant_id = ANY($${params.length})`; }
  const rows = (await db.query(
    `SELECT c.*, (SELECT count(*)::int FROM products p WHERE p.category_id = c.id) AS item_count
       FROM restaurant_categories c WHERE ${where} ORDER BY c.restaurant_id, c.sort_order, c.id`, params)).rows;
  res.json({ categories: rows });
}));

async function uniqueCatSlug(c, restaurantId, name, exceptId) {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const r = await c.query('SELECT id FROM restaurant_categories WHERE restaurant_id = $1 AND slug = $2 AND ($3::bigint IS NULL OR id <> $3)', [restaurantId, slug, exceptId || null]);
    if (!r.rows[0]) return slug;
  }
  return `${base}-${Date.now()}`;
}

router.post('/categories', asyncH(async (req, res) => {
  const b = parse(catSchema, req.body);
  assertRestaurantAccess(req, b.restaurant_id);
  const row = await db.tx(async (c) => {
    const slug = await uniqueCatSlug(c, b.restaurant_id, b.name);
    const order = (await c.query('SELECT COALESCE(max(sort_order),0)+1 AS n FROM restaurant_categories WHERE restaurant_id = $1', [b.restaurant_id])).rows[0].n;
    const r = (await c.query(
      `INSERT INTO restaurant_categories(restaurant_id, name, slug, image_url, is_active, sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [b.restaurant_id, b.name, slug, b.image_url, b.is_active, order])).rows[0];
    await changed(req, c);
    return r;
  });
  await audit(req, 'category_create', 'category', row.id, { name: row.name });
  res.status(201).json({ category: row });
}));

router.put('/categories/:id', asyncH(async (req, res) => {
  const cid = parse(id, req.params.id);
  const b = parse(catSchema.omit({ restaurant_id: true }), req.body);
  const cur = (await db.query('SELECT * FROM restaurant_categories WHERE id = $1', [cid])).rows[0];
  if (!cur) throw notFound('Category not found');
  assertRestaurantAccess(req, cur.restaurant_id);
  const row = await db.tx(async (c) => {
    const slug = b.name === cur.name ? cur.slug : await uniqueCatSlug(c, cur.restaurant_id, b.name, cid);
    const r = (await c.query('UPDATE restaurant_categories SET name=$2, slug=$3, image_url=$4, is_active=$5 WHERE id=$1 RETURNING *', [cid, b.name, slug, b.image_url, b.is_active])).rows[0];
    await changed(req, c);
    return r;
  });
  await audit(req, 'category_update', 'category', cid);
  res.json({ category: row });
}));

router.post('/categories/reorder', asyncH(async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).min(1).max(300) }), req.body);
  await db.tx(async (c) => {
    const rows = (await c.query('SELECT id, restaurant_id FROM restaurant_categories WHERE id = ANY($1)', [ids])).rows;
    for (const r of rows) assertRestaurantAccess(req, r.restaurant_id);
    for (let i = 0; i < ids.length; i++) await c.query('UPDATE restaurant_categories SET sort_order = $2 WHERE id = $1', [ids[i], (i + 1) * 10]);
    await changed(req, c);
  });
  res.json({ ok: true });
}));

router.delete('/categories/:id', asyncH(async (req, res) => {
  const cid = parse(id, req.params.id);
  const cur = (await db.query('SELECT * FROM restaurant_categories WHERE id = $1', [cid])).rows[0];
  if (!cur) throw notFound('Category not found');
  assertRestaurantAccess(req, cur.restaurant_id);
  const n = (await db.query('SELECT count(*)::int AS n FROM products WHERE category_id = $1', [cid])).rows[0].n;
  if (n > 0) throw conflict(`"${cur.name}" still has ${n} dish${n === 1 ? '' : 'es'}. Move or delete them first — or just disable the category to hide it.`, 'CATEGORY_NOT_EMPTY');
  await db.query('DELETE FROM restaurant_categories WHERE id = $1', [cid]);
  await changed(req, db);
  await audit(req, 'category_delete', 'category', cid, { name: cur.name });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------------------------------------
const variantSchema = z.object({
  id: id.optional().nullable(), label: text(1, 40), mrp: money, price: money, cost: money.default(0), is_active: bool.default(true),
}).refine((v) => v.price <= v.mrp, { message: 'Selling price cannot be higher than the MRP', path: ['price'] });
const addonSchema = z.object({ id: id.optional().nullable(), name: text(1, 60), price: money, cost: money.default(0), is_active: bool.default(true) });
const productSchema = z.object({
  restaurant_id: id, category_id: id, name: text(2, 120), description: optText(500, true), keywords: optText(300),
  image_url: imageUrl, food_type: z.enum(['veg', 'vegan', 'non_veg', 'egg', 'other']).default('veg'),
  is_bestseller: bool.default(false), is_featured: bool.default(false), is_active: bool.default(true),
  prep_time_min: z.union([z.null(), z.literal(''), z.coerce.number().int().min(0).max(240)]).optional().transform((v) => (v === '' || v === undefined ? null : v)),
  spice_options: z.array(text(1, 24)).max(6).default([]),
  variants: z.array(variantSchema).min(1, 'Add at least one size / price').max(8),
  addons: z.array(addonSchema).max(20).default([]),
  availability: z.object({
    in_stock: bool.default(true),
    available_from: z.union([z.null(), z.literal(''), timeStr]).optional().transform((v) => v || null),
    available_to: z.union([z.null(), z.literal(''), timeStr]).optional().transform((v) => v || null),
    unavailable_until: z.union([z.null(), z.literal(''), z.string().datetime({ offset: true })]).optional().transform((v) => v || null),
  }).default({ in_stock: true }),
});

const PRODUCT_LIST_SQL = `
  SELECT p.id, p.restaurant_id, r.name AS restaurant_name, p.category_id, c.name AS category_name, p.name, p.image_url, p.is_active,
         p.is_bestseller, p.is_featured, p.food_type, p.sort_order, COALESCE(a.in_stock, TRUE) AS in_stock,
         (SELECT json_agg(json_build_object('id', v.id, 'label', v.label, 'price', v.price, 'mrp', v.mrp, 'cost', v.cost, 'is_active', v.is_active) ORDER BY v.sort_order, v.id)
            FROM product_variants v WHERE v.product_id = p.id) AS variants
    FROM products p JOIN restaurants r ON r.id = p.restaurant_id JOIN restaurant_categories c ON c.id = p.category_id
    LEFT JOIN product_availability a ON a.product_id = p.id`;

router.get('/products', asyncH(async (req, res) => {
  const q = req.query; const params = []; let where = 'TRUE';
  if (q.restaurant_id) { assertRestaurantAccess(req, Number(q.restaurant_id)); params.push(Number(q.restaurant_id)); where += ` AND p.restaurant_id = $${params.length}`; }
  if (!req.scope.all) { params.push(req.scope.restaurantIds.length ? req.scope.restaurantIds : [0]); where += ` AND p.restaurant_id = ANY($${params.length})`; }
  if (q.category_id) { params.push(Number(q.category_id)); where += ` AND p.category_id = $${params.length}`; }
  if (q.status === 'active') where += ' AND p.is_active';
  else if (q.status === 'inactive') where += ' AND NOT p.is_active';
  else if (q.status === 'out_of_stock') where += ' AND COALESCE(a.in_stock, TRUE) = FALSE';
  else if (q.status === 'bestseller') where += ' AND p.is_bestseller';
  else if (q.status === 'veg') where += ` AND p.food_type IN ('veg','vegan')`;
  else if (q.status === 'non_veg') where += ` AND p.food_type IN ('non_veg','egg')`;
  if (q.food_type && ['veg', 'vegan', 'non_veg', 'egg', 'other'].includes(q.food_type)) {
    params.push(q.food_type); where += ` AND p.food_type = $${params.length}`;
  }
  if (q.q) { params.push(`%${String(q.q).slice(0, 60).replace(/[%_\\]/g, '\\$&')}%`); where += ` AND (p.name ILIKE $${params.length} OR p.keywords ILIKE $${params.length})`; }
  const total = (await db.query(`SELECT count(*)::int AS n FROM products p LEFT JOIN product_availability a ON a.product_id = p.id WHERE ${where}`, params)).rows[0].n;
  const pageSize = Math.min(200, Math.max(1, parseInt(q.page_size, 10) || 50));
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  params.push(pageSize, (page - 1) * pageSize);
  const rows = (await db.query(`${PRODUCT_LIST_SQL} WHERE ${where} ORDER BY p.restaurant_id, c.sort_order, p.sort_order, p.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
  res.json({ products: rows, total, page, page_size: pageSize });
}));

async function loadProduct(pid) {
  const p = (await db.query('SELECT * FROM products WHERE id = $1', [pid])).rows[0];
  if (!p) throw notFound('Dish not found');
  const [variants, addons, av] = await Promise.all([
    db.query('SELECT id, label, mrp, price, cost, is_active, is_default FROM product_variants WHERE product_id = $1 ORDER BY sort_order, id', [pid]),
    db.query('SELECT id, name, price, cost, is_active FROM product_addons WHERE product_id = $1 ORDER BY sort_order, id', [pid]),
    db.query('SELECT in_stock, available_from, available_to, unavailable_until FROM product_availability WHERE product_id = $1', [pid]),
  ]);
  return {
    ...p, variants: variants.rows, addons: addons.rows,
    availability: av.rows[0] ? { ...av.rows[0], available_from: av.rows[0].available_from && String(av.rows[0].available_from).slice(0, 5), available_to: av.rows[0].available_to && String(av.rows[0].available_to).slice(0, 5) } : { in_stock: true, available_from: null, available_to: null, unavailable_until: null },
  };
}

router.get('/products/:id', asyncH(async (req, res) => {
  const p = await loadProduct(parse(id, req.params.id));
  assertRestaurantAccess(req, p.restaurant_id);
  res.json({ product: p });
}));

async function saveProduct(req, c, pid, b) {
  const cat = (await c.query('SELECT restaurant_id FROM restaurant_categories WHERE id = $1', [b.category_id])).rows[0];
  if (!cat || cat.restaurant_id !== b.restaurant_id) throw badRequest('That category does not belong to this restaurant.', 'VALIDATION', { category_id: 'Pick a category from this restaurant' });
  let row;
  if (pid) {
    row = (await c.query(
      `UPDATE products SET restaurant_id=$2, category_id=$3, name=$4, description=$5, keywords=$6, image_url=$7, food_type=$8, is_bestseller=$9,
              is_featured=$10, is_active=$11, prep_time_min=$12, spice_options=$13 WHERE id=$1 RETURNING id`,
      [pid, b.restaurant_id, b.category_id, b.name, b.description, b.keywords, b.image_url, b.food_type, b.is_bestseller, b.is_featured, b.is_active, b.prep_time_min, b.spice_options])).rows[0];
    if (!row) throw notFound('Dish not found');
  } else {
    const order = (await c.query('SELECT COALESCE(max(sort_order),0)+10 AS n FROM products WHERE restaurant_id = $1', [b.restaurant_id])).rows[0].n;
    row = (await c.query(
      `INSERT INTO products(restaurant_id, category_id, name, description, keywords, image_url, food_type, is_bestseller, is_featured, is_active, prep_time_min, spice_options, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [b.restaurant_id, b.category_id, b.name, b.description, b.keywords, b.image_url, b.food_type, b.is_bestseller, b.is_featured, b.is_active, b.prep_time_min, b.spice_options, order])).rows[0];
    pid = row.id;
  }
  // variants: update by id, insert new, delete removed (order history keeps its own snapshots)
  const keepV = b.variants.filter((v) => v.id).map((v) => v.id);
  await c.query('DELETE FROM product_variants WHERE product_id = $1 AND NOT (id = ANY($2))', [pid, keepV]);
  const activeIdx = b.variants.map((v, i) => (v.is_active ? i : -1)).filter((i) => i >= 0);
  if (!activeIdx.length) throw badRequest('At least one size must stay active.', 'VALIDATION');
  const defIdx = activeIdx[activeIdx.length - 1];
  for (let i = 0; i < b.variants.length; i++) {
    const v = b.variants[i];
    if (v.id) {
      const r = await c.query('UPDATE product_variants SET label=$3, mrp=$4, price=$5, cost=$6, sort_order=$7, is_default=$8, is_active=$9 WHERE id=$1 AND product_id=$2', [v.id, pid, v.label, v.mrp, v.price, v.cost, i, i === defIdx, v.is_active]);
      if (!r.rowCount) throw badRequest('A size no longer exists. Reload and try again.', 'VALIDATION');
    } else {
      await c.query('INSERT INTO product_variants(product_id, label, mrp, price, cost, sort_order, is_default, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [pid, v.label, v.mrp, v.price, v.cost, i, i === defIdx, v.is_active]);
    }
  }
  const keepA = b.addons.filter((a) => a.id).map((a) => a.id);
  await c.query('DELETE FROM product_addons WHERE product_id = $1 AND NOT (id = ANY($2))', [pid, keepA]);
  for (let i = 0; i < b.addons.length; i++) {
    const a = b.addons[i];
    if (a.id) await c.query('UPDATE product_addons SET name=$3, price=$4, cost=$5, sort_order=$6, is_active=$7 WHERE id=$1 AND product_id=$2', [a.id, pid, a.name, a.price, a.cost, i, a.is_active]);
    else await c.query('INSERT INTO product_addons(product_id, name, price, cost, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6)', [pid, a.name, a.price, a.cost, i, a.is_active]);
  }
  const av = b.availability;
  await c.query(
    `INSERT INTO product_availability(product_id, in_stock, available_from, available_to, unavailable_until) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (product_id) DO UPDATE SET in_stock=EXCLUDED.in_stock, available_from=EXCLUDED.available_from, available_to=EXCLUDED.available_to, unavailable_until=EXCLUDED.unavailable_until`,
    [pid, av.in_stock, av.available_from, av.available_to, av.unavailable_until]);
  await changed(req, c);
  return pid;
}

router.post('/products', asyncH(async (req, res) => {
  const b = parse(productSchema, req.body);
  assertRestaurantAccess(req, b.restaurant_id);
  const pid = await db.tx((c) => saveProduct(req, c, null, b));
  await audit(req, 'product_create', 'product', pid, { name: b.name });
  res.status(201).json({ product: await loadProduct(pid) });
}));

router.put('/products/:id', asyncH(async (req, res) => {
  const pid = parse(id, req.params.id);
  const b = parse(productSchema, req.body);
  const cur = (await db.query('SELECT restaurant_id FROM products WHERE id = $1', [pid])).rows[0];
  if (!cur) throw notFound('Dish not found');
  assertRestaurantAccess(req, cur.restaurant_id);
  assertRestaurantAccess(req, b.restaurant_id);
  await db.tx((c) => saveProduct(req, c, pid, b));
  await audit(req, 'product_update', 'product', pid, { name: b.name });
  res.json({ product: await loadProduct(pid) });
}));

// quick toggles from the list view
router.patch('/products/:id/quick', asyncH(async (req, res) => {
  const pid = parse(id, req.params.id);
  const b = parse(z.object({ is_active: bool.optional(), in_stock: bool.optional(), is_bestseller: bool.optional(), is_featured: bool.optional() }), req.body);
  const cur = (await db.query('SELECT restaurant_id FROM products WHERE id = $1', [pid])).rows[0];
  if (!cur) throw notFound('Dish not found');
  assertRestaurantAccess(req, cur.restaurant_id);
  await db.tx(async (c) => {
    const sets = []; const vals = [pid];
    for (const k of ['is_active', 'is_bestseller', 'is_featured']) if (b[k] !== undefined) { vals.push(b[k]); sets.push(`${k} = $${vals.length}`); }
    if (sets.length) await c.query(`UPDATE products SET ${sets.join(', ')} WHERE id = $1`, vals);
    if (b.in_stock !== undefined) {
      await c.query(`INSERT INTO product_availability(product_id, in_stock, unavailable_until) VALUES ($1,$2,NULL)
                     ON CONFLICT (product_id) DO UPDATE SET in_stock = EXCLUDED.in_stock, unavailable_until = NULL`, [pid, b.in_stock]);
    }
    await changed(req, c);
  });
  res.json({ ok: true });
}));

router.post('/products/bulk', asyncH(async (req, res) => {
  const b = parse(z.object({ ids: z.array(id).min(1).max(500), action: z.enum(['enable', 'disable', 'in_stock', 'out_of_stock', 'delete']) }), req.body);
  await db.tx(async (c) => {
    const rows = (await c.query('SELECT id, restaurant_id FROM products WHERE id = ANY($1)', [b.ids])).rows;
    for (const r of rows) assertRestaurantAccess(req, r.restaurant_id);
    const ids = rows.map((r) => r.id);
    if (b.action === 'enable' || b.action === 'disable') await c.query('UPDATE products SET is_active = $2 WHERE id = ANY($1)', [ids, b.action === 'enable']);
    else if (b.action === 'delete') await c.query('DELETE FROM products WHERE id = ANY($1)', [ids]);
    else {
      await c.query(`INSERT INTO product_availability(product_id, in_stock) SELECT x, $2 FROM unnest($1::bigint[]) x
                     ON CONFLICT (product_id) DO UPDATE SET in_stock = EXCLUDED.in_stock, unavailable_until = NULL`, [ids, b.action === 'in_stock']);
    }
    await changed(req, c);
  });
  await audit(req, `product_bulk_${b.action}`, 'product', null, { count: b.ids.length });
  res.json({ ok: true, count: b.ids.length });
}));

router.post('/products/reorder', asyncH(async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).min(1).max(500) }), req.body);
  await db.tx(async (c) => {
    const rows = (await c.query('SELECT id, restaurant_id FROM products WHERE id = ANY($1)', [ids])).rows;
    for (const r of rows) assertRestaurantAccess(req, r.restaurant_id);
    for (let i = 0; i < ids.length; i++) await c.query('UPDATE products SET sort_order = $2 WHERE id = $1', [ids[i], (i + 1) * 10]);
    await changed(req, c);
  });
  res.json({ ok: true });
}));

router.delete('/products/:id', asyncH(async (req, res) => {
  const pid = parse(id, req.params.id);
  const cur = (await db.query('SELECT restaurant_id, name FROM products WHERE id = $1', [pid])).rows[0];
  if (!cur) throw notFound('Dish not found');
  assertRestaurantAccess(req, cur.restaurant_id);
  await db.query('DELETE FROM products WHERE id = $1', [pid]);   // order history keeps its own snapshot of name/price
  await changed(req, db);
  await audit(req, 'product_delete', 'product', pid, { name: cur.name });
  res.json({ ok: true });
}));

module.exports = router;
