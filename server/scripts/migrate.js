'use strict';
// Applies SQL files in server/migrations in order. Safe to run repeatedly and from several instances at once.
const fs = require('fs');
const path = require('path');
const db = require('../db');

const DIR = path.join(__dirname, '..', 'migrations');

async function migrate({ quiet = false } = {}) {
  const log = (...a) => { if (!quiet) console.log('[migrate]', ...a); };
  const client = await db.getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    let applied = 0;
    for (const f of files) {
      if (done.has(f)) continue;
      log('applying', f);
      const sql = fs.readFileSync(path.join(DIR, f), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await client.query('COMMIT');
        applied++;
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${f} failed: ${err.message}`);
      }
    }
    log(applied ? `${applied} migration(s) applied` : 'database is up to date');
    return applied;
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(727001)'); } catch (_) { /* ignore */ }
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate().then(() => db.close()).catch((e) => { console.error(e.message); process.exit(1); });
}
