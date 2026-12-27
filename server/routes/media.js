'use strict';
const express = require('express');
const db = require('../db');
const { asyncH, notFound } = require('../lib/util');

const router = express.Router();
const ID = /^[A-Za-z0-9_-]{6,40}$/;

// Bounded in-memory cache for frequently requested dish thumbnails & icons inside warm instances
const MAX_ITEMS = 80;
const MAX_BYTES = 160 * 1024;
const mediaCache = new Map();

function cacheGet(key) {
  const hit = mediaCache.get(key);
  if (!hit) return null;
  mediaCache.delete(key);
  mediaCache.set(key, hit);
  return hit;
}

function cacheSet(key, val) {
  if (!val?.body || val.body.length > MAX_BYTES) return;
  if (mediaCache.size >= MAX_ITEMS) {
    const oldest = mediaCache.keys().next().value;
    if (oldest) mediaCache.delete(oldest);
  }
  mediaCache.set(key, val);
}

async function serve(req, res, column, cacheKeyPrefix) {
  if (!ID.test(req.params.id)) throw notFound();
  const key = `${cacheKeyPrefix}:${req.params.id}`;
  let hit = cacheGet(key);
  if (!hit) {
    const { rows } = await db.query(`SELECT mime, ${column} AS body FROM media WHERE id = $1`, [req.params.id]);
    if (!rows[0] || !rows[0].body) throw notFound();
    hit = { mime: rows[0].mime, body: rows[0].body };
    cacheSet(key, hit);
  }
  res.set({
    'Content-Type': hit.mime,
    'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(hit.body);
}

router.get('/:id', asyncH((req, res) => serve(req, res, 'data', 'full')));
router.get('/:id/thumb', asyncH((req, res) => serve(req, res, 'COALESCE(thumb, data)', 'thumb')));

module.exports = router;
