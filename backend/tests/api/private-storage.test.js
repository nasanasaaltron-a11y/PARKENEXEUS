// Evidence storage adapter contract tests: fail-closed configuration, local
// staging/commit semantics, and path safety. Temp dirs only; no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  createEvidenceStorage,
  createLocalEvidenceStorage,
  resolveEvidenceStorageConfig,
} from '../../src/private-storage.js';

const SHA = 'a'.repeat(64);

function tempRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'parkenexeus-storage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('production without a driver/root fails every evidence operation closed', async () => {
  const storage = createEvidenceStorage({ env: { NODE_ENV: 'production' } });
  assert.equal(storage.configured, false);
  assert.equal(storage.driver, 'unconfigured');
  assert.match(storage.reason, /not configured in production/);

  const key = `originals/aa/${SHA}.jpg`;
  const operations = [
    () => storage.put({ kind: 'originals', sha256: SHA, ext: 'jpg', data: Buffer.from('x') }),
    () => storage.commit({ key, stagingId: 'b'.repeat(32) }),
    () => storage.markPendingReference({ key, stagingId: 'b'.repeat(32) }),
    () => storage.clearPendingReference('b'.repeat(32)),
    () => storage.get(key),
    () => storage.exists(key),
    () => storage.remove(key),
    () => storage.list({ area: 'staging' }),
  ];
  for (const operation of operations) {
    await assert.rejects(
      operation,
      (err) => err.status === 503 && err.code === 'EVIDENCE_STORAGE_NOT_CONFIGURED',
    );
  }
});

test('unsupported drivers fail closed instead of falling back to local disk', () => {
  const storage = createEvidenceStorage({
    env: {
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 's3',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: 'ignored',
    },
  });
  assert.equal(storage.configured, false);
  assert.match(storage.reason, /Unsupported evidence storage driver "s3"/);

  // A driver alone is not enough in production, and a root alone is not either.
  assert.equal(
    createEvidenceStorage({
      env: { NODE_ENV: 'production', PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local' },
    }).configured,
    false,
  );
});

test('hosted production/local-only mode is explicit; no implicit shared-durable local disk', async () => {
  const hosted = createEvidenceStorage({
    env: {
      NODE_ENV: 'production',
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: 'E:/tmp/private',
    },
  });
  assert.equal(hosted.configured, false);
  assert.match(hosted.reason, /shared durable driver/);

  const hostedTarget = createEvidenceStorage({
    env: {
      PARKENEXEUS_DEPLOYMENT_TARGET: 'hosted',
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: 'E:/tmp/private',
    },
  });
  assert.equal(hostedTarget.configured, false);
  const unsafeHostedOverride = createEvidenceStorage({
    env: {
      NODE_ENV: 'production',
      PARKENEXEUS_DEPLOYMENT_TARGET: 'hosted',
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: 'E:/tmp/private',
      PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY: 'true',
    },
  });
  assert.equal(unsafeHostedOverride.configured, false);

  const explicitLocalOnly = createEvidenceStorage({
    env: {
      NODE_ENV: 'production',
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: 'E:/tmp/private',
      PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY: 'true',
    },
  });
  assert.equal(explicitLocalOnly.configured, true);
  assert.equal(explicitLocalOnly.localOnly, true);
});

test('development defaults to local disk; explicit driver/root resolve by env name only', (t) => {
  const root = tempRoot(t);
  const devDefault = resolveEvidenceStorageConfig({ env: {} });
  assert.equal(devDefault.configured, true);
  assert.equal(devDefault.driver, 'local');

  const explicit = resolveEvidenceStorageConfig({
    env: {
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: root,
    },
  });
  assert.equal(explicit.configured, true);
  assert.equal(explicit.rootDir, root);

  const production = resolveEvidenceStorageConfig({
    env: {
      NODE_ENV: 'production',
      PARKENEXEUS_EVIDENCE_STORAGE_DRIVER: 'local',
      PARKENEXEUS_EVIDENCE_STORAGE_ROOT: root,
      PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY: 'true',
    },
  });
  assert.equal(production.configured, true);
  assert.equal(production.rootDir, root);
  assert.equal(production.localOnly, true);
});

test('local adapter stages writes, commits after success, and is idempotent', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  const handle = await storage.put({
    kind: 'originals',
    sha256: SHA,
    ext: 'png',
    data: Buffer.from('evidence'),
  });
  assert.equal(handle.key, `originals/aa/${SHA}.png`);
  assert.equal(await storage.exists(handle.key), false);
  const staged = await storage.list({ area: 'staging' });
  assert.equal(staged.length, 1);
  assert.equal(staged[0].hasManifest, true);

  await storage.commit(handle);
  assert.equal(await storage.exists(handle.key), true);
  assert.equal((await storage.get(handle.key)).toString(), 'evidence');
  assert.equal((await storage.list({ area: 'staging' })).length, 0);

  const again = await storage.put({
    kind: 'originals',
    sha256: SHA,
    ext: 'png',
    data: Buffer.from('evidence'),
  });
  const second = await storage.commit(again);
  assert.equal(second.deduplicated, true);

  assert.equal(await storage.remove(handle.key), true);
  assert.equal(await storage.exists(handle.key), false);
});

