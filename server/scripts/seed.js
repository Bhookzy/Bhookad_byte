'use strict';
// Loads the original Bhookzy catalogue (270 dishes), the 3 kitchens, delivery zones, coupons and starter reviews.
// Idempotent: it only INSERTS rows that do not exist yet and never overwrites edits made in the admin panel.
const path = require('path');
const db = require('../db');
const { migrate } = require('./migrate');
const { slugify } = require('../lib/util');
const { bumpMenuVersion } = require('../lib/settings');

const SEED = require(path.join(__dirname, '..', '..', 'data', 'menu.seed.json'));

const RESTAURANTS = [
  {
    key: 'CDH', slug: 'chaap-di-hatti', name: 'Chaap Di Hatti',
    description: 'Partner store — complete 100% pure veg tandoori menu: soya chaap, paneer & mushroom tikka, rolls, kurkure momos, biryani and rich gravies.',
    cuisine_text: 'Tandoori Chaap | Rolls | Kurkure Momos | Biryani',
    logo_url: '/chaapdihatti.jpg', is_featured: true, sort_order: 1, rating: 4.8, rating_count_text: '2.1K+ Reviews',
    est_delivery_min: 25, est_delivery_max: 30, prep_time_min: 20,
  },
  {
    key: 'STD', slug: 'bhookzy-kitchen', name: 'Bhookzy Kitchen',
    description: "Bhookzy's own pure-veg kitchen — burgers, dosa, pav bhaji, chaat, pasta, sandwiches, shakes and more.",
    cuisine_text: 'Burgers | Dosa | Pav Bhaji | Chaat | Shakes',
    logo_url: null, is_featured: false, sort_order: 2, rating: null, rating_count_text: null,
    est_delivery_min: 25, est_delivery_max: 35, prep_time_min: 15,
  },
  {
    key: 'MP', slug: 'momos-point', name: "Momo's Point",
    description: 'Classic street-style steamed, fried and kurkure momos with fiery red garlic chutney.',
    cuisine_text: 'Steam Momos | Fried Momos | Kurkure Momos',
    logo_url: null, is_featured: false, sort_order: 3, rating: null, rating_count_text: null,
    est_delivery_min: 25, est_delivery_max: 35, prep_time_min: 15,
  },
];

const ZONES = [
  { name: 'Kanke Road (Near Cambrian School / CMPDI)', short_name: 'Kanke Road, Morabadi, Ranchi', is_default: true, is_custom_area: false, sort_order: 1 },
  { name: 'Morabadi (Maidan / Tagore Hill / DSPMU Area)', short_name: 'Morabadi, Ranchi (3 KM)', is_default: false, is_custom_area: false, sort_order: 2 },
  { name: 'Other Nearby Ranchi Area (Within 3 KM)', short_name: 'Ranchi 3 KM Zone', is_default: false, is_custom_area: true, sort_order: 3 },
];

const COUPONS = [
  { code: 'RANCHI20', description: 'Flat ₹20 OFF on orders ₹149 or above', type: 'flat', value: 20, max: null, min: 149 },
  { code: 'BHOOKZY15', description: 'Flat 15% OFF (up to ₹60) on any pure-veg order', type: 'percent', value: 15, max: 60, min: 1 },
];

const REVIEWS = [
  { name: 'Rahul Verma • Kanke Road', rating: 5, comment: 'Chaap Di Hatti Malai Chaap & Kurkure Momos arrived piping hot in 25 minutes!' },
  { name: 'Priya Singh • Morabadi', rating: 5, comment: '100% hygienic pure veg packaging & authentic Masala Dosa. Free delivery above ₹149!' },
];

const DEFAULT_ADDONS = [{ name: 'Extra Cheese Slice / Mayo', price: 20, cost: 10 }, { name: 'Extra Red Garlic & Mint Chutney', price: 10, cost: 3 }];
const NO_SPICE_CATEGORIES = new Set(['Shakes, Cold Coffee & Drinks']);
const SPICE = ['Mild', 'Medium', 'Extra Spicy'];

