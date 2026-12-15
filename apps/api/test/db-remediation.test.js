const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const {
  isLeastPrivilegeRoles,
  redactError,
  validatePassword,
} = require('../scripts/rotate-mongo-app-user');
const { stripImageMetadata } = require('../utils/imageValidation');
const { sanitizeObject } = require('../middleware/sanitizeMiddleware');

test('DB-01 app password must be high entropy hexadecimal', () => {
  assert.doesNotThrow(() => validatePassword('a'.repeat(64)));
  assert.throws(() => validatePassword('short'), /64-character lowercase/);
  assert.throws(() => validatePassword('A'.repeat(64)), /64-character lowercase/);
});

test('DB-01 role verification rejects cluster or extra roles', () => {
  assert.equal(isLeastPrivilegeRoles({
    roles: [{ role: 'readWrite', db: 'hackhub' }],
  }, 'hackhub'), true);
  assert.equal(isLeastPrivilegeRoles({
    roles: [
      { role: 'readWrite', db: 'hackhub' },
      { role: 'readAnyDatabase', db: 'admin' },
    ],
  }, 'hackhub'), false);
  assert.equal(isLeastPrivilegeRoles({
    roles: [{ role: 'dbAdmin', db: 'hackhub' }],
  }, 'hackhub'), false);
});

test('credential rotation errors redact MongoDB URIs', () => {
  const redacted = redactError(new Error('failed mongodb+srv://admin:secret@cluster.example/test'));
  assert.doesNotMatch(redacted, /secret|cluster\.example|mongodb\+srv/);
  assert.match(redacted, /redacted/);
});

test('local Compose uses authentication, loopback, and the scoped app user', () => {
  const compose = fs.readFileSync(
    path.join(__dirname, '..', 'docker-compose.yml'),
    'utf8'
  );
  assert.match(compose, /--auth/);
  assert.match(compose, /127\.0\.0\.1:/);
  assert.match(compose, /hackhub_app/);
  assert.match(compose, /authSource=hackhub/);
  assert.doesNotMatch(compose, /127\.0\.0\.1:27017:27017/); // loopback only is still explicitly mapped
});

test('API database startup fails closed when no URI is configured', () => {
  const dbConfig = fs.readFileSync(
    path.join(__dirname, '..', 'config', 'db.js'),
    'utf8'
  );
  assert.match(dbConfig, /MONGODB_URI must be configured before starting the API/);
});

test('DB operator-injection matrix removes Mongo operators and path keys', () => {
  const hostile = {
    role: { $ne: 'student' },
    nested: { 'profile.$where': 'return true' },
    __proto__: { role: 'admin' },
    constructor: { prototype: { role: 'admin' } },
  };

  const sanitized = sanitizeObject(hostile);
  assert.equal(Object.keys(sanitized.role).length, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized.nested, '$where'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, 'constructor'), false);
  assert.equal(Object.getPrototypeOf(sanitized), null);
});

test('avatar metadata is removed before Cloudinary storage', async () => {
  const source = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 255, g: 0, b: 0 },
    },
  })
    .jpeg()
    .withMetadata({
      exif: {
        IFD0: {
          Artist: 'sensitive@example.com',
        },
      },
    })
    .toBuffer();

  const sanitized = await stripImageMetadata(source);
  const metadata = await sharp(sanitized).metadata();
  assert.equal(metadata.exif, undefined);
});

test('test-database cleanup refuses production and requires explicit confirmation', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'cleanup-test-database.js'),
    'utf8'
  );
  assert.match(script, /TEST_DATABASE_CONFIRMATION/);
  assert.match(script, /Refusing to drop: database name must identify a test, QA, or staging database/);
  assert.match(script, /Refusing to drop a production-named database/);
});

test('restore drill enforces separate endpoints and emits redacted evidence', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'backup-restore-drill.sh'),
    'utf8'
  );
  assert.match(script, /isolated-non-production/);
  assert.match(script, /archive_sha256=/);
  assert.match(script, /source_inventory=/);
  assert.match(script, /restore_inventory=/);
  assert.match(script, /chmod 600/);
});

test('rotation verification requires old and unauthenticated credentials', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'rotate-mongo-app-user.js'),
    'utf8'
  );
  assert.match(script, /MONGO_OLD_APP_URI is required/);
  assert.match(script, /MONGO_UNAUTH_URI is required/);
  assert.match(script, /DB_ROTATION_EVIDENCE_DIR/);
  assert.doesNotMatch(script, /console\.log\(.*Uri|console\.error\(.*Uri/);
});

test('test-database cleanup refuses the production endpoint', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'cleanup-test-database.js'),
    'utf8'
  );
  assert.match(script, /MONGO_PRODUCTION_URI/);
  assert.match(script, /production endpoint/);
});
