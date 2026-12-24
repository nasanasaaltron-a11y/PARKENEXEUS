// Evidence reconciliation tests: staging TTL, rejected-evidence retention,
// approved/shared evidence protection, and dry-run/CLI mode. Temp dirs only.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createEvidenceStorage, createLocalEvidenceStorage } from '../../src/private-storage.js';
import {
  DEFAULT_EVIDENCE_RETENTION,
  reconcileEvidenceStorage,
  resolveEvidenceRetentionPolicy,
  resolveReconcileMode,
} from '../../src/evidence-reconcile.js';
import { createIncidentService } from '../../src/incident-service.js';
import {
  createIncidentHarness,
  makeTestPng,
  newNonce,
  submitTestIncident,
} from './incident-fixtures.js';

const SHA = (digit) => digit.repeat(64);

function tempRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'parkenexeus-reconcile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function commitObject(storage, sha) {
  const handle = await storage.put({
    kind: 'originals',
    sha256: sha,
    ext: 'jpg',
    data: Buffer.from(`evidence-${sha.slice(0, 4)}`),
  });
  await storage.commit(handle);
  return handle.key;
}

test('reconciliation removes expired rejected evidence but never approved or shared objects', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  const nowMs = Date.now();
  const daysAgo = (days) => new Date(nowMs - days * 86_400_000).toISOString();

  const rejectedOld = await commitObject(storage, SHA('1'));
  const rejectedRecent = await commitObject(storage, SHA('2'));
  const approvedOld = await commitObject(storage, SHA('3'));
  const shared = await commitObject(storage, SHA('4'));
  const pendingOld = await commitObject(storage, SHA('5'));

  const repository = {
    async listIncidentEvidenceForReconciliation() {
      return [
        {
          reportId: 'inc_rej_old',
          reviewStatus: 'rejected',
          reviewedAt: daysAgo(40),
          updatedAt: daysAgo(40),
          photos: [
            { originalKey: rejectedOld, redactedKey: null },
            { originalKey: shared, redactedKey: null },
          ],
        },
        {
          reportId: 'inc_rej_new',
          reviewStatus: 'rejected',
          reviewedAt: daysAgo(10),
          updatedAt: daysAgo(10),
          photos: [{ originalKey: rejectedRecent, redactedKey: null }],
        },
        {
          reportId: 'inc_appr',
          reviewStatus: 'approved',
          reviewedAt: daysAgo(100),
          updatedAt: daysAgo(100),
          photos: [
            { originalKey: approvedOld, redactedKey: null },
            { originalKey: shared, redactedKey: null },
          ],
        },
        {
          reportId: 'inc_pending',
          reviewStatus: 'pending',
          reviewedAt: null,
          updatedAt: daysAgo(200),
          photos: [{ originalKey: pendingOld, redactedKey: null }],
        },
      ];
    },
  };

  const dry = await reconcileEvidenceStorage({ repository, storage, now: () => nowMs, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.evidenceRemoved, 1, 'only the expired rejected object is eligible');
  assert.equal(dry.skippedSharedObjects, 1, 'shared object is protected');
  assert.equal(dry.missingReferencedObjects, 0);
  assert.equal(await storage.exists(rejectedOld), true, 'dry run must not delete');

  const applied = await reconcileEvidenceStorage({
    repository,
    storage,
    now: () => nowMs,
    dryRun: false,
  });
  assert.equal(applied.evidenceRemoved, 1);
  assert.equal(await storage.exists(rejectedOld), false);
  for (const key of [rejectedRecent, approvedOld, shared, pendingOld]) {
    assert.equal(await storage.exists(key), true, `${key} must be retained`);
  }
});

test('reconciliation clears staged objects only after the staging TTL', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  await storage.put({
    kind: 'originals',
    sha256: SHA('a'),
    ext: 'png',
    data: Buffer.from('staged'),
  });
  const repository = { async listIncidentEvidenceForReconciliation() { return []; } };
  const nowMs = Date.now();

  const early = await reconcileEvidenceStorage({ repository, storage, now: () => nowMs, dryRun: false });
  assert.equal(early.stagedRemoved, 0);

  const later = await reconcileEvidenceStorage({
    repository,
    storage,
    now: () => nowMs + 25 * 3_600_000,
    dryRun: false,
  });
  assert.equal(later.stagedRemoved, 1);
  assert.equal((await storage.list({ area: 'staging' })).length, 0);
});

test('referenced-but-missing evidence is reported, never fabricated', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  const repository = {
    async listIncidentEvidenceForReconciliation() {
      return [
        {
          reportId: 'inc_missing',
          reviewStatus: 'approved',
          reviewedAt: null,
          updatedAt: new Date().toISOString(),
          photos: [{ originalKey: `originals/aa/${SHA('9')}.jpg`, redactedKey: null }],
        },
      ];
    },
  };
  const summary = await reconcileEvidenceStorage({ repository, storage, dryRun: true });
  assert.equal(summary.missingReferencedObjects, 1);
  assert.equal(summary.evidenceRemoved, 0);
});

