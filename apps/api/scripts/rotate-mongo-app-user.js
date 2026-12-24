'use strict';

const { MongoClient } = require('mongodb');
const fs = require('fs');
const path = require('path');

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function validatePassword(password) {
  if (!/^[a-f0-9]{64}$/.test(password)) {
    throw new Error('MONGO_APP_PASSWORD must be a 64-character lowercase hexadecimal value');
  }
}

function redactError(error) {
  return String(error && (error.message || error) || '')
    .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@[^\s]+/gi, 'mongodb://<redacted>')
    .replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, 'mongodb://<redacted>');
}

function isLeastPrivilegeRoles(userRecord, database) {
  const roles = userRecord.roles || [];
  return roles.length === 1
    && roles[0].role === 'readWrite'
    && roles[0].db === database;
}

function hasExpectedAppCredentials(client, username, password) {
  const credentials = client.options && client.options.credentials;
  return Boolean(
    credentials
    && credentials.username === username
    && credentials.password === password
  );
}

function isMongoAuthenticationFailure(error) {
  return Boolean(
    error
    && error.name === 'MongoServerError'
    && error.code === 18
    && error.codeName === 'AuthenticationFailed'
  );
}

function isMongoAuthorizationFailure(error) {
  return Boolean(
    error
    && error.name === 'MongoServerError'
    && error.code === 13
    && error.codeName === 'Unauthorized'
  );
}

function isMongoAccessDenied(error) {
  return isMongoAuthenticationFailure(error) || isMongoAuthorizationFailure(error);
}

function mongoEndpointKey(options) {
  if (options.srvHost) {
    return `srv://${options.srvHost.toLowerCase()}|service=${options.srvServiceName || 'mongodb'}|replicaSet=${options.replicaSet || ''}`;
  }

  const hosts = (options.hosts || [])
    .map(({ host, port }) => `${host.toLowerCase()}:${port}`)
    .sort();
  if (!hosts.length) {
    throw new Error('MongoDB URI does not identify a target endpoint');
  }
  return `hosts://${hosts.join(',')}|replicaSet=${options.replicaSet || ''}`;
}

async function inspectMongoUri(uri, expectedAppCredentials) {
  const client = new MongoClient(uri);
  try {
    const credentials = client.options.credentials;
    return {
      endpoint: mongoEndpointKey(client.options),
      hasCredentials: Boolean(credentials),
      username: credentials && credentials.username,
      appCredentialsMatch: expectedAppCredentials
        ? hasExpectedAppCredentials(client, expectedAppCredentials.username, expectedAppCredentials.password)
        : undefined,
    };
  } finally {
    await client.close();
  }
}

async function validateRotationUris({
  adminUri,
  appUri,
  oldUri,
  unauthUri,
  username,
  password,
  oldUsername,
}) {
  const [admin, app, old, unauth] = await Promise.all([
    inspectMongoUri(adminUri),
    inspectMongoUri(appUri, { username, password }),
    inspectMongoUri(oldUri),
    inspectMongoUri(unauthUri),
  ]);

  if (!app.appCredentialsMatch) {
    throw new Error('MONGO_APP_URI must contain the configured application credentials');
  }
  if (!old.hasCredentials || !old.username) {
    throw new Error('MONGO_OLD_APP_URI must contain the previous application username and credentials');
  }
  if (!oldUsername) {
    throw new Error('MONGO_OLD_APP_USERNAME is required for old credential verification');
  }
  if (old.username !== oldUsername) {
    throw new Error('MONGO_OLD_APP_URI username must match MONGO_OLD_APP_USERNAME');
  }
  if (unauth.hasCredentials) {
    throw new Error('MONGO_UNAUTH_URI must not contain credentials');
  }

  for (const [name, endpoint] of [
    ['MONGO_APP_URI', app.endpoint],
    ['MONGO_OLD_APP_URI', old.endpoint],
    ['MONGO_UNAUTH_URI', unauth.endpoint],
  ]) {
    if (endpoint !== admin.endpoint) {
      throw new Error(`${name} must use the same MongoDB endpoint as MONGO_ADMIN_URI`);
    }
  }
}

async function expectMongoFailure(operation, isExpectedFailure, description) {
  let rejected = false;
  let rejection;
  try {
    await operation();
  } catch (error) {
    rejected = true;
    rejection = error;
  }

  if (!rejected) {
    throw new Error(`${description} unexpectedly succeeded`);
  }
  if (!isExpectedFailure(rejection)) {
    throw new Error(
      `${description} verification was inconclusive: ${redactError(rejection)}`,
      { cause: rejection }
    );
  }
}

async function revokeOldUserIfVerified({
  newCredentialsVerified,
  unauthenticatedAccessRejected,
  oldCredentialsAuthenticationRejected,
  dropUser,
}) {
  if (
    newCredentialsVerified !== true
    || unauthenticatedAccessRejected !== true
    || oldCredentialsAuthenticationRejected !== true
  ) {
    throw new Error('Old MongoDB user revocation requires all credential checks to pass');
  }
  await dropUser();
}

async function connect(uri) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  });
  await client.connect();
  await client.db('admin').command({ ping: 1 });
  return client;
}

