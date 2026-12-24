'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');
const { MongoClient } = require('mongodb');
const { MongoMemoryServer } = require('mongodb-memory-server');

const apiRoot = path.join(__dirname, '..');
const appUser = 'hackhub_app';
const appPassword = randomBytes(32).toString('hex');
const rootUser = 'isolated_test_root';
const rootPassword = randomBytes(32).toString('hex');

function runNode(script, environment, timeout = 15000) {
  return spawnSync(process.execPath, ['-e', script], {
    cwd: apiRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: '',
      MONGO_URI: '',
      ...environment,
    },
    timeout,
  });
}

describe('MongoDB authentication integration (isolated MongoMemoryServer)', () => {
  let mongo;
  let address;
  let unauthenticatedUri;
  let appUri;
  let rootUri;

  before(async () => {
    mongo = await MongoMemoryServer.create({
      auth: {
        enable: true,
        customRootName: rootUser,
        customRootPwd: rootPassword,
      },
      instance: {
        ip: '127.0.0.1',
        dbName: 'hackhub',
      },
    });

    address = mongo.getUri('hackhub').replace(/^mongodb:\/\//, '').split('/')[0];
    assert.match(address, /^127\.0\.0\.1:/, 'test mongod must bind only to loopback');

    unauthenticatedUri = `mongodb://${address}/hackhub?authSource=hackhub`;
    appUri = `mongodb://${appUser}:${appPassword}@${address}/hackhub?authSource=hackhub`;
    rootUri = `mongodb://${rootUser}:${rootPassword}@${address}/admin?authSource=admin`;

    const appUserScript = fs.readFileSync(
      path.join(apiRoot, 'scripts', '10-create-app-user.sh'),
      'utf8'
    );
    assert.match(appUserScript, /roles:\s*\[\{\s*role:\s*'readWrite',\s*db:\s*'hackhub'\s*\}\]/);

    const rootClient = new MongoClient(rootUri, { serverSelectionTimeoutMS: 3000 });
    try {
      await rootClient.connect();
      await rootClient.db('hackhub').command({
        createUser: appUser,
        pwd: appPassword,
        roles: [{ role: 'readWrite', db: 'hackhub' }],
      });
      await rootClient.db('unrelated').collection('private_probe').insertOne({
        _id: 'admin-seeded-data',
        value: 'must-not-be-readable-by-app-user',
      });
    } finally {
      await rootClient.close();
    }
  });

  after(async () => {
    if (mongo) {
      await mongo.stop();
    }
  });

  it('rejects protected database operations without MongoDB credentials', async () => {
    const client = new MongoClient(unauthenticatedUri, { serverSelectionTimeoutMS: 3000 });
    try {
      await client.connect();
      await assert.rejects(
        client.db('hackhub').collection('auth_probe').findOne({ _id: 'unauthenticated' }),
        (error) => error.code === 13 || error.codeName === 'Unauthorized'
      );
    } finally {
      await client.close();
    }
  });

  it('allows hackhub_app to read and write HackHub but denies unrelated and admin access', async () => {
    const client = new MongoClient(appUri, { serverSelectionTimeoutMS: 3000 });
    try {
      await client.connect();
      const collection = client.db('hackhub').collection('auth_probe');
      await collection.insertOne({ _id: 'app-user-access', value: 'isolated-test' });
      assert.deepEqual(await collection.findOne({ _id: 'app-user-access' }), {
        _id: 'app-user-access',
        value: 'isolated-test',
      });

      await assert.rejects(
        client.db('unrelated').collection('private_probe').findOne({}),
        (error) => error.code === 13 || error.codeName === 'Unauthorized'
      );
      await assert.rejects(
        client.db('admin').command({
          createUser: 'unauthorized_probe',
          pwd: randomBytes(32).toString('hex'),
          roles: [],
        }),
        (error) => error.code === 13 || error.codeName === 'Unauthorized'
      );
    } finally {
      await client.close();
    }
  });

  it('allows the API Mongo connector to authenticate using the scoped app URI', () => {
    const result = runNode(
      "require('./config/db')().then(() => require('mongoose').disconnect())",
      { MONGODB_URI: appUri },
      10000
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /MongoDB connected successfully/);
  });

  it('fails API startup when MONGODB_URI is missing, even if MONGO_URI is set', () => {
    const result = runNode(
      "require('./src/server')",
      { MONGODB_URI: '', MONGO_URI: appUri }
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0);
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /MONGODB_URI must be configured before starting the API/
    );
  });

  it('fails the legacy Mongo connector closed when only MONGO_URI is set', () => {
    const result = runNode(
      "require('./config/db')()",
      { MONGODB_URI: '', MONGO_URI: appUri }
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0);
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /MONGODB_URI must be configured before starting the API/
    );
  });

  it('fails API startup when MONGODB_URI is invalid', () => {
    const result = runNode(
      "require('./src/server')",
      { MONGODB_URI: 'not-a-mongodb-uri', MONGO_URI: '' }
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /failed to start hackhub-api/);
  });
});
