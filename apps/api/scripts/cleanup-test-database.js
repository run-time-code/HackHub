'use strict';

const { MongoClient } = require('mongodb');

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

async function cleanupTestDatabase() {
  const uri = requireEnv('MONGO_TEST_CLEANUP_URI');
  const confirmedName = requireEnv('TEST_DATABASE_NAME');
  const confirmation = requireEnv('TEST_DATABASE_CONFIRMATION');

  if (confirmation !== `drop-${confirmedName}`) {
    throw new Error('Set TEST_DATABASE_CONFIRMATION=drop-<database-name>');
  }
  if (!/(^|[_-])(test|qa|staging)($|[_-])/i.test(confirmedName)) {
    throw new Error('Refusing to drop: database name must identify a test, QA, or staging database');
  }
  if (/production|prod/i.test(confirmedName)) {
    throw new Error('Refusing to drop a production-named database');
  }

  if (process.env.MONGO_PRODUCTION_URI) {
    const endpoint = (value) => {
      const rest = String(value).split('://')[1] || '';
      return rest.split('@').pop().split('/')[0].split('?')[0];
    };
    if (endpoint(uri) === endpoint(process.env.MONGO_PRODUCTION_URI)) {
      throw new Error('Refusing to connect test cleanup to the production endpoint');
    }
  }

  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  });
  await client.connect();
  try {
    const db = client.db(confirmedName);
    await db.dropDatabase();
    console.log(`PASS: dropped explicitly authorized test database ${confirmedName}`);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  cleanupTestDatabase().catch((error) => {
    const message = String(error?.message || error)
      .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@[^\s]+/gi, 'mongodb://<redacted>')
      .replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, 'mongodb://<redacted>');
    console.error(`FAIL: ${message}`);
    process.exit(1);
  });
}

module.exports = { cleanupTestDatabase };
