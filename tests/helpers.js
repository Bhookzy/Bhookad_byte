'use strict';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/bhookzy_test';
// The tests DROP the whole schema. Refuse to run against anything that is not clearly a throw-away test database.
if (!/test/i.test(new URL(process.env.DATABASE_URL).pathname)) throw new Error('Refusing to run: the test database name must contain "test" (these tests erase all data).');
process.env.DATABASE_SSL = process.env.TEST_DATABASE_SSL || 'disable';
process.env.LOG_LEVEL = 'error';
process.env.RATE_LIMIT_SCALE = process.env.RATE_LIMIT_SCALE || '1000';

const db = require('../server/db');
const { migrate } = require('../server/scripts/migrate');
const { seedAll } = require('../server/scripts/seed');
const { createApp } = require('../server/index');
const { createAdmin } = require('../server/lib/admins');

async function resetDb({ allDay = true } = {}) {
  await db.query('DROP SCHEMA public CASCADE');
  await db.query('CREATE SCHEMA public');
  await migrate({ quiet: true });
  await seedAll({ quiet: true });
  if (allDay) await db.query(`UPDATE restaurant_hours SET opens_at = '00:00', closes_at = '23:59', is_closed = FALSE`);
  require('../server/lib/settings').invalidate();
}

async function startServer() {
  const app = createApp();
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, server, base, close: () => new Promise((r) => server.close(r)) };
}

/** Tiny HTTP client with a cookie jar. Sends an Origin header like a browser on the same site. */
function client(base, { origin } = {}) {
  const jar = new Map();
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  async function call(method, path, body, headers = {}) {
    const h = { ...headers };
    if (body !== undefined && !(body instanceof FormData)) h['content-type'] = 'application/json';
    const ck = cookieHeader();
    if (ck && !h.cookie) h.cookie = ck;
    if (method !== 'GET') h.origin = origin === undefined ? base : origin;
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : (body instanceof FormData ? body : JSON.stringify(body)), redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (!val || /Expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(name); else jar.set(name, val);
    }
    const ct = res.headers.get('content-type') || '';
    let data;
    if (ct.includes('json')) data = await res.json();
    else if (ct.startsWith('text/') || ct.includes('xml')) data = await res.text();
    else data = Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers, setCookie: sc };
  }
  return {
    get: (p, h) => call('GET', p, undefined, h), post: (p, b, h) => call('POST', p, b ?? {}, h), put: (p, b) => call('PUT', p, b),
    patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p, undefined),
    raw: call, get cookie() { return cookieHeader(); }, clearCookies() { jar.clear(); },
  };
}

let custSeq = 0;
async function customerClient(base, { name, email, phone, password = 'UserPass123' } = {}) {
  const n = ++custSeq;
  const c = client(base);
  const payload = {
    full_name: name || `Test Customer ${n}`,
    email: email || `cust${n}.${Date.now()}@bhookzy.test`,
    phone: phone || `98${String(10000000 + n).slice(-8)}`,
    password,
  };
  const r = await c.post('/api/auth/signup', payload);
  if (r.status !== 201) throw new Error(`customer signup failed: ${r.status} ${JSON.stringify(r.data)}`);
  c.user = r.data.user;
  c.credentials = payload;
  return c;
}

async function adminClient(base, email = 'owner@bhookzy.test', password = 'Bhookzy-Test-2026') {
  const c = client(base);
  const r = await c.post('/api/admin/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`admin login failed: ${r.status} ${JSON.stringify(r.data)}`);
  return c;
}

let seq = 0;
const key = () => `test-key-${Date.now()}-${++seq}-abcdefghij`;
const customer = (over = {}) => ({ name: 'Rahul Kumar', phone: '9876543210', ...over });
const address = (over = {}) => ({ tag: 'Home', house: 'House 12, Morabadi', landmark: 'Near Gate 2', instructions: 'Call on arrival', ...over });

/** Build a valid order payload for a product (by name fragment). */
async function orderPayload(target, { name = 'Crispy Veg Classic Burger', qty = 1, coupon, payment = 'cod', phone, variantIndex, addons = 0, over = {} } = {}) {
  const menu = typeof target === 'string'
    ? await (await fetch(`${target}/api/menu`)).json()
    : (await target.get('/api/menu')).data;
  const p = menu.products.find((x) => x.name.includes(name));
  if (!p) throw new Error(`product ${name} not found`);
  const v = p.variants[variantIndex ?? p.variants.length - 1];
  return {
    menu, product: p,
    body: {
      restaurant_id: p.restaurant_id, zone_id: menu.zones[0].id, payment_method: payment, coupon_code: coupon,
      items: [{ product_id: p.id, variant_id: v.id, qty, spice: p.spice_options.length ? 'Medium' : '', addon_ids: p.addons.slice(0, addons).map((a) => a.id) }],
      customer: customer(phone ? { phone } : {}), address: address(), idempotency_key: key(), ...over,
    },
  };
}

module.exports = { db, resetDb, startServer, client, customerClient, adminClient, createAdmin, key, orderPayload, customer, address };
