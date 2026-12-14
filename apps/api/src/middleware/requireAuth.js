'use strict';

const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const config = require('../config');
const User = require('../../models/User');

// Verifies the login session for the new API surface and attaches
// req.user = { id, email, role }.
//
// Accepts the httpOnly `accessToken` cookie issued by the login API as well
// as `Authorization: Bearer <token>`, verified against every configured
// secret so both token issuers keep working until auth is unified.
// Failures use the shared { success:false, error:{code,message} } envelope.
function extractToken(req) {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }
  if (req.cookies && typeof req.cookies.accessToken === 'string') {
    return req.cookies.accessToken;
  }
  return null;
}

function secrets() {
  return [config.jwtSecret, process.env.ACCESS_TOKEN_SECRET].filter(
    (s) => typeof s === 'string' && s.length > 0
  );
}

async function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
      requestId: req.id,
    });
  }
  let payload;
  for (const secret of secrets()) {
    try {
      payload = jwt.verify(token, secret);
      break;
    } catch {
      // Try the next configured secret.
    }
  }
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Invalid or expired token' },
      requestId: req.id,
    });
  }

  const id = String(payload.id || payload.sub || '');
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Invalid or expired token' },
      requestId: req.id,
    });
  }

  try {
    const user = await User.findById(id).select('_id email role tokenVersion deletedAt banned');
    if (!user || user.deletedAt) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Account not found or deactivated' },
        requestId: req.id,
      });
    }
    if (user.banned) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Your account has been banned' },
        requestId: req.id,
      });
    }
    if ((payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Session revoked. Please log in again.' },
        requestId: req.id,
      });
    }
    req.user = {
      id: String(user._id),
      email: user.email,
      role: user.role,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = requireAuth;