async function seedAll({ quiet = false } = {}) {
  const log = (...a) => { if (!quiet) console.log('[seed]', ...a); };
  await migrate({ quiet: true });
  const stats = { restaurants: 0, categories: 0, products: 0, zones: 0, coupons: 0, reviews: 0 };

  await db.tx(async (c) => {
    // ---- restaurants + hours
    const rid = {};
    for (const r of RESTAURANTS) {
      const ins = await c.query(
        `INSERT INTO restaurants (slug, name, description, cuisine_text, logo_url, address, area, phone, is_featured, sort_order,
                                  rating, rating_count_text, est_delivery_min, est_delivery_max, prep_time_min)
         VALUES ($1,$2,$3,$4,$5,'Kanke Road & Morabadi, Ranchi','Ranchi','9110062453',$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (slug) DO NOTHING RETURNING id`,
        [r.slug, r.name, r.description, r.cuisine_text, r.logo_url, r.is_featured, r.sort_order, r.rating,
          r.rating_count_text, r.est_delivery_min, r.est_delivery_max, r.prep_time_min]);
      if (ins.rows[0]) {
        stats.restaurants++;
        rid[r.key] = ins.rows[0].id;
        for (let d = 0; d < 7; d++) {
          await c.query('INSERT INTO restaurant_hours(restaurant_id, day_of_week, opens_at, closes_at) VALUES ($1,$2,$3,$4)', [rid[r.key], d, '17:00', '22:30']);
        }
      } else {
        rid[r.key] = (await c.query('SELECT id FROM restaurants WHERE slug=$1', [r.slug])).rows[0].id;
      }
    }

    // ---- categories (per restaurant, ordered by first appearance)
    const catId = {};
    const catOrder = {};
    for (const it of SEED.items) {
      const k = `${it.vendor}|${it.category}`;
      if (catOrder[k] === undefined) catOrder[k] = Object.keys(catOrder).filter((x) => x.startsWith(it.vendor + '|')).length;
    }
    for (const k of Object.keys(catOrder)) {
      const [vendor, name] = k.split('|');
      const ins = await c.query(
        `INSERT INTO restaurant_categories (restaurant_id, name, slug, image_url, sort_order)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (restaurant_id, slug) DO NOTHING RETURNING id`,
        [rid[vendor], name, slugify(name), SEED.categoryImages[name] || null, catOrder[k] + 1]);
      if (ins.rows[0]) { stats.categories++; catId[k] = ins.rows[0].id; }
      else catId[k] = (await c.query('SELECT id FROM restaurant_categories WHERE restaurant_id=$1 AND slug=$2', [rid[vendor], slugify(name)])).rows[0].id;
    }

    // ---- products
    for (const it of SEED.items) {
      const noSpice = NO_SPICE_CATEGORIES.has(it.category);
      const ins = await c.query(
        `INSERT INTO products (restaurant_id, category_id, legacy_id, name, description, keywords, image_url, food_type,
                               is_bestseller, is_featured, spice_options, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'veg',$8,$9,$10,$11)
         ON CONFLICT (legacy_id) DO NOTHING RETURNING id`,
        [rid[it.vendor], catId[`${it.vendor}|${it.category}`], it.legacyId, it.name, it.description, it.keywords, it.image,
          it.bestseller, it.featured, noSpice ? [] : SPICE, it.sort]);
      if (!ins.rows[0]) continue;
      stats.products++;
      const pid = ins.rows[0].id;
      let i = 0;
      for (const v of it.variants) {
        await c.query(
          `INSERT INTO product_variants (product_id, label, mrp, price, cost, sort_order, is_default) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [pid, v.label, v.mrp, v.price, v.cost || 0, i, i === it.variants.length - 1]);   // default = the "Full" size, like the old site
        i++;
      }
      if (!noSpice) {
        let j = 0;
        for (const a of DEFAULT_ADDONS) await c.query('INSERT INTO product_addons(product_id,name,price,cost,sort_order) VALUES ($1,$2,$3,$4,$5)', [pid, a.name, a.price, a.cost, j++]);
      }
      await c.query('INSERT INTO product_availability(product_id) VALUES ($1)', [pid]);
    }

    // ---- delivery zones
    const zc = (await c.query('SELECT count(*)::int AS n FROM delivery_zones')).rows[0].n;
    if (zc === 0) {
      for (const z of ZONES) {
        await c.query(
          `INSERT INTO delivery_zones(name, short_name, delivery_charge, free_delivery_threshold, is_default, is_custom_area, sort_order)
           VALUES ($1,$2,20,149,$3,$4,$5)`, [z.name, z.short_name, z.is_default, z.is_custom_area, z.sort_order]);
        stats.zones++;
      }
    }

    // ---- coupons
    for (const cp of COUPONS) {
      const r = await c.query(
        `INSERT INTO coupons(code, description, discount_type, discount_value, max_discount, min_order, per_customer_limit)
         VALUES ($1,$2,$3,$4,$5,$6,1) ON CONFLICT (upper(code)) DO NOTHING RETURNING id`,
        [cp.code, cp.description, cp.type, cp.value, cp.max, cp.min]);
      if (r.rows[0]) stats.coupons++;
    }

    // ---- starter reviews (from the original site) — only on a brand-new database
    const rc = (await c.query('SELECT count(*)::int AS n FROM reviews')).rows[0].n;
    if (rc === 0) {
      for (const rv of REVIEWS) {
        await c.query(`INSERT INTO reviews(customer_name, rating, comment, status) VALUES ($1,$2,$3,'approved')`, [rv.name, rv.rating, rv.comment]);
        stats.reviews++;
      }
    }
    await bumpMenuVersion(c);
  });

  log('done', JSON.stringify(stats));
  return stats;
}

module.exports = { seedAll, RESTAURANTS };

if (require.main === module) {
  seedAll().then(() => db.close()).catch((e) => { console.error(e); process.exit(1); });
}
