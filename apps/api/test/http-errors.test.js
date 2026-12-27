'use strict';

process.env.LOG_LEVEL = 'fatal';
process.env.JWT_SECRET = 'test-secret';
process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';
process.env.CSRF_SECRET = 'test-csrf-secret';
process.env.COOKIE_SECRET = 'test-cookie-secret';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const createApp = require('../src/app');

describe('HTTP error responses', () => {
  let server;
  let base;

  before(async () => {
    const app = createApp();
    app.use('/__test_internal_error', (_req, _res, next) => {
      const error = new Error('mongodb://user:password@internal/database');
      error.status = 500;
      next(error);
    });
    const testLayer = app.router.stack.pop();
    const errorIndex = app.router.stack.findIndex(
      (layer) => layer.handle && layer.handle.name === 'notFound'
    );
    app.router.stack.splice(errorIndex, 0, testLayer);

    await new Promise((resolve) => {
      server = app.listen(0, resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  async function json(path, options = {}) {
    const response = await fetch(`${base}${path}`, options);
    return { response, body: await response.json() };
  }

  it('uses a generic body for unknown routes', async () => {
    const { response, body } = await json('/definitely-not-a-route');
    assert.equal(response.status, 404);
    assert.deepEqual(body.error, { code: 'NOT_FOUND', message: 'Resource not found' });
  });

  it('uses a generic body for malformed JSON', async () => {
    const { response, body } = await json('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email":',
    });
    assert.equal(response.status, 400);
    assert.equal(body.error.code, 'BAD_REQUEST');
    assert.doesNotMatch(JSON.stringify(body), /SyntaxError|Unexpected|body parser/i);
  });

  it('uses a generic body for oversized JSON', async () => {
    const { response, body } = await json('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: 'x'.repeat(110 * 1024) }),
    });
    assert.equal(response.status, 413);
    assert.equal(body.error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('does not expose internal error details', async () => {
    const { response, body } = await json('/__test_internal_error');
    assert.equal(response.status, 500);
    assert.deepEqual(body.error, { code: 'INTERNAL_ERROR', message: 'Something went wrong' });
  });
});
