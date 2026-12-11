'use strict';
const QRCode = require('qrcode');

function buildUpiLink({ upiId, payeeName, amount, orderCode }) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: payeeName || 'Bhookzy',
    cu: 'INR',
  });
  if (amount > 0) params.set('am', String(Number(amount).toFixed(2)));
  if (orderCode) params.set('tn', `Order ${orderCode}`);
  return `upi://pay?${params.toString()}`;
}

async function buildUpiPayload(paymentSettings, { amount = 0, orderCode = '' } = {}) {
  const number = String(paymentSettings.upi_number || '9110062453').trim();
  const upiId = String(paymentSettings.upi_id || `${number}@upi`).trim();
  const payeeName = String(paymentSettings.upi_name || 'Bhookzy').trim();
  const upiLink = buildUpiLink({ upiId, payeeName, amount, orderCode });
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(upiLink, { width: 220, margin: 1, errorCorrectionLevel: 'M' });
  } catch (_) {
    qrDataUrl = '';
  }
  return {
    number,
    upi_id: upiId,
    payee_name: payeeName,
    amount: Number(amount) || 0,
    order_code: orderCode || '',
    upi_link: upiLink,
    qr_data_url: qrDataUrl,
    custom_qr_url: paymentSettings.upi_qr_url || '',
    manual_verification_enabled: paymentSettings.manual_verification_enabled !== false,
  };
}

module.exports = { buildUpiLink, buildUpiPayload };
