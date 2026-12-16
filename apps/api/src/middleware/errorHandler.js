'use strict';

const logger = require('../utils/logger');

// Central error handler. Must be registered last, after all routes.
// Any controller/service can call next(err) with err.status / err.code.
function errorHandler(err, req, res, _next) {
  const status = Number(err.status || err.statusCode || 500);
  const safeStatus = Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : 500;
  const codeByStatus = {
    401: 'UNAUTHORIZED',
    400: 'BAD_REQUEST',
    409: 'CONFLICT',
    403: 'FORBIDDEN',
    410: 'GONE',
    404: 'NOT_FOUND',
    413: 'PAYLOAD_TOO_LARGE',
    429: 'RATE_LIMITED',
    500: 'INTERNAL_ERROR',
    503: 'SERVICE_UNAVAILABLE',
  };
  const code = safeStatus === 500
    ? 'INTERNAL_ERROR'
    : (typeof err.code === 'string' ? err.code : (codeByStatus[safeStatus] || 'HTTP_ERROR'));
  const messageByStatus = {
    401: 'Authentication is required',
    400: 'Request is invalid',
    409: 'The request conflicts with current state',
    403: 'Request is forbidden',
    410: 'The resource is no longer available',
    404: 'Resource not found',
    413: 'Request payload is too large',
    429: 'Too many requests',
    500: 'Something went wrong',
    503: 'The service is temporarily unavailable',
  };

  logger.error(
    {
      requestId: req.id,
      status: safeStatus,
      code,
      errorType: err.name || 'Error',
    },
    'request failed'
  );

  res.status(safeStatus).json({
    success: false,
    error: {
      code,
      message: safeStatus === 500
        ? messageByStatus[safeStatus]
        : (typeof err.message === 'string'
            && err.message.length <= 300
            && !/(mongodb|mongoose|bson|cast to|internal|stack|app[/]s|src[/])/i.test(err.message)
          ? err.message
          : (messageByStatus[safeStatus] || 'Request failed')),
    },
    requestId: req.id,
  });
}

module.exports = errorHandler;
