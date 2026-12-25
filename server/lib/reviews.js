'use strict';
const crypto = require('crypto');
const db = require('../db');
const { badRequest, notFound, conflict } = require('./util');
const { bumpMenuVersion } = require('./settings');

const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Submit a post-delivery rating, public app review (shown on website/app under that hotel/restaurant),
 * and/or private feedback (shown directly to the restaurant/hotel partner dashboard).
 */
async function submitDeliveredOrderReview({ orderCode, userId = null, phone = null, trackingToken = null, rating, comment = '', feedbackText = '' }) {
  const code = String(orderCode || '').trim().toUpperCase();
  if (!/^BKZ-\d{6}$/.test(code)) throw notFound('Order not found.');

  const cleanComment = String(comment || '').trim().slice(0, 500);
  const cleanFeedback = String(feedbackText || '').trim().slice(0, 600);
  const stars = Number(rating);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw badRequest('Please choose a rating between 1 and 5 stars.', 'VALIDATION');
  }
  if (cleanComment.length < 2 && cleanFeedback.length < 2) {
    throw badRequest('Please write a review for the app or feedback for the kitchen.', 'VALIDATION');
  }

  return db.tx(async (client) => {
    const order = (await client.query(
      `SELECT id, order_code, restaurant_id, restaurant_name, user_id, customer_name, customer_phone, tracking_token, status
         FROM orders WHERE order_code = $1 FOR UPDATE`,
      [code],
    )).rows[0];
    if (!order) throw notFound('Order not found.');

    const owns = userId
      ? order.user_id === userId
      : ((trackingToken && safeEq(trackingToken, order.tracking_token)) || (phone && safeEq(phone, order.customer_phone)));
    if (!owns) throw notFound('Order not found.');

    if (order.status !== 'delivered') {
      throw conflict('You can submit a review and kitchen feedback after your order is delivered.', 'ORDER_NOT_DELIVERED');
    }

    const existing = (await client.query('SELECT id FROM reviews WHERE order_id = $1 LIMIT 1', [order.id])).rows[0];
    if (existing) {
      throw conflict('You have already rated and reviewed this order.', 'ALREADY_REVIEWED');
    }

    // Verified delivered-order reviews with public text publish immediately to the app; feedback-only stays hidden from public list.
    const status = cleanComment.length >= 2 ? 'approved' : 'hidden';
    const ins = (await client.query(
      `INSERT INTO reviews (
         restaurant_id, order_id, order_code, user_id, customer_phone, customer_name,
         rating, comment, feedback_text, is_verified_order, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,$10)
       RETURNING id, restaurant_id, order_id, order_code, customer_name, rating, comment, feedback_text, is_verified_order, status, created_at`,
      [
        order.restaurant_id,
        order.id,
        order.order_code,
        order.user_id || userId || null,
        order.customer_phone,
        order.customer_name,
        stars,
        cleanComment,
        cleanFeedback || null,
        status,
      ],
    )).rows[0];

    if (status === 'approved') {
      await bumpMenuVersion(client);
    }

    return {
      review: {
        rating: ins.rating,
        comment: ins.comment,
        feedback_text: ins.feedback_text,
        partner_reply: null,
        created_at: ins.created_at,
      },
      published_to_app: status === 'approved',
      sent_to_restaurant: Boolean(cleanFeedback || status === 'approved'),
      restaurant_name: order.restaurant_name,
    };
  });
}

module.exports = { submitDeliveredOrderReview };
