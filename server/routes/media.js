'use strict';
const express = require('express');
const db = require('../db');
const { asyncH, notFound } = require('../lib/util');

const router = express.Router();
const ID = /^[A-Za-z0-9_-]{6,40}$/;

async function serve(req, res, column) {
  if (!ID.test(req.params.id)) throw notFound();
  const { rows } = await db.query(`SELECT mime, ${column} AS body FROM media WHERE id = $1`, [req.params.id]);
  if (!rows[0] || !rows[0].body) throw notFound();
  res.set({
    'Content-Type': rows[0].mime,
    'Cache-Control': 'public, max-age=31536000, immutable',   // ids are random and never reused
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(rows[0].body);
}
router.get('/:id', asyncH((req, res) => serve(req, res, 'data')));
router.get('/:id/thumb', asyncH((req, res) => serve(req, res, 'COALESCE(thumb, data)')));

module.exports = router;
