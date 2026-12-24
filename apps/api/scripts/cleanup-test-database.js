'use strict';

const { MongoClient } = require('mongodb');

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function normalizeEndpoint(value) {
  let rest = String(value || '').trim();
  if (rest.includes('://')) {
    rest = rest.split('://')[1];
  }
  return rest
    .split('/')[0]
    .split('?')[0]
    .split('@')
    .pop()
    .trim()
    .toLowerCase();
}

function endpointSet(value) {
  const endpoints = new Set();
  const source = String(value || '').trim();
  const hostSource = source.includes('://')
    ? source.split('://')[1].split('/')[0].split('?')[0].split('@').pop()
    : source;

  for (const endpoint of hostSource.split(',')) {
    const normalized = normalizeEndpoint(endpoint);
    if (normalized) {
      endpoints.add(normalized);
    }
  }
  return endpoints;
}

function databaseNameFromUri(value) {
  const rest = String(value || '').split('://')[1];
  if (!rest) {
    return '';
  }
  const slash = rest.indexOf('/');
  if (slash < 0) {
    return '';
  }
  return rest
    .slice(slash + 1)
    .split('?')[0]
    .split('/')[0]
    .trim();
}

function validateTestDatabaseCleanup({
  uri,
  confirmedName,
  confirmation,
  productionUri,
  testEndpointAllowlist,
}) {
  if (!testEndpointAllowlist || !String(testEndpointAllowlist).trim()) {
    throw new Error('MONGO_TEST_ENDPOINT_ALLOWLIST is required');
  }
  if (confirmation !== `drop-${confirmedName}`) {
    throw new Error('Set TEST_DATABASE_CONFIRMATION=drop-<database-name>');
  }
  if (!/(^|[_-])(test|qa|staging)($|[_-])/i.test(confirmedName)) {
    throw new Error('Refusing to drop: database name must identify a test, QA, or staging database');
  }
  if (/production|prod/i.test(confirmedName)) {
    throw new Error('Refusing to drop a production-named database');
  }

  const uriEndpoints = endpointSet(uri);
  if (uriEndpoints.size === 0) {
    throw new Error('MONGO_TEST_CLEANUP_URI must include an explicit MongoDB endpoint');
  }
  const allowedEndpoints = endpointSet(testEndpointAllowlist);
  if (allowedEndpoints.size === 0) {
    throw new Error('MONGO_TEST_ENDPOINT_ALLOWLIST must contain explicit endpoint hosts');
  }
  for (const endpoint of uriEndpoints) {
    if (!allowedEndpoints.has(endpoint)) {
      throw new Error('Refusing to connect test cleanup outside the explicit test endpoint allowlist');
    }
  }

  const productionEndpoints = endpointSet(productionUri);
  for (const endpoint of uriEndpoints) {
    if (productionEndpoints.has(endpoint)) {
      throw new Error('Refusing to connect test cleanup to the production endpoint');
    }
  }

  const uriDatabase = databaseNameFromUri(uri);
  if (!uriDatabase || uriDatabase !== confirmedName) {
    throw new Error('Refusing to drop: the cleanup URI database must match TEST_DATABASE_NAME');
  }

  return true;
}

async function cleanupTestDatabase() {
  const uri = requireEnv('MONGO_TEST_CLEANUP_URI');
  const confirmedName = requireEnv('TEST_DATABASE_NAME');
  const confirmation = requireEnv('TEST_DATABASE_CONFIRMATION');
  const productionUri = requireEnv('MONGO_PRODUCTION_URI');
  const testEndpointAllowlist = requireEnv('MONGO_TEST_ENDPOINT_ALLOWLIST');

  validateTestDatabaseCleanup({
    uri,
    confirmedName,
    confirmation,
    productionUri,
    testEndpointAllowlist,
  });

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

module.exports = {
  cleanupTestDatabase,
  endpointSet,
  normalizeEndpoint,
  validateTestDatabaseCleanup,
};
