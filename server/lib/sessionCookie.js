'use strict';
const config = require('../config');

const ADMIN_COOKIE = 'bkz_admin';
const CUST_COOKIE = 'bkz_cust';
const PARTNER_COOKIE = 'bkz_partner';
const RESTAURANT_COOKIE = 'bkz_rest_partner';
const FB_COOKIE = '__session';

function cookieOptions() {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/' };
}

function parseFbSession(raw) {
  const out = { admin: null, customer: null, partner: null, restaurant_partner: null };
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === 'a' && v) out.admin = decodeURIComponent(v);
    if (k === 'c' && v) out.customer = decodeURIComponent(v);
    if (k === 'p' && v) out.partner = decodeURIComponent(v);
    if (k === 'rp' && v) out.restaurant_partner = decodeURIComponent(v);
  }
  return out;
}

function encodeFbSession(obj) {
  const parts = [];
  if (obj.admin) parts.push(`a=${encodeURIComponent(obj.admin)}`);
  if (obj.customer) parts.push(`c=${encodeURIComponent(obj.customer)}`);
  if (obj.partner) parts.push(`p=${encodeURIComponent(obj.partner)}`);
  if (obj.restaurant_partner) parts.push(`rp=${encodeURIComponent(obj.restaurant_partner)}`);
  return parts.join('&');
}

function cookieName(kind) {
  if (kind === 'admin') return ADMIN_COOKIE;
  if (kind === 'partner') return PARTNER_COOKIE;
  if (kind === 'restaurant_partner') return RESTAURANT_COOKIE;
  return CUST_COOKIE;
}

function getSessionToken(req, kind) {
  if (!req.cookies) return null;
  if (config.useFirebaseSessionCookie) {
    const parsed = parseFbSession(req.cookies[FB_COOKIE]);
    return parsed[kind] || null;
  }
  return req.cookies[cookieName(kind)] || null;
}

function setSessionCookie(req, res, kind, token, maxAgeMs) {
  if (config.useFirebaseSessionCookie) {
    const parsed = parseFbSession(req.cookies && req.cookies[FB_COOKIE]);
    parsed[kind] = token;
    const encoded = encodeFbSession(parsed);
    res.cookie(FB_COOKIE, encoded, { ...cookieOptions(), maxAge: maxAgeMs });
    return;
  }
  res.cookie(cookieName(kind), token, { ...cookieOptions(), maxAge: maxAgeMs });
}

function clearSessionCookie(req, res, kind) {
  if (config.useFirebaseSessionCookie) {
    const parsed = parseFbSession(req.cookies && req.cookies[FB_COOKIE]);
    parsed[kind] = null;
    const encoded = encodeFbSession(parsed);
    if (encoded) {
      res.cookie(FB_COOKIE, encoded, { ...cookieOptions(), maxAge: config.customerSessionTtlDays * 86400 * 1000 });
    } else {
      res.clearCookie(FB_COOKIE, cookieOptions());
    }
    return;
  }
  res.clearCookie(cookieName(kind), cookieOptions());
}

module.exports = {
  ADMIN_COOKIE,
  CUST_COOKIE,
  PARTNER_COOKIE,
  RESTAURANT_COOKIE,
  FB_COOKIE,
  cookieOptions,
  getSessionToken,
  setSessionCookie,
  clearSessionCookie,
};