test('local adapter recovers a commit interrupted after rename and before manifest cleanup', async (t) => {
  const rootDir = tempRoot(t);
  const storage = createLocalEvidenceStorage({ rootDir });
  const handle = await storage.put({
    kind: 'originals',
    sha256: SHA,
    ext: 'png',
    data: Buffer.from('crash-recovery'),
  });

  // Simulate a process crash after the atomic rename but before manifest cleanup.
  const stagedPath = join(rootDir, 'staging', handle.stagingId);
  const finalPath = join(rootDir, ...handle.key.split('/'));
  mkdirSync(dirname(finalPath), { recursive: true });
  renameSync(stagedPath, finalPath);

  // Restart: a brand-new adapter instance sees the durable manifest and committed key.
  const restarted = createLocalEvidenceStorage({ rootDir });
  const before = await restarted.list({ area: 'staging' });
  assert.equal(before.length, 1);
  assert.equal(before[0].hasManifest, true);
  assert.equal(before[0].hasData, false);
  assert.equal(before[0].key, handle.key);

  const recovered = await restarted.commit(handle);
  assert.equal(recovered.key, handle.key);
  assert.equal(recovered.recovered, true);
  assert.equal(await restarted.exists(handle.key), true);
  assert.equal((await restarted.get(handle.key)).toString(), 'crash-recovery');
  assert.equal((await restarted.list({ area: 'staging' })).length, 0);

  // A second retry after recovery is still idempotent and preserves the bytes.
  const retried = await restarted.commit(handle);
  assert.equal(retried.recovered, true);
  assert.equal((await restarted.get(handle.key)).toString(), 'crash-recovery');
});

test('pending references are listed while a writer is in flight and cleared explicitly', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  const handle = await storage.put({
    kind: 'originals',
    sha256: SHA,
    ext: 'png',
    data: Buffer.from('in-flight'),
  });
  await storage.markPendingReference(handle);
  await storage.commit(handle);

  let staged = await storage.list({ area: 'staging' });
  assert.equal(staged.length, 1);
  assert.equal(staged[0].hasPendingRef, true);
  assert.equal(staged[0].pendingKey, handle.key);
  assert.equal(typeof staged[0].pendingAtMs, 'number');

  assert.equal(await storage.clearPendingReference(handle), true);
  assert.equal(await storage.clearPendingReference(handle), false);
  staged = await storage.list({ area: 'staging' });
  assert.equal(staged.length, 0);

  // Removing a stale staging id also removes its pending-reference marker.
  const other = await storage.put({
    kind: 'originals',
    sha256: 'b'.repeat(64),
    ext: 'png',
    data: Buffer.from('stale'),
  });
  await storage.markPendingReference(other);
  assert.equal(await storage.remove(other.stagingId), true);
  assert.equal((await storage.list({ area: 'staging' })).length, 0);
  assert.equal(await storage.exists(other.key), false);
});
