'use strict';
/**
 * Vercel Serverless entry point.
 *
 * Wraps the Express app so every HTTP request is handled by the same
 * routes, middleware and static-file logic as the standalone server.
 *
 * On the first cold-start the handler runs migrations + seed automatically
 * (guarded by pg_advisory_lock so concurrent instances are safe).
 */
const { createApp } = require('../server/index');
const config = require('../server/config');

let app = null;
let booted = false;

async function boot() {
  if (booted) return;
  booted = true;
  try {
    if (config.autoMigrate) {
      await require('../server/scripts/migrate').migrate({ quiet: true });
    }
    // Seed once if the database is empty (same logic as start() in server/index.js)
    if (config.autoSeed) {
      const db = require('../server/db');
      const { rows } = await db.query(
        `SELECT (SELECT count(*)::int FROM restaurants) AS n, EXISTS (SELECT 1 FROM store_settings WHERE key = 'seeded') AS done`
      );
      if (rows[0].n === 0 && !rows[0].done) {
        console.log('[seed] Empty database — loading starter menu…');
        await require('../server/scripts/seed').seedAll();
        await db.query(`INSERT INTO store_settings(key, value) VALUES ('seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`);
      }
    }
    // Bootstrap admin if env vars are set
    const { email, password, name } = config.bootstrapAdmin;
    if (email && password) {
      const db = require('../server/db');
      const { rows } = await db.query('SELECT count(*)::int AS n FROM admin_users');
      if (rows[0].n === 0) {
        const { createAdmin } = require('../server/lib/admins');
        await createAdmin({ email, password, name, role: 'owner' });
        console.log(`[bootstrap] Owner account created for ${email}`);
      }
    }
  } catch (err) {
    console.error('[boot]', err.message);
    booted = false;   // retry on next request
    throw err;
  }
}

module.exports = async (req, res) => {
  try {
    await boot();
    if (!app) app = createApp();
    return app(req, res);
  } catch (err) {
    console.error('[vercel]', err);
    if (!res.headersSent) {
      res.status(503).json({
        error: 'Service temporarily unavailable',
        hint: !config.databaseUrl
          ? 'DATABASE_URL environment variable is not set. Add it in Vercel → Settings → Environment Variables.'
          : `Database connection failed: ${err.message}`,
      });
    }
  }
};
