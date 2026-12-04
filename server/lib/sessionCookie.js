'use strict';
const config = require('../config');

const ADMIN_COOKIE = 'bkz_admin';
const CUST_COOKIE = 'bkz_cust';
const FB_COOKIE = '__session';

function cookieOptions() {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/' };
}

function parseFbSession(raw) {
  const out = { admin: null, customer: null };
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === 'a' && v) out.admin = decodeURIComponent(v);
    if (k === 'c' && v) out.customer = decodeURIComponent(v);
  }
  return out;
}

function encodeFbSession(obj) {
  const parts = [];
  if (obj.admin) parts.push(`a=${encodeURIComponent(obj.admin)}`);
  if (obj.customer) parts.push(`c=${encodeURIComponent(obj.customer)}`);
  return parts.join('&');
}

function getSessionToken(req, kind) {
  if (!req.cookies) return null;
  if (config.useFirebaseSessionCookie) {
    const parsed = parseFbSession(req.cookies[FB_COOKIE]);
    return parsed[kind] || null;
  }
  const name = kind === 'admin' ? ADMIN_COOKIE : CUST_COOKIE;
  return req.cookies[name] || null;
}

function setSessionCookie(req, res, kind, token, maxAgeMs) {
  if (config.useFirebaseSessionCookie) {
    const parsed = parseFbSession(req.cookies && req.cookies[FB_COOKIE]);
    parsed[kind] = token;
    const encoded = encodeFbSession(parsed);
    res.cookie(FB_COOKIE, encoded, { ...cookieOptions(), maxAge: maxAgeMs });
    return;
  }
  const name = kind === 'admin' ? ADMIN_COOKIE : CUST_COOKIE;
  res.cookie(name, token, { ...cookieOptions(), maxAge: maxAgeMs });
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
  const name = kind === 'admin' ? ADMIN_COOKIE : CUST_COOKIE;
  res.clearCookie(name, cookieOptions());
}

module.exports = {
  ADMIN_COOKIE,
  CUST_COOKIE,
  FB_COOKIE,
  cookieOptions,
  getSessionToken,
  setSessionCookie,
  clearSessionCookie,
};
