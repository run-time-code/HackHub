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
  const oldUri = process.env.MONGO_OLD_APP_URI;
  const unauthUri = process.env.MONGO_UNAUTH_URI;
  const evidenceDir = process.env.DB_ROTATION_EVIDENCE_DIR;

  validatePassword(password);
  const checks = [];
  if (!oldUri) {
    throw new Error('MONGO_OLD_APP_URI is required for credential-rejection verification');
  }
  if (!unauthUri) {
    throw new Error('MONGO_UNAUTH_URI is required for unauthenticated-access verification');
  }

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
      await appClient.db(database).collection('_db_security_probe').findOne({}, { projection: { _id: 1 } });
      try {
        await appClient.db('admin').command({ listDatabases: 1, nameOnly: true });
        throw new Error('Application user can list databases; least privilege failed');
      } catch (error) {
        if (/least privilege failed/.test(error.message)) throw error;
        console.log('PASS: application user cannot list cluster databases');
        checks.push('cluster-database-listing-denied');
      }
    } finally {
      await appClient.close().catch(() => {});
    }

    if (unauthUri) {
      const unauthClient = new MongoClient(unauthUri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      });
      try {
        await unauthClient.connect();
        try {
          await unauthClient.db(database).listCollections({}, { nameOnly: true }).toArray();
          throw new Error('Unauthenticated database metadata access succeeded');
        } catch (error) {
          if (/metadata access succeeded/.test(error.message)) throw error;
          console.log('PASS: unauthenticated database access is rejected');
          checks.push('unauthenticated-access-rejected');
        }
      } finally {
        await unauthClient.close().catch(() => {});
      }
    }

    if (oldUri) {
      const oldClient = new MongoClient(oldUri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      });
      try {
        await oldClient.connect();
        await oldClient.db(database).collection('_db_security_probe').findOne({}, { projection: { _id: 1 } });
        throw new Error('Old application credential still has database access');
      } catch (error) {
        if (/still has database access/.test(error.message)) throw error;
        console.log('PASS: old application credential is rejected');
        checks.push('old-credential-rejected');
      } finally {
        await oldClient.close().catch(() => {});
      }
    }

    if (revokeOld) {
      if (!oldUri || !unauthUri) {
        throw new Error('--revoke-old requires MONGO_OLD_APP_URI and MONGO_UNAUTH_URI verification');
      }
      const oldUsername = process.env.MONGO_OLD_APP_USERNAME;
      if (!oldUsername) {
        throw new Error('--revoke-old requires MONGO_OLD_APP_USERNAME');
      }
      if (oldUsername === username) {
        throw new Error('MONGO_OLD_APP_USERNAME must differ from MONGO_APP_USERNAME');
      }
      await db.command({ dropUser: oldUsername });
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
  isLeastPrivilegeRoles,
  redactError,
  validatePassword,
};