async function provisionAndVerify() {
  const adminUri = requireEnv('MONGO_ADMIN_URI');
  const appUri = requireEnv('MONGO_APP_URI');
  const username = process.env.MONGO_APP_USERNAME || 'hackhub_app';
  const password = requireEnv('MONGO_APP_PASSWORD');
  const database = process.env.MONGO_APP_DATABASE || 'hackhub';
  const revokeOld = process.argv.includes('--revoke-old');
  const oldUsername = process.env.MONGO_OLD_APP_USERNAME;
  const oldUri = process.env.MONGO_OLD_APP_URI;
  const unauthUri = process.env.MONGO_UNAUTH_URI;
  const evidenceDir = process.env.DB_ROTATION_EVIDENCE_DIR;

  validatePassword(password);
  const checks = [];
  const verification = {
    newCredentialsVerified: false,
    unauthenticatedAccessRejected: false,
    oldCredentialsAuthenticationRejected: false,
  };
  if (!oldUri) {
    throw new Error('MONGO_OLD_APP_URI is required for credential-rejection verification');
  }
  if (!unauthUri) {
    throw new Error('MONGO_UNAUTH_URI is required for unauthenticated-access verification');
  }
  if (!oldUsername) {
    throw new Error('MONGO_OLD_APP_USERNAME is required for old credential verification');
  }
  if (revokeOld && oldUsername === username) {
    throw new Error('MONGO_OLD_APP_USERNAME must differ from MONGO_APP_USERNAME');
  }

  await validateRotationUris({
    adminUri,
    appUri,
    oldUri,
    unauthUri,
    username,
    password,
    oldUsername,
  });

  const adminClient = await connect(adminUri, 'admin');
  try {
    const db = adminClient.db(database);
    const existing = await db.command({ usersInfo: { user: username, db: database } });

    if (existing.users && existing.users.length) {
      await db.command({
        updateUser: username,
        pwd: password,
        roles: [{ role: 'readWrite', db: database }],
      });
      console.log(`PASS: rotated existing MongoDB user ${username}`);
      checks.push('existing-user-rotated');
    } else {
      await db.command({
        createUser: username,
        pwd: password,
        roles: [{ role: 'readWrite', db: database }],
      });
      console.log(`PASS: created dedicated MongoDB user ${username}`);
      checks.push('dedicated-user-created');
    }

    const updated = await db.command({ usersInfo: { user: username, db: database } });
    const userRecord = updated.users && updated.users[0];
    if (!userRecord || !isLeastPrivilegeRoles(userRecord, database)) {
      throw new Error(`Least-privilege role verification failed for ${username}`);
    }
    console.log(`PASS: ${username} has exactly readWrite@${database}`);
    checks.push(`least-privilege-readWrite-${database}`);

    const appClient = await connect(appUri, 'application');
    try {
      if (!hasExpectedAppCredentials(appClient, username, password)) {
        throw new Error('MONGO_APP_URI must contain the configured application credentials');
      }
      await appClient.db(database).collection('_db_security_probe').findOne({}, { projection: { _id: 1 } });
      await expectMongoFailure(
        () => appClient.db('admin').command({ listDatabases: 1, nameOnly: true }),
        isMongoAuthorizationFailure,
        'Application user cluster database listing'
      );
      console.log('PASS: application credentials are verified and cannot list cluster databases');
      checks.push('cluster-database-listing-denied');
    } finally {
      await appClient.close().catch(() => {});
    }
    verification.newCredentialsVerified = true;

    const unauthClient = new MongoClient(unauthUri, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    try {
      await expectMongoFailure(
        async () => {
          await unauthClient.connect();
          await unauthClient.db(database).listCollections({}, { nameOnly: true }).toArray();
        },
        isMongoAccessDenied,
        'Unauthenticated database access'
      );
      console.log('PASS: unauthenticated database access is rejected');
      checks.push('unauthenticated-access-rejected');
      verification.unauthenticatedAccessRejected = true;
    } finally {
      await unauthClient.close().catch(() => {});
    }

    const oldClient = new MongoClient(oldUri, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    try {
      await expectMongoFailure(
        async () => {
          await oldClient.connect();
          await oldClient.db(database).collection('_db_security_probe').findOne({}, { projection: { _id: 1 } });
        },
        isMongoAuthenticationFailure,
        'Old application credential authentication'
      );
      console.log('PASS: old application credential is rejected by MongoDB authentication');
      checks.push('old-credential-rejected');
      verification.oldCredentialsAuthenticationRejected = true;
    } finally {
      await oldClient.close().catch(() => {});
    }

    if (revokeOld) {
      await revokeOldUserIfVerified({
        ...verification,
        dropUser: () => db.command({ dropUser: oldUsername }),
      });
      console.log(`PASS: revoked old MongoDB user ${oldUsername}`);
      checks.push(`old-user-revoked-${oldUsername}`);
    }

    if (evidenceDir) {
      fs.mkdirSync(evidenceDir, { recursive: true, mode: 0o700 });
      const evidenceFile = path.join(
        evidenceDir,
        `mongo-rotation-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
      );
      const endpoint = (uri) => {
        const rest = String(uri).split('://')[1] || '';
        return rest.split('@').pop().split('/')[0].split('?')[0] || '<redacted>';
      };
      fs.writeFileSync(
        evidenceFile,
        [
          `completed_at=${new Date().toISOString()}`,
          `database=${database}`,
          `application_user=${username}`,
          `application_endpoint=${endpoint(appUri)}`,
          `checks=${checks.join(',')}`,
          `old_credential_rejected=true`,
          `unauthenticated_access_rejected=true`,
          `old_user_revoked=${revokeOld ? 'true' : 'false'}`,
        ].join('\n') + '\n',
        { mode: 0o600 }
      );
      console.log(`PASS: wrote redacted evidence manifest ${evidenceFile}`);
    }
  } finally {
    await adminClient.close().catch(() => {});
  }
}

if (require.main === module) {
  provisionAndVerify().catch((error) => {
    console.error(`FAIL: ${redactError(error)}`);
    process.exit(1);
  });
}

module.exports = {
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
};
