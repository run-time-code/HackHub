'use strict';

const logger = require('../utils/logger');

// Central error handler. Must be registered last, after all routes.
// Any controller/service can call next(err) with err.status / err.code.
function errorHandler(err, req, res, _next) {
  const status = Number(err.status || err.statusCode || 500);
  const safeStatus = [400, 403, 413, 404, 500].includes(status) ? status : 500;
  const codeByStatus = {
    400: 'BAD_REQUEST',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    413: 'PAYLOAD_TOO_LARGE',
    500: 'INTERNAL_ERROR',
  };
  const code = safeStatus === 500
    ? 'INTERNAL_ERROR'
    : (typeof err.code === 'string' ? err.code : codeByStatus[safeStatus]);
  const messageByStatus = {
    400: 'Request is invalid',
    403: 'Request is forbidden',
    404: 'Resource not found',
    413: 'Request payload is too large',
    500: 'Something went wrong',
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
          : messageByStatus[safeStatus]),
    },
    requestId: req.id,
  });
}

module.exports = errorHandler;