test('reconciliation fails closed when evidence storage is unconfigured', async () => {
  const storage = createEvidenceStorage({ env: { NODE_ENV: 'production' } });
  await assert.rejects(
    () =>
      reconcileEvidenceStorage({
        repository: { async listIncidentEvidenceForReconciliation() { return []; } },
        storage,
      }),
    (err) => err.status === 503 && err.code === 'EVIDENCE_STORAGE_NOT_CONFIGURED',
  );
});

test('retention defaults and reconcile CLI mode are explicit', () => {
  assert.deepEqual(resolveEvidenceRetentionPolicy({}), { ...DEFAULT_EVIDENCE_RETENTION });
  assert.equal(
    resolveEvidenceRetentionPolicy({ PARKENEXEUS_EVIDENCE_STAGING_TTL_HOURS: '6' }).stagingTtlHours,
    6,
  );
  assert.equal(
    resolveEvidenceRetentionPolicy({ PARKENEXEUS_EVIDENCE_REJECTED_RETENTION_DAYS: '7' })
      .rejectedRetentionDays,
    7,
  );
  assert.equal(
    resolveEvidenceRetentionPolicy({ PARKENEXEUS_EVIDENCE_STAGING_TTL_HOURS: 'nope' }).stagingTtlHours,
    DEFAULT_EVIDENCE_RETENTION.stagingTtlHours,
  );

  assert.equal(resolveReconcileMode({ argv: [], env: {} }).apply, false, 'dry run by default');
  assert.equal(resolveReconcileMode({ argv: ['--apply'], env: {} }).apply, true);
  assert.equal(resolveReconcileMode({ argv: [], env: { NODE_ENV: 'production' } }).refused, true);
  assert.equal(
    resolveReconcileMode({ argv: ['--allow-production'], env: { NODE_ENV: 'production' } }).refused,
    false,
  );
});

test('unreferenced committed objects are removed only after the grace period', async (t) => {
  const storage = createLocalEvidenceStorage({ rootDir: tempRoot(t) });
  const nowMs = Date.now();
  const orphan = await commitObject(storage, SHA('6'));
  const referenced = await commitObject(storage, SHA('7'));
  const repository = {
    async listIncidentEvidenceForReconciliation() {
      return [
        {
          reportId: 'inc_keep',
          reviewStatus: 'approved',
          reviewedAt: null,
          updatedAt: new Date(nowMs).toISOString(),
          photos: [{ originalKey: referenced, redactedKey: null }],
        },
      ];
    },
  };

  const early = await reconcileEvidenceStorage({
    repository,
    storage,
    now: () => nowMs + 3_600_000,
    dryRun: false,
  });
  assert.equal(early.unreferencedRemoved, 0);
  assert.equal(early.evidenceRemoved, 0);
  assert.equal(await storage.exists(orphan), true, 'within grace an unreferenced key is kept');
  assert.equal(await storage.exists(referenced), true);

  const later = await reconcileEvidenceStorage({
    repository,
    storage,
    now: () => nowMs + 25 * 3_600_000,
    dryRun: false,
  });
  assert.equal(later.unreferencedRemoved, 1);
  assert.equal(await storage.exists(orphan), false);
  assert.equal(await storage.exists(referenced), true, 'a referenced key is never removed');
});

test('active pending references protect in-flight committed keys from reconciliation', async (t) => {
  const rootDir = tempRoot(t);
  const storage = createLocalEvidenceStorage({ rootDir });
  const nowMs = Date.now();

  // In-flight writer: marker is written before commit, while the key is still unreferenced.
  const handle = await storage.put({
    kind: 'originals',
    sha256: SHA('8'),
    ext: 'jpg',
    data: Buffer.from('in-flight-retention'),
  });
  await storage.markPendingReference(handle);
  await storage.commit(handle);
  const key = handle.key;

  const daysAgo = (days) => new Date(nowMs - days * 86_400_000).toISOString();
  const retentionRepo = {
    async listIncidentEvidenceForReconciliation() {
      return [
        {
          reportId: 'inc_rej_inflight',
          reviewStatus: 'rejected',
          reviewedAt: daysAgo(40),
          updatedAt: daysAgo(40),
          photos: [{ originalKey: key, redactedKey: null }],
        },
      ];
    },
  };

  const protectedSummary = await reconcileEvidenceStorage({
    repository: retentionRepo,
    storage,
    now: () => nowMs,
    dryRun: false,
  });
  assert.equal(protectedSummary.skippedDueToPending, 1);
  assert.equal(protectedSummary.evidenceRemoved, 0);
  assert.equal(await storage.exists(key), true, 'pending in-flight key must not be deleted');

  assert.equal(await storage.clearPendingReference(handle), true);
  const unprotectedSummary = await reconcileEvidenceStorage({
    repository: retentionRepo,
    storage,
    now: () => nowMs,
    dryRun: false,
  });
  assert.equal(unprotectedSummary.evidenceRemoved, 1);
  assert.equal(await storage.exists(key), false);

  // Pending protection also applies to unreferenced committed objects past grace.
  const orphanHandle = await storage.put({
    kind: 'originals',
    sha256: SHA('b'),
    ext: 'jpg',
    data: Buffer.from('in-flight-unreferenced'),
  });
  await storage.markPendingReference(orphanHandle);
  await storage.commit(orphanHandle);
  const orphanPath = join(rootDir, ...orphanHandle.key.split('/'));
  const oldSeconds = (nowMs - 30 * 3_600_000) / 1000;
  utimesSync(orphanPath, oldSeconds, oldSeconds);
  const emptyRepo = { async listIncidentEvidenceForReconciliation() { return []; } };

  const graceProtected = await reconcileEvidenceStorage({
    repository: emptyRepo,
    storage,
    now: () => nowMs + 3_600_000,
    dryRun: false,
  });
  assert.equal(graceProtected.skippedDueToPending, 1);
  assert.equal(graceProtected.unreferencedRemoved, 0);
  assert.equal(await storage.exists(orphanHandle.key), true);

  await storage.clearPendingReference(orphanHandle);
  const graceExpired = await reconcileEvidenceStorage({
    repository: emptyRepo,
    storage,
    now: () => nowMs + 3_600_000,
    dryRun: false,
  });
  assert.equal(graceExpired.unreferencedRemoved, 1);
  assert.equal(await storage.exists(orphanHandle.key), false);
});

