'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { describe, it } = require('node:test');

const handoffScript = readFileSync(
  join(__dirname, '../public/auth-handoff.js'),
  'utf8',
);

async function runVerificationLink(link) {
  const calls = [];
  const historyUpdates = [];
  const status = { textContent: '' };

  runInNewContext(handoffScript, {
    URL,
    URLSearchParams,
    document: {
      body: { dataset: { authFlow: 'verify' } },
      getElementById: (id) => id === 'auth-status' ? status : null,
    },
    window: {
      location: { href: link },
      history: {
        replaceState: (...args) => historyUpdates.push(args),
      },
    },
    fetch: async (path, options = {}) => {
      calls.push({ path, options });
      if (path === '/api/auth/csrf-token') {
        return { ok: true, json: async () => ({ csrfToken: 'csrf-test' }) };
      }
      return { ok: true };
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  return { calls, historyUpdates, status };
}

describe('API auth handoff page', () => {
  it('redeems a fragment handoff after removing it from browser history', async () => {
    const result = await runVerificationLink(
      'https://api.example.com/api/auth/verify-email#handoff=opaque-handoff',
    );

    assert.equal(result.historyUpdates[0][2], '/api/auth/verify-email');
    assert.equal(result.calls[1].path, '/api/auth/verify-email');
    assert.equal(JSON.parse(result.calls[1].options.body).handoff, 'opaque-handoff');
    assert.equal(result.status.textContent, 'Your email is verified. You can now log in.');
  });

  it('continues to accept older query-string handoff links', async () => {
    const result = await runVerificationLink(
      'https://api.example.com/api/auth/verify-email?handoff=legacy-handoff',
    );

    assert.equal(result.historyUpdates[0][2], '/api/auth/verify-email');
    assert.equal(JSON.parse(result.calls[1].options.body).handoff, 'legacy-handoff');
    assert.equal(result.status.textContent, 'Your email is verified. You can now log in.');
  });
});
