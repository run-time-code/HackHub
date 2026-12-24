'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const readline = require('node:readline');

function normalizeEndpoint(value) {
  let rest = String(value || '').trim();
  if (rest.includes('://')) {
    rest = rest.split('://')[1];
  }
  const authority = rest.split('/')[0].split('?')[0].split('@').pop();
  return authority
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
}

function endpointHosts(endpoint) {
  return new Set(
    normalizeEndpoint(endpoint)
      .split(',')
      .map((host) => {
        const normalized = host.trim();
        if (normalized.startsWith('[')) {
          const closingBracket = normalized.indexOf(']');
          return closingBracket > 0
            ? normalized.slice(1, closingBracket).toLowerCase()
            : '';
        }
        return normalized.split(':')[0].toLowerCase();
      })
      .filter(Boolean)
  );
}

function parseMongoUri(uri, label) {
  const match = String(uri || '')
    .trim()
    .match(/^mongodb(?:\+srv)?:\/\/([^/?#]+)(?:\/([^?#]*))?(?:\?[^#]*)?$/i);
  if (!match) {
    throw new Error(`${label} must be a valid MongoDB URI`);
  }
  const endpoint = normalizeEndpoint(match[1]);
  const encodedName = match[2] || '';
  if (!endpoint || !encodedName) {
    throw new Error(`${label} must include an endpoint and database name`);
  }

  try {
    return {
      endpoint,
      database: decodeURIComponent(encodedName),
    };
  } catch {
    throw new Error(`${label} has an invalid encoded database name`);
  }
}

function validateRestoreConfiguration({
  sourceUri,
  restoreUri,
  productionUri,
  restoreEndpointAllowlist,
  confirmation,
}) {
  if (!sourceUri) {
    throw new Error('MONGODB_URI is required');
  }
  if (!restoreUri) {
    throw new Error('RESTORE_MONGODB_URI is required');
  }
  if (!productionUri) {
    throw new Error('MONGO_PRODUCTION_URI is required');
  }
  if (!restoreEndpointAllowlist || !String(restoreEndpointAllowlist).trim()) {
    throw new Error('RESTORE_ENDPOINT_ALLOWLIST is required');
  }
  if (confirmation !== 'isolated-non-production') {
    throw new Error('RESTORE_TARGET_CONFIRMATION must be isolated-non-production');
  }

  const source = parseMongoUri(sourceUri, 'MONGODB_URI');
  const restore = parseMongoUri(restoreUri, 'RESTORE_MONGODB_URI');
  const production = parseMongoUri(productionUri, 'MONGO_PRODUCTION_URI');
  const { endpoint: sourceEndpoint } = source;
  const { endpoint: restoreEndpoint } = restore;
  const { endpoint: productionEndpoint } = production;
  if (sourceEndpoint === restoreEndpoint) {
    throw new Error('Refusing restore: source and restore must use separate MongoDB endpoints');
  }

  const allowedEndpoints = String(restoreEndpointAllowlist)
    .split(';')
    .map(normalizeEndpoint)
    .filter(Boolean);
  if (!allowedEndpoints.includes(restoreEndpoint)) {
    throw new Error('Refusing restore: target endpoint is not in RESTORE_ENDPOINT_ALLOWLIST');
  }

  const restoreHosts = endpointHosts(restoreEndpoint);
  const productionHosts = endpointHosts(productionEndpoint);
  if ([...restoreHosts].some((host) => productionHosts.has(host))) {
    throw new Error('Refusing restore: target endpoint matches the production endpoint');
  }

  if (source.database === restore.database) {
    throw new Error('Refusing restore: use a distinct restore database name');
  }
  if (
    /prod|production/i.test(restore.database) ||
    restore.database === production.database
  ) {
    throw new Error('Refusing restore: production database names cannot be restore targets');
  }

  return true;
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const result = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      result[key] = canonicalize(value[key]);
    }
    return result;
  }
  return value;
}

async function checksumFile(filePath) {
  const hash = crypto.createHash('sha256');
  const lines = readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity,
  });
  let collections = 0;
  let documents = 0;
  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;
    if (!line.trim()) {
      throw new Error(`Empty backup verification record at line ${lineNumber}`);
    }

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error(`Invalid backup verification record at line ${lineNumber}`);
    }
    if (!record || typeof record !== 'object' || typeof record.kind !== 'string') {
      throw new Error(`Invalid backup verification record at line ${lineNumber}`);
    }
    if (record.kind === 'collection' && typeof record.name === 'string') {
      collections += 1;
    } else if (
      record.kind === 'document' &&
      typeof record.name === 'string' &&
      Object.prototype.hasOwnProperty.call(record, 'document')
    ) {
      documents += 1;
    } else {
      throw new Error(`Invalid backup verification record at line ${lineNumber}`);
    }

    hash.update(`${JSON.stringify(canonicalize(record))}\n`);
  }

  return {
    sha256: hash.digest('hex'),
    collections,
    documents,
  };
}

async function verifyFiles(sourcePath, restorePath) {
  const [source, restored] = await Promise.all([
    checksumFile(sourcePath),
    checksumFile(restorePath),
  ]);
  return {
    source,
    restored,
    matches:
      source.sha256 === restored.sha256 &&
      source.collections === restored.collections &&
      source.documents === restored.documents,
  };
}

function printVerification(result) {
  console.log(`source_data_sha256=${result.source.sha256}`);
  console.log(`restore_data_sha256=${result.restored.sha256}`);
  console.log(`source_collection_records=${result.source.collections}`);
  console.log(`restore_collection_records=${result.restored.collections}`);
  console.log(`source_document_records=${result.source.documents}`);
  console.log(`restore_document_records=${result.restored.documents}`);
  console.log(`data_match=${result.matches}`);
}

async function main() {
  const mode = process.argv[2];
  if (mode === 'validate') {
    validateRestoreConfiguration({
      sourceUri: process.env.MONGODB_URI,
      restoreUri: process.env.RESTORE_MONGODB_URI,
      productionUri: process.env.MONGO_PRODUCTION_URI,
      restoreEndpointAllowlist: process.env.RESTORE_ENDPOINT_ALLOWLIST,
      confirmation: process.env.RESTORE_TARGET_CONFIRMATION,
    });
    return;
  }

  if (mode === 'compare' && process.argv.length === 5) {
    const result = await verifyFiles(process.argv[3], process.argv[4]);
    printVerification(result);
    if (!result.matches) {
      process.exitCode = 1;
    }
    return;
  }

  throw new Error('Usage: backup-restore-verification.js validate|compare <source> <restore>');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Backup/restore verification failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  checksumFile,
  normalizeEndpoint,
  validateRestoreConfiguration,
  verifyFiles,
};
