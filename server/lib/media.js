'use strict';
const crypto = require('crypto');
const sharp = require('sharp');
const db = require('../db');
const config = require('../config');
const { getSettings } = require('./settings');
const { badRequest, randomId } = require('./util');

function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'gif';
  return null;   // SVG and everything else is refused (SVG can carry scripts)
}

async function resolveCloudinary() {
  if (config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret) {
    return config.cloudinary;
  }
  if (config.env === 'test') return null;
  try {
    const s = await getSettings();
    const c = s.cloudinary || {};
    if (c.cloud_name && c.api_key && c.api_secret) {
      return { cloudName: c.cloud_name, apiKey: c.api_key, apiSecret: c.api_secret };
    }
  } catch (_) { /* ignore */ }
  return null;
}

async function uploadToCloudinary(buffer, cloud) {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = 'bhookzy';
  const signature = crypto
    .createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}${cloud.apiSecret}`)
    .digest('hex');

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'image/webp' }), 'upload.webp');
  form.append('api_key', cloud.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud.cloudName)}/image/upload`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.secure_url) {
    throw new Error((data.error && data.error.message) || 'Cloudinary upload failed');
  }
  return {
    id: data.public_id,
    url: data.secure_url,
    thumb_url: data.secure_url,
    width: data.width,
    height: data.height,
    bytes: data.bytes || buffer.length,
    storage: 'cloudinary',
  };
}

/** Validates the real file type, resizes to WebP, and stores on Cloudinary (when configured) or in PostgreSQL media table. */
async function saveImage(buffer, userId) {
  if (!sniff(buffer)) throw badRequest('Please upload a JPG, PNG, WebP or GIF image.', 'BAD_IMAGE');
  let main; let thumb;
  try {
    const base = sharp(buffer, { limitInputPixels: 50_000_000 }).rotate();
    main = await base.clone().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
    thumb = await base.clone().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
  } catch (_) {
    throw badRequest('That image could not be read. Try a different file.', 'BAD_IMAGE');
  }

  const cloud = await resolveCloudinary();
  if (cloud) {
    return uploadToCloudinary(main.data, cloud);
  }

  const id = randomId(9);
  await db.query(
    `INSERT INTO media(id, mime, data, thumb, width, height, bytes, created_by) VALUES ($1,'image/webp',$2,$3,$4,$5,$6,$7)`,
    [id, main.data, thumb, main.info.width, main.info.height, main.data.length, userId || null]);
  return { id, url: `/media/${id}`, thumb_url: `/media/${id}/thumb`, width: main.info.width, height: main.info.height, bytes: main.data.length, storage: 'database' };
}

module.exports = { saveImage, sniff };
