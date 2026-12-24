const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MongoClient } = require('mongodb');
const sharp = require('sharp');

const {
  expectMongoFailure,
  hasExpectedAppCredentials,
  isLeastPrivilegeRoles,
  isMongoAccessDenied,
  isMongoAuthenticationFailure,
  isMongoAuthorizationFailure,
  mongoEndpointKey,
  redactError,
  revokeOldUserIfVerified,
  validateRotationUris,
  validatePassword,
} = require('../scripts/rotate-mongo-app-user');
const { stripImageMetadata } = require('../utils/imageValidation');
const { sanitizeObject } = require('../middleware/sanitizeMiddleware');
const { validateTestDatabaseCleanup } = require('../scripts/cleanup-test-database');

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

test('credential rotation accepts explicit MongoDB authentication failure only', async () => {
  const authenticationFailure = Object.assign(new Error('Authentication failed'), {
    name: 'MongoServerError',
    code: 18,
    codeName: 'AuthenticationFailed',
  });

  assert.equal(isMongoAuthenticationFailure(authenticationFailure), true);
  assert.equal(isMongoAuthenticationFailure({ message: 'Authentication failed' }), false);
  assert.equal(isMongoAuthenticationFailure({ name: 'Error', code: 18 }), false);
  assert.equal(isMongoAuthenticationFailure({ codeName: 'AuthenticationFailed' }), false);
  assert.equal(isMongoAuthenticationFailure({
    name: 'MongoNetworkError',
    code: 'ENOTFOUND',
    codeName: 'AuthenticationFailed',
  }), false);
  assert.equal(isMongoAuthenticationFailure({ code: 13, codeName: 'Unauthorized' }), false);
  assert.equal(isMongoAuthenticationFailure({
    name: 'MongoServerError',
    code: 18,
    codeName: 'Unauthorized',
  }), false);
  await assert.doesNotReject(
    expectMongoFailure(
      async () => { throw authenticationFailure; },
      isMongoAuthenticationFailure,
      'Old credential authentication'
    )
  );
});

test('unauthenticated access verification accepts explicit MongoDB authorization denial', async () => {
  const authorizationFailure = Object.assign(new Error('not authorized'), {
    name: 'MongoServerError',
    code: 13,
    codeName: 'Unauthorized',
  });

  assert.equal(isMongoAccessDenied(authorizationFailure), true);
  assert.equal(isMongoAuthorizationFailure({ codeName: 'Unauthorized' }), false);
  await assert.doesNotReject(
    expectMongoFailure(
      async () => { throw authorizationFailure; },
      isMongoAccessDenied,
      'Unauthenticated database access'
    )
  );
});

test('credential rotation fails closed on network failures and timeouts', async () => {
  const failures = [
    Object.assign(new Error('getaddrinfo ENOTFOUND mongo.invalid'), {
      name: 'MongoNetworkError',
      code: 'ENOTFOUND',
    }),
    Object.assign(new Error('connection refused'), {
      name: 'MongoNetworkError',
      code: 'ECONNREFUSED',
    }),
    Object.assign(new Error('server selection timed out'), {
      name: 'MongoServerSelectionError',
      code: 'ETIMEDOUT',
    }),
    Object.assign(new Error('TLS certificate name mismatch'), {
      name: 'MongoNetworkError',
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
    }),
    Object.assign(new Error('server selection failed'), {
      name: 'MongoServerSelectionError',
      code: 'ECONNREFUSED',
    }),
  ];

  for (const failure of failures) {
    await assert.rejects(
      expectMongoFailure(
        async () => { throw failure; },
        isMongoAuthenticationFailure,
        'Old credential authentication'
      ),
      /verification was inconclusive/
    );
    assert.equal(isMongoAccessDenied(failure), false);
  }
});

test('authorization failure does not prove old credentials failed authentication', async () => {
  const authorizationFailure = Object.assign(new Error('not authorized'), {
    name: 'MongoServerError',
    code: 13,
    codeName: 'Unauthorized',
  });

  await assert.rejects(
    expectMongoFailure(
      async () => { throw authorizationFailure; },
      isMongoAuthenticationFailure,
      'Old credential authentication'
    ),
    /verification was inconclusive/
  );
});

test('credential rotation rejects successful old-credential access', async () => {
  await assert.rejects(
    expectMongoFailure(
      async () => ({ _id: 'accessible' }),
      isMongoAuthenticationFailure,
      'Old credential authentication'
    ),
    /unexpectedly succeeded/
  );
});