test('reconciliation and a concurrent same-content writer are serialized and never delete the referenced key', async (t) => {
  const baseNow = Date.now();
  const reviewTime = baseNow - 40 * 86_400_000;
  const h = createIncidentHarness({ nowMs: reviewTime });
  t.after(() => rmSync(h.storageRoot, { recursive: true, force: true }));

  const png = await makeTestPng();
  const oldCapturedAt = new Date(reviewTime - 5 * 60_000).toISOString();
  const first = await submitTestIncident(h.service, h.actors.opA, {
    png,
    nonce: newNonce('first'),
    payload: { capturedAt: oldCapturedAt },
  });
  const firstInternal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: first.reportId,
  });
  const key = firstInternal.photos[0].originalKey;
  assert.equal(await h.storage.exists(key), true);

  await h.service.reviewIncident(
    h.actors.curator1,
    first.reportId,
    { decision: 'rejected', reason: 'synthetic retention expiry [TEST]' },
    newNonce('reject'),
  );
  // Reconcile at "now": the rejected report is 40 days old and expired, while the
  // concurrent writer's pending reference is fresh.
  h.setNowMs(baseNow);

  const realRemove = h.storage.remove.bind(h.storage);
  const realPut = h.storage.put.bind(h.storage);
  const realCommit = h.storage.commit.bind(h.storage);
  let signalDeleteEntered;
  const deleteEntered = new Promise((resolve) => { signalDeleteEntered = resolve; });
  let releaseDelete;
  const deleteGate = new Promise((resolve) => { releaseDelete = resolve; });
  let signalWriterStaged;
  const writerStaged = new Promise((resolve) => { signalWriterStaged = resolve; });
  let writerPromoted = false;
  const barrierStorage = {
    ...h.storage,
    async remove(target) {
      if (target === key) {
        signalDeleteEntered();
        await deleteGate;
      }
      return realRemove(target);
    },
    async put(options) {
      const staged = await realPut(options);
      signalWriterStaged();
      return staged;
    },
    async commit(handle) {
      writerPromoted = true;
      return realCommit(handle);
    },
  };
  const writerService = createIncidentService({
    repo: h.repo,
    storage: barrierStorage,
    now: () => baseNow,
  });

  const reconcilePromise = reconcileEvidenceStorage({
    repository: h.repo,
    storage: barrierStorage,
    now: () => baseNow,
    dryRun: false,
  });
  await deleteEntered; // after the final reference check, immediately before deletion

  const secondPromise = submitTestIncident(writerService, h.actors.opB, {
    png,
    nonce: newNonce('second'),
    payload: { capturedAt: new Date(baseNow - 5 * 60_000).toISOString() },
  });
  await writerStaged;
  assert.equal(writerPromoted, false, 'writer cannot promote while deletion holds the lock');
  releaseDelete();

  const [summary, second] = await Promise.all([reconcilePromise, secondPromise]);
  assert.equal(summary.evidenceRemoved, 1, 'expired old object may be deleted before writer promotion');
  assert.equal(writerPromoted, true);
  assert.equal(await h.storage.exists(key), true, 'concurrent writer still has its referenced object');

  const secondInternal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: second.reportId,
  });
  assert.equal(secondInternal.photos[0].originalKey, key);

  const followUp = await reconcileEvidenceStorage({
    repository: h.repo,
    storage: h.storage,
    now: () => baseNow,
    dryRun: false,
  });
  assert.equal(followUp.missingReferencedObjects, 0);
  assert.equal(await h.storage.exists(key), true);
  assert.equal((await h.storage.list({ area: 'staging' })).length, 0);
});
