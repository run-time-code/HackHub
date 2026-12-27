'use strict';

process.env.LOG_LEVEL = 'fatal';
process.env.JWT_SECRET = 'test-secret';
process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';
process.env.CSRF_SECRET = 'test-csrf-secret';
process.env.COOKIE_SECRET = 'test-cookie-secret';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const createApp = require('../src/app');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');

describe('admin HTTP authorization', () => {
  let mongo;
  let server;
  let base;

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await new Promise((resolve) => {
      server = createApp().listen(0, resolve);
    });
    base = `http://127.0.0.1:${server.address().port}/api`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
  });

  async function csrfCookie() {
    const response = await fetch(`${base}/auth/csrf-token`);
    const body = await response.json();
    return {
      token: body.csrfToken,
      cookie: (response.headers.get('set-cookie') || '').split(';')[0],
    };
  }

  function tokenFor(user) {
    return jwt.sign({ id: user._id.toString(), tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET);
  }

  it('enforces anonymous, non-admin, CSRF, listing, ban, and unban behavior', async () => {
    const admin = await User.create({ name: 'Admin', email: 'admin@example.com', role: 'admin', emailVerified: true });
    const member = await User.create({ name: 'Member', email: 'member@example.com', role: 'student', emailVerified: true });
    const adminToken = tokenFor(admin);

    const anonymous = await fetch(`${base}/admin/users`);
    assert.equal(anonymous.status, 401);

    const memberToken = tokenFor(member);
    const forbidden = await fetch(`${base}/admin/users`, { headers: { authorization: `Bearer ${memberToken}` } });
    assert.equal(forbidden.status, 403);

    const csrfLess = await fetch(`${base}/admin/users/${member._id}/ban`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csrfLess.status, 403);

    const listed = await fetch(`${base}/admin/users`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(listed.status, 200);
    assert.ok((await listed.json()).users.some((user) => user.id === member._id.toString()));

    const csrf = await csrfCookie();
    const ban = await fetch(`${base}/admin/users/${member._id}/ban`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'x-csrf-token': csrf.token,
        cookie: csrf.cookie,
      },
    });
    assert.equal(ban.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await AuditLog.countDocuments({ event: 'admin.user_banned', success: true }), 1);

    const unban = await fetch(`${base}/admin/users/${member._id}/unban`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'x-csrf-token': csrf.token,
        cookie: csrf.cookie,
      },
    });
    assert.equal(unban.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await AuditLog.countDocuments({ event: 'admin.user_unbanned', success: true }), 1);

    const before = await AuditLog.countDocuments();
    const failed = await fetch(`${base}/admin/users/${new mongoose.Types.ObjectId()}/ban`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'x-csrf-token': csrf.token,
        cookie: csrf.cookie,
      },
    });
    assert.equal(failed.status, 404);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await AuditLog.countDocuments(), before);
  });
});
