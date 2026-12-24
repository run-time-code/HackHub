'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const {
  validateRestoreConfiguration,
  verifyFiles,
} = require('../scripts/backup-restore-verification');

const validConfiguration = {
  sourceUri: 'mongodb://source-db.example:27017/hackhub',
  restoreUri: 'mongodb://restore-db.example:27017/hackhub-restore',
  productionUri: 'mongodb://production-db.example:27017/hackhub-production',
  restoreEndpointAllowlist: 'restore-db.example:27017',
  confirmation: 'isolated-non-production',
};

async function withVerificationFiles(sourceRecords, restoreRecords, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hackhub-restore-verification-'));
  const sourcePath = path.join(directory, 'source.ndjson');
  const restorePath = path.join(directory, 'restore.ndjson');

  try {
    await fs.writeFile(
      sourcePath,
      sourceRecords.map((record) => JSON.stringify(record)).join('\n') + '\n',
      { mode: 0o600 }
    );
    await fs.writeFile(
      restorePath,
      restoreRecords.map((record) => JSON.stringify(record)).join('\n') + '\n',
      { mode: 0o600 }
    );
    return await callback(sourcePath, restorePath);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

describe('backup and restore verification', () => {
  it('accepts a restored dataset with identical canonical documents', async () => {
    const source = [
      { kind: 'collection', name: 'users' },
      {
        kind: 'document',
        name: 'users',
        document: { _id: { $oid: '64b000000000000000000001' }, name: 'Ada', enabled: true },
      },
    ];
    const restored = [
      { name: 'users', kind: 'collection' },
      {
        document: { enabled: true, name: 'Ada', _id: { $oid: '64b000000000000000000001' } },
        name: 'users',
        kind: 'document',
      },
    ];

    await withVerificationFiles(source, restored, async (sourcePath, restorePath) => {
      const result = await verifyFiles(sourcePath, restorePath);
      assert.equal(result.matches, true);
      assert.equal(result.source.collections, 1);
      assert.equal(result.source.documents, 1);
      assert.equal(result.source.sha256, result.restored.sha256);
    });
  });

  it('detects a missing restored document even when the collection remains', async () => {
    const source = [
      { kind: 'collection', name: 'users' },
      { kind: 'document', name: 'users', document: { _id: 'one', name: 'Ada' } },
      { kind: 'document', name: 'users', document: { _id: 'two', name: 'Grace' } },
    ];
    const restored = source.slice(0, 2);

    await withVerificationFiles(source, restored, async (sourcePath, restorePath) => {
      const result = await verifyFiles(sourcePath, restorePath);
      assert.equal(result.matches, false);
      assert.equal(result.source.documents, 2);
      assert.equal(result.restored.documents, 1);
      assert.notEqual(result.source.sha256, result.restored.sha256);
    });
  });

  it('detects modified or corrupted restored documents', async () => {
    const source = [
      { kind: 'collection', name: 'users' },
      { kind: 'document', name: 'users', document: { _id: 'one', name: 'Ada' } },
    ];
    const modified = [
      source[0],
      { kind: 'document', name: 'users', document: { _id: 'one', name: 'Eve' } },
    ];

    await withVerificationFiles(source, modified, async (sourcePath, restorePath) => {
      const result = await verifyFiles(sourcePath, restorePath);
      assert.equal(result.matches, false);
      assert.equal(result.source.documents, result.restored.documents);
      assert.notEqual(result.source.sha256, result.restored.sha256);
    });

    await withVerificationFiles(source, source, async (_sourcePath, restorePath) => {
      await fs.writeFile(restorePath, '{"kind":"document","name":"users","document":\n');
      await assert.rejects(verifyFiles(_sourcePath, restorePath), /Invalid backup verification record/);
    });
  });

  it('requires an explicitly allowlisted non-production restore endpoint and database', () => {
    assert.equal(validateRestoreConfiguration(validConfiguration), true);

    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreEndpointAllowlist: '',
      }),
      /RESTORE_ENDPOINT_ALLOWLIST is required/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreEndpointAllowlist: 'other-db.example:27017',
      }),
      /not in RESTORE_ENDPOINT_ALLOWLIST/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreUri: 'mongodb://production-db.example:27017/hackhub-restore',
        restoreEndpointAllowlist: 'production-db.example:27017',
      }),
      /matches the production endpoint/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreUri: 'mongodb://restore-db.example:27018/hackhub-restore',
      }),
      /not in RESTORE_ENDPOINT_ALLOWLIST/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreUri: 'mongodb://restore-db.example:27017/hackhub-production',
      }),
      /production database names/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreUri: 'mongodb://source-db.example:27017/hackhub-restore',
      }),
      /separate MongoDB endpoints/
    );
    assert.throws(
      () => validateRestoreConfiguration({
        ...validConfiguration,
        restoreUri: 'mongodb://restore-db.example:27017/hackhub',
      }),
      /distinct restore database name/
    );
  });
});
