'use strict';

const { it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

it('rejects DEV_AUTO_VERIFY=true outside development', () => {
  const configPath = path.join(__dirname, '..', 'src', 'config');
  const script = `process.env.DEV_AUTO_VERIFY='true'; process.env.NODE_ENV='production'; process.env.JWT_SECRET='test'; process.env.ACCESS_TOKEN_SECRET='test'; process.env.CSRF_SECRET='test'; process.env.COOKIE_SECRET='test'; require(${JSON.stringify(configPath)});`;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DEV_AUTO_VERIFY=true is only permitted in development/);
});
