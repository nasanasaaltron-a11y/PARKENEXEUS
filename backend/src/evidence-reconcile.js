// Evidence storage reconciliation.
//
// Retention policy (documented defaults, env names only):
// - staged objects and pending-reference markers: 24 h
//                                        PARKENEXEUS_EVIDENCE_STAGING_TTL_HOURS
// - rejected/duplicate evidence: 30 days PARKENEXEUS_EVIDENCE_REJECTED_RETENTION_DAYS
// - unreferenced committed objects (crash/orphaned uploads): removed only after
//   a grace period                     PARKENEXEUS_EVIDENCE_UNREFERENCED_GRACE_HOURS
// - pending and approved/exported evidence: retained indefinitely
//
// A content-addressed object shared by a retained report is never deleted, and an
// object with an active pending-reference marker (writer commit-before-DB window)
// is never deleted. Referenced-but-missing objects are reported, never fabricated.

export const DEFAULT_EVIDENCE_RETENTION = Object.freeze({
  stagingTtlHours: 24,
  rejectedRetentionDays: 30,
  // Unreferenced committed objects (crash/orphaned uploads) are only removable
  // after this grace period so an in-flight commit-before-DB-write cannot be deleted.
  unreferencedGraceHours: 24,
});

function positiveNumber(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function resolveEvidenceRetentionPolicy(env = process.env) {
  return {
    stagingTtlHours: positiveNumber(
      env?.PARKENEXEUS_EVIDENCE_STAGING_TTL_HOURS,
      DEFAULT_EVIDENCE_RETENTION.stagingTtlHours,
    ),
    rejectedRetentionDays: positiveNumber(
      env?.PARKENEXEUS_EVIDENCE_REJECTED_RETENTION_DAYS,
      DEFAULT_EVIDENCE_RETENTION.rejectedRetentionDays,
    ),
    unreferencedGraceHours: positiveNumber(
      env?.PARKENEXEUS_EVIDENCE_UNREFERENCED_GRACE_HOURS,
      DEFAULT_EVIDENCE_RETENTION.unreferencedGraceHours,
    ),
  };
}

/**
 * CLI mode: dry run by default; production requires an explicit acknowledgement.
 */
export function resolveReconcileMode({ argv = [], env = process.env } = {}) {
  const apply = argv.includes('--apply');
  const allowProduction = argv.includes('--allow-production');
  const isProduction = env?.NODE_ENV === 'production';
  if (isProduction && !allowProduction) {
    return {
      apply,
      allowProduction,
      refused: true,
      reason:
        'Refusing to reconcile evidence in production without the explicit --allow-production flag',
    };
  }
  return { apply, allowProduction, refused: false, reason: null };
}

function reconcileError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Remove stale staged objects and unreferenced evidence for rejected/duplicate
 * reports past retention. Never removes approved, pending, pending-referenced,
 * or shared objects. Coordinates with writers through
 * repository.withEvidenceReconcileLock when available.
 * @param {{
 *   repository: {
 *     listIncidentEvidenceForReconciliation: () => Promise<Array<object>>,
 *     withEvidenceReconcileLock?: (work: (repo: object) => Promise<any>) => Promise<any>,
 *   };
 *   storage: object;
 *   now?: () => number;
 *   retentionDays?: number;
 *   stagingTtlHours?: number;
 *   unreferencedGraceHours?: number;
 *   dryRun?: boolean;
 * }} params
 */
export async function reconcileEvidenceStorage({
  repository,
  storage,
  now = () => Date.now(),
  retentionDays,
  stagingTtlHours,
  unreferencedGraceHours,
  dryRun = true,
} = {}) {
  if (!repository || typeof repository.listIncidentEvidenceForReconciliation !== 'function') {
    throw reconcileError(
      'EVIDENCE_RECONCILE_FAILED',
      'Reconciliation requires a repository exposing listIncidentEvidenceForReconciliation()',
    );
  }
  if (!storage || typeof storage.list !== 'function' || typeof storage.remove !== 'function') {
    throw reconcileError('EVIDENCE_RECONCILE_FAILED', 'Reconciliation requires an evidence storage adapter');
  }

  const nowMs = typeof now === 'function' ? now() : now;
  const stagingHours = positiveNumber(stagingTtlHours, DEFAULT_EVIDENCE_RETENTION.stagingTtlHours);
  const rejectedDays = positiveNumber(
    retentionDays,
    DEFAULT_EVIDENCE_RETENTION.rejectedRetentionDays,
  );
  const graceHours = positiveNumber(
    unreferencedGraceHours,
    DEFAULT_EVIDENCE_RETENTION.unreferencedGraceHours,
  );
  const stagingTtlMs = stagingHours * 3_600_000;
  const rejectedTtlMs = rejectedDays * 86_400_000;
  const unreferencedGraceMs = graceHours * 3_600_000;

  async function computePlan(repo = repository) {
    const source =
      repo && typeof repo.listIncidentEvidenceForReconciliation === 'function'
        ? repo
        : repository;
    const reports = await source.listIncidentEvidenceForReconciliation();
    const retainedKeys = new Set();
    const eligibleKeys = new Set();
    let reportsScanned = 0;
    for (const report of reports) {
      reportsScanned += 1;
      const keys = (report.photos ?? [])
        .flatMap((photo) => [photo.originalKey, photo.redactedKey])
        .filter(Boolean);
      if (keys.length === 0) continue;
      const reviewedMs = Date.parse(report.reviewedAt ?? report.updatedAt ?? '');
      const isRejected = report.reviewStatus === 'rejected' || report.reviewStatus === 'duplicate';
      const expired =
        isRejected && Number.isFinite(reviewedMs) && nowMs - reviewedMs > rejectedTtlMs;
      for (const key of keys) {
        if (expired) eligibleKeys.add(key);
        else retainedKeys.add(key);
      }
    }
    return { reports, retainedKeys, eligibleKeys, reportsScanned };
  }

  // Pending markers protect keys while a writer is between durable commit and DB
  // commit. Markers older than the staging TTL are stale and no longer protect.
  async function activePendingKeys() {
    const entries = await storage.list({ area: 'staging' });
    const keys = new Set();
    for (const entry of entries) {
      if (!entry?.pendingKey) continue;
      if (Number.isFinite(entry.pendingAtMs) && nowMs - entry.pendingAtMs > stagingTtlMs) continue;
      keys.add(entry.pendingKey);
    }
    return keys;
  }

  let stagedScanned = 0;
  let stagedRemoved = 0;
  let reportsScanned = 0;
  let retainedKeys = new Set();
  let eligibleKeys = new Set();
  let skippedShared = [];
  let evidenceRemoved = 0;
  let missingReferencedObjects = 0;
  let skippedDueToRace = 0;
  let skippedDueToPending = 0;
  let unreferencedRemoved = 0;

  const runLocked = async (lockedRepo) => {
    const repo = lockedRepo && typeof lockedRepo.listIncidentEvidenceForReconciliation === 'function'
      ? lockedRepo
      : repository;

    const staged = await storage.list({ area: 'staging' });
    stagedScanned = staged.length;
    const staleStaged = staged.filter((entry) => nowMs - entry.modifiedAtMs > stagingTtlMs);
    for (const entry of staleStaged) {
      if (!dryRun) await storage.remove(entry.id);
      stagedRemoved += 1;
    }

    const plan = await computePlan(repo);
    reportsScanned = plan.reportsScanned;
    retainedKeys = plan.retainedKeys;
    eligibleKeys = plan.eligibleKeys;
    const removable = [...eligibleKeys].filter((key) => !retainedKeys.has(key));
    skippedShared = [...eligibleKeys].filter((key) => retainedKeys.has(key));

    for (const key of removable) {
      // Race guard: re-check live references and pending markers immediately before
      // delete while the writer lock is held.
      const fresh = await computePlan(repo);
      if (fresh.retainedKeys.has(key) || !fresh.eligibleKeys.has(key)) {
        skippedDueToRace += 1;
        continue;
      }
      const pending = await activePendingKeys();
      if (pending.has(key)) {
        skippedDueToPending += 1;
        continue;
      }
      if (!dryRun) await storage.remove(key);
      evidenceRemoved += 1;
    }

    // Unreferenced committed objects (e.g. process crash after commit before DB
    // write) are removable only after the grace period, only when no DB row
    // references them, and never while a pending-reference marker is active.
    const committed = await storage.list({ area: 'committed' });
    for (const obj of committed) {
      if (nowMs - obj.modifiedAtMs <= unreferencedGraceMs) continue;
      const freshRefs = await computePlan(repo);
      if (freshRefs.retainedKeys.has(obj.key) || freshRefs.eligibleKeys.has(obj.key)) continue;
      const pending = await activePendingKeys();
      if (pending.has(obj.key)) {
        skippedDueToPending += 1;
        continue;
      }
      if (!dryRun) await storage.remove(obj.key);
      unreferencedRemoved += 1;
    }

    const finalPlan = await computePlan(repo);
    for (const key of finalPlan.retainedKeys) {
      if (!(await storage.exists(key))) missingReferencedObjects += 1;
    }
    retainedKeys = finalPlan.retainedKeys;
  };

  if (typeof repository.withEvidenceReconcileLock === 'function') {
    await repository.withEvidenceReconcileLock((lockedRepo) => runLocked(lockedRepo || repository));
  } else {
    await runLocked(repository);
  }

  return {
    dryRun,
    now: new Date(nowMs).toISOString(),
    stagingTtlHours: stagingHours,
    rejectedRetentionDays: rejectedDays,
    unreferencedGraceHours: graceHours,
    stagedScanned,
    stagedRemoved,
    reportsScanned,
    retainedObjects: retainedKeys.size,
    eligibleObjects: eligibleKeys.size,
    evidenceRemoved,
    skippedSharedObjects: skippedShared.length,
    skippedDueToRace,
    skippedDueToPending,
    unreferencedRemoved,
    missingReferencedObjects,
  };
}