test('credential rotation verifies the configured application credentials', () => {
  const password = 'a'.repeat(64);
  const appClient = {
    options: {
      credentials: {
        username: 'hackhub_app',
        password,
      },
    },
  };

  assert.equal(hasExpectedAppCredentials(appClient, 'hackhub_app', password), true);
  assert.equal(hasExpectedAppCredentials(appClient, 'other_user', password), false);
  assert.equal(hasExpectedAppCredentials({ options: {} }, 'hackhub_app', password), false);
});

test('rotation URI validation binds credentials, roles, and the same MongoDB endpoint', async () => {
  const password = 'a'.repeat(64);
  const uris = {
    adminUri: 'mongodb://admin:admin-pass@127.0.0.1:27017/admin?authSource=admin',
    appUri: `mongodb://hackhub_app:${password}@127.0.0.1:27017/hackhub?authSource=hackhub`,
    oldUri: 'mongodb://legacy_app:old-pass@127.0.0.1:27017/hackhub?authSource=admin',
    unauthUri: 'mongodb://127.0.0.1:27017/hackhub',
    username: 'hackhub_app',
    password,
    oldUsername: 'legacy_app',
    revokeOld: true,
  };

  await assert.doesNotReject(validateRotationUris(uris));
  await assert.rejects(
    validateRotationUris({
      ...uris,
      unauthUri: 'mongodb://limited_user:limited-pass@127.0.0.1:27017/hackhub',
    }),
    /MONGO_UNAUTH_URI must not contain credentials/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      oldUri: 'mongodb://other_user:old-pass@127.0.0.1:27017/hackhub',
    }),
    /MONGO_OLD_APP_URI username must match/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      oldUri: 'mongodb://127.0.0.1:27017/hackhub',
    }),
    /MONGO_OLD_APP_URI must contain the previous application username and credentials/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      oldUri: 'mongodb://legacy_app:old-pass@127.0.0.2:27017/hackhub',
    }),
    /same MongoDB endpoint/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      unauthUri: 'mongodb://127.0.0.2:27017/hackhub',
    }),
    /same MongoDB endpoint/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      appUri: `mongodb://other_user:${password}@127.0.0.1:27017/hackhub`,
    }),
    /MONGO_APP_URI must contain the configured application credentials/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      oldUsername: undefined,
    }),
    /MONGO_OLD_APP_USERNAME is required for old credential verification/
  );
  await assert.rejects(
    validateRotationUris({
      ...uris,
      revokeOld: false,
      oldUsername: undefined,
    }),
    /MONGO_OLD_APP_USERNAME is required for old credential verification/
  );
});

test('MongoDB endpoint identity handles standard and SRV URI forms without connecting', async () => {
  const standard = new MongoClient(
    'mongodb://user:pass@127.0.0.1:27017,localhost:27018/hackhub?replicaSet=rs0'
  );
  const srv = new MongoClient(
    'mongodb+srv://user:pass@cluster.example.test/hackhub'
  );
  try {
    assert.equal(
      mongoEndpointKey(standard.options),
      'hosts://127.0.0.1:27017,localhost:27018|replicaSet=rs0'
    );
    assert.equal(
      mongoEndpointKey(srv.options),
      'srv://cluster.example.test|service=mongodb|replicaSet='
    );
  } finally {
    await Promise.all([standard.close(), srv.close()]);
  }
});

test('old-user revocation requires every verification to pass', async () => {
  let dropCalls = 0;
  const dropUser = async () => {
    dropCalls += 1;
  };

  const verified = {
    newCredentialsVerified: true,
    unauthenticatedAccessRejected: true,
    oldCredentialsAuthenticationRejected: true,
    dropUser,
  };
  for (const check of [
    'newCredentialsVerified',
    'unauthenticatedAccessRejected',
    'oldCredentialsAuthenticationRejected',
  ]) {
    await assert.rejects(
      revokeOldUserIfVerified({ ...verified, [check]: false }),
      /requires all credential checks to pass/
    );
    assert.equal(dropCalls, 0);
  }
  await assert.rejects(
    revokeOldUserIfVerified({ ...verified, newCredentialsVerified: 'true' }),
    /requires all credential checks to pass/
  );
  assert.equal(dropCalls, 0);

  await revokeOldUserIfVerified(verified);
  assert.equal(dropCalls, 1);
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
  assert.match(compose, /127\.0\.0\.1:\$\{MONGO_PORT:-27017\}:27017/);
});

