'use strict';

// Compatibility entrypoint for older deployment scripts that invoke
// apps/api/server.js. The canonical application and startup lifecycle live in
// src/server.js; keep this wrapper to avoid maintaining a second server.
require('./src/server');
