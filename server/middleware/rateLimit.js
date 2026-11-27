'use strict';
// Small in-memory fixed-window rate limiter (per process). Login lockouts are additionally enforced in the database.
const { HttpError } = require('../lib/util');
const config = require('../config');

function rateLimit({ windowMs, max: baseMax, name = 'rate', message = 'Too many requests. Please slow down and try again shortly.' }) {
  const max = baseMax * config.rateLimitScale;
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.max(windowMs, 30000));
  timer.unref();
  return (req, res, next) => {
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset <= now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
    h.count++;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - h.count)));
    if (h.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return next(new HttpError(429, message, 'RATE_LIMITED'));
    }
    next();
  };
}
module.exports = { rateLimit };
