'use strict';
const config = require('../config');
const { HttpError } = require('../lib/util');

function notFoundApi(req, res, next) {
  next(new HttpError(404, 'Not found', 'NOT_FOUND'));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.status || 500;
  let code = err.code || 'SERVER_ERROR';
  let message = err.message;
  if (err.type === 'entity.too.large') { status = 413; code = 'TOO_LARGE'; message = 'Request is too large.'; }
  else if (err.type === 'entity.parse.failed') { status = 400; code = 'BAD_JSON'; message = 'Invalid JSON.'; }
  else if (err.name === 'MulterError') { status = 400; code = 'UPLOAD_ERROR'; message = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large.' : 'Upload failed.'; }
  else if (!(err instanceof HttpError)) {
    // Postgres constraint violations are the caller's fault (duplicate / referenced rows), not a crash
    if (err.code === '23505') { status = 409; code = 'DUPLICATE'; message = 'That already exists.'; }
    else if (err.code === '23503') { status = 409; code = 'IN_USE'; message = 'That is still in use by other records.'; }
    else if (err.code === '23514') { status = 400; code = 'INVALID_VALUE'; message = 'One of the values is not allowed.'; }
    else if (err.code === '22P02' || err.code === '22003' || err.code === '22007') { status = 400; code = 'INVALID_VALUE'; message = 'Invalid value.'; }
    else { status = 500; code = 'SERVER_ERROR'; message = 'Something went wrong on our side. Please try again.'; }
  }
  if (status >= 500) console.error(`[error] ${req.id || ''} ${req.method} ${req.originalUrl}`, err);
  else if (config.logLevel === 'debug' && status !== 404) console.warn(`[warn ] ${req.method} ${req.originalUrl} -> ${status} ${code}: ${err.message}`);
  if (res.headersSent) return;
  const body = { error: { code, message } };
  if (err.details) body.error.details = err.details;
  if (status >= 500 && req.id) body.error.request_id = req.id;
  res.status(status).json(body);
}

module.exports = { notFoundApi, errorHandler };
