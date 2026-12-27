'use strict';

// Regression tests for the social-login hardening:
//  - atomic lockout: N concurrent wrong passwords must all count ($inc) and
//    trip the 5-attempt lockout (423), never silently under-count;
//  - OAuth `state`: the callback must reject forged/missing state with 403
//    before passport ever runs, so a login-CSRF authorization code cannot
//    mint a session.

process.env.LOG_LEVEL = 'fatal';
process.env.JWT_SECRET = 'test-secret';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { MongoMemoryServer } = require('mongodb-memory-server');
const express = require('express');

const createApp = require('../src/app');
const User = require('../models/User');
const {
  createLoginIpLimiter,
  createLoginAccountLimiter,
} = require('../middleware/rateLimitMiddleware');

async function runLimiterMatrix({
  limiter,
  trustProxyHops = 0,
  attempt,
}) {
  const app = express();
  app.set('trust proxy', trustProxyHops);
  app.use(express.json());
  app.post('/attempt', limiter, (_req, res) => {
    res.status(401).json({ message: 'Invalid credentials' });
  });

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const base = `http://localhost:${server.address().port}/attempt`;
  const statuses = [];

  try {
    for (let index = 0; index < 14; index += 1) {
      const input = attempt(index);
      const res = await fetch(base, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(input.headers || {}),
        },
        body: JSON.stringify(input.body || {}),
      });
      statuses.push(res.status);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  return statuses;
}

function assertExactLimiterMatrix(statuses) {
  assert.deepEqual(
    statuses,
    [
      401, 401, 401, 401, 401, 401, 401, 401, 401, 401,
      429, 429, 429, 429,
    ],
    `expected exactly 10 accepted attempts then 4 blocked attempts, got [${statuses.join(', ')}]`
  );
}

describe('login lockout is atomic', () => {
  let server;
  let base;
  let mongo;

  async function login(email, password, csrf) {
    const res = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': csrf.token,
        cookie: csrf.cookie,
      },
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, body: await res.json() };
  }

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await new Promise((resolve) => {
      server = createApp().listen(0, resolve);
    });
    base = `http://localhost:${server.address().port}/api`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
  });

  async function csrf() {
    const res = await fetch(`${base}/auth/csrf-token`);
    const { csrfToken } = await res.json();
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
    return { token: csrfToken, cookie };
  }

  it('locks the account after concurrent failures and clears it after expiry', async () => {
    const email = 'lockout@example.com';
    await User.create({
      name: 'Lockout User',
      email,
      password: await bcrypt.hash('Correct-Pass1!', 10),
      emailVerified: true,
    });
    const token = await csrf();

    // Fire 5 wrong-password attempts concurrently: with the old
    // read-modify-write save() these raced and under-counted.
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => login(email, 'Wrong-Pass1!', token))
    );
    assert.ok(
      attempts.some((a) => a.status === 423),
      `expected a 423 lockout, got [${attempts.map((a) => a.status)}]`
    );

    const user = await User.findOne({ email });
    assert.ok(user.lockUntil && user.lockUntil > new Date());

    // Expire the lockout and confirm login succeeds again.
    await User.updateOne(
      { _id: user._id },
      { $set: { lockUntil: new Date(Date.now() - 1000) } }
    );
    const ok = await login(email, 'Correct-Pass1!', token);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.message, 'Login successful');
  });

  it('keeps generic 401 responses for unknown accounts', async () => {
    const token = await csrf();
    const { status, body } = await login(
      'nobody@example.com',
      'Wrong-Pass1!',
      token
    );
    assert.equal(status, 401);
    assert.equal(body.message, 'Invalid email or password');
  });

  it('accepts exactly 10 IP-bucket attempts when email addresses rotate', async () => {
    const statuses = await runLimiterMatrix({
      limiter: createLoginIpLimiter(),
      attempt: (index) => ({
        body: { email: `rotating-${index}@example.com` },
      }),
    });
    assertExactLimiterMatrix(statuses);
  });

  it('accepts exactly 10 IP-bucket attempts when X-Forwarded-For rotates', async () => {
    const statuses = await runLimiterMatrix({
      limiter: createLoginIpLimiter(),
      attempt: (index) => ({
        headers: { 'x-forwarded-for': `198.51.100.${index + 1}` },
        body: { email: 'same-account@example.com' },
      }),
    });
    assertExactLimiterMatrix(statuses);
  });

  it('does not allow a fixed X-Forwarded-For IP to bypass the IP limiter', async () => {
    const statuses = await runLimiterMatrix({
      limiter: createLoginIpLimiter(),
      trustProxyHops: 1,
      attempt: (index) => ({
        headers: { 'x-forwarded-for': '203.0.113.77' },
        body: { email: `ip-bypass-${index}@example.com` },
      }),
    });
    assertExactLimiterMatrix(statuses);
  });

  it('limits one account independently across rotating X-Forwarded-For IPs', async () => {
    const statuses = await runLimiterMatrix({
      limiter: createLoginAccountLimiter(),
      trustProxyHops: 1,
      attempt: (index) => ({
        headers: { 'x-forwarded-for': `192.0.2.${index + 1}` },
        body: { email: 'Same-Account@Example.com' },
      }),
    });
    assertExactLimiterMatrix(statuses);
  });
});

describe('OAuth state verification', () => {
  let server;
  let base;
  let mongo;

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await new Promise((resolve) => {
      server = createApp().listen(0, resolve);
    });
    base = `http://localhost:${server.address().port}/api`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('GET /auth/google issues a signed state cookie and a state param', async () => {
    const previousClientId = process.env.GOOGLE_CLIENT_ID;
    const previousClientSecret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = 'test-google-client';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret';

    let res;
    try {
      res = await fetch(`${base}/auth/google`, {
        redirect: 'manual',
      });
    } finally {
      if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = previousClientId;
      if (previousClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = previousClientSecret;
    }
    const setCookie = res.headers.get('set-cookie') || '';
    assert.ok(
      setCookie.includes('oauth_state='),
      `expected a signed oauth_state cookie, got: ${setCookie}`
    );
  });

  it('rejects callbacks with a missing or forged state before passport runs', async () => {
    const missing = await fetch(
      `${base}/auth/google/callback?code=attacker-code`,
      { redirect: 'manual' }
    );
    assert.equal(missing.status, 403);
    assert.match(
      (await missing.json()).message,
      /verification failed/i
    );

    const forged = await fetch(
      `${base}/auth/github/callback?code=attacker-code&state=forged`,
      {
        redirect: 'manual',
        headers: { cookie: 'oauth_state=forged; ' },
      }
    );
    assert.equal(forged.status, 403);
  });
});