test('runtime environment and common secret files are excluded from Docker build context', () => {
  const dockerignore = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', '.dockerignore'),
    'utf8'
  );
  assert.match(dockerignore, /\*\*\/\.env\.mongo/);
  assert.match(dockerignore, /\*\*\/\.env$/m);
  assert.match(dockerignore, /\*\*\/\.env\.\*/);
  assert.match(dockerignore, /\*\*\/\*secret\*/);
  assert.match(dockerignore, /\*\*\/\*credential\*/);
  assert.match(dockerignore, /\*\*\/\*\.pem/);
  assert.match(dockerignore, /\*\*\/\*\.key/);
  assert.match(dockerignore, /\*\*\/\*\.crt/);
  assert.match(dockerignore, /\*\*\/\*\.cer/);
  assert.match(dockerignore, /\*\*\/\*\.der/);
  assert.match(dockerignore, /\*\*\/\*\.csr/);
  assert.match(dockerignore, /\*\*\/\*\.jks/);
  assert.match(dockerignore, /\*\*\/\*\.p8/);
  assert.match(dockerignore, /\*\*\/\*\.ppk/);
  assert.match(dockerignore, /\*\*\/\*\.priv/);
  assert.match(dockerignore, /\*\*\/\*\.p12/);
  assert.match(dockerignore, /\*\*\/\*\.pfx/);
  assert.match(dockerignore, /\*\*\/\*\.keystore/);
  assert.match(dockerignore, /\*\*\/secrets\/\*\*/);

  const dockerfile = fs.readFileSync(
    path.join(__dirname, '..', 'Dockerfile'),
    'utf8'
  );
  assert.match(dockerfile, /COPY apps\/api \.\/apps\/api/);
});

test('avatar deletion destroy calls invalidate Cloudinary CDN copies', () => {
  const controller = fs.readFileSync(
    path.join(__dirname, '..', 'controllers', 'userController.js'),
    'utf8'
  );
  const purge = fs.readFileSync(
    path.join(__dirname, '..', 'utils', 'accountPurge.js'),
    'utf8'
  );
  assert.match(controller, /resource_type:\s*"image"[\s\S]*?invalidate:\s*true/);
  assert.match(purge, /resource_type:\s*"image"[\s\S]*?invalidate:\s*true/);
});

test('test-database cleanup requires an explicit safe endpoint allowlist', () => {
  const base = {
    uri: 'mongodb://cleanup:test@qa-mongo.example:27017/hackhub-test',
    confirmedName: 'hackhub-test',
    confirmation: 'drop-hackhub-test',
    productionUri: 'mongodb://prod:secret@prod-mongo.example:27017/hackhub',
  };

  assert.throws(
    () => validateTestDatabaseCleanup({ ...base, testEndpointAllowlist: '' }),
    /MONGO_TEST_ENDPOINT_ALLOWLIST is required/
  );
  assert.throws(
    () => validateTestDatabaseCleanup({
      ...base,
      testEndpointAllowlist: 'production-mongo.example:27017',
    }),
    /explicit test endpoint allowlist/
  );
  assert.throws(
    () => validateTestDatabaseCleanup({
      ...base,
      uri: 'mongodb://cleanup:test@prod-mongo.example:27017/hackhub-test',
      testEndpointAllowlist: 'prod-mongo.example:27017',
    }),
    /production endpoint/
  );
  assert.throws(
    () => validateTestDatabaseCleanup({
      ...base,
      uri: 'mongodb://cleanup:test@qa-mongo.example:27017/wrong-database',
      testEndpointAllowlist: 'qa-mongo.example:27017',
    }),
    /database must match/
  );
  assert.doesNotThrow(
    () => validateTestDatabaseCleanup({
      ...base,
      testEndpointAllowlist: 'qa-mongo.example:27017',
    })
  );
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
  assert.match(script, /RESTORE_ENDPOINT_ALLOWLIST/);
  assert.match(script, /MONGO_PRODUCTION_URI/);
  assert.match(script, /backup-restore-verification\.js" validate/);
  assert.match(script, /export_records/);
  assert.match(script, /backup-restore-verification\.js" compare/);
  assert.match(script, /archive_sha256=/);
  assert.match(script, /source_inventory=/);
  assert.match(script, /restore_inventory=/);
  assert.match(script, /verification_output/);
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
  assert.match(script, /MONGO_TEST_ENDPOINT_ALLOWLIST/);
  assert.match(script, /production endpoint/);
  assert.match(script, /requireEnv\('MONGO_PRODUCTION_URI'\)/);
});
