// Durable single-instance transactional repository (JSON atomic rename) for dev/test.
// Implements the same domain transaction contract as postgres-repository.js.
// Single-process only: disabled in production unless explicitly opted into
// PARKENEXEUS_SINGLE_INSTANCE_DEV=true.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  applyAvailabilityFreshness,
  computeApprovedRecordDigest,
  isCanonicalUtcTimestamp,
  isNonEmptyString,
  isValidCuratorAuthorization,
  resolveSourceId,
} from './ingest.js';
import { findDuplicateCanonical } from './incidents.js';
import { verifyAuthorizationSignature } from './onboarding.js';

export const REPOSITORY_SCHEMA_VERSION = 1;

function domainError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

export function createEmptyRepositoryState() {
  return {
    schemaVersion: REPOSITORY_SCHEMA_VERSION,
    txVersion: 0,
    organizations: [],
    users: [],
    submissions: [],
    evidence: [],
    authorizations: [],
    occupancyObservations: [],
    incidentReports: [],
    usedNonces: {},
    auditLog: [],
  };
}

function hashAuditEntry(entry, prevHash) {
  return createHash('sha256')
    .update(JSON.stringify({ ...entry, prevHash }))
    .digest('hex');
}

export function hashToken(rawToken) {
  return createHash('sha256').update(String(rawToken)).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createRepository({ dbFile = null, initialState = null, now = () => Date.now() } = {}) {
  let state;
  if (dbFile && existsSync(dbFile)) {
    const parsed = JSON.parse(readFileSync(dbFile, 'utf8'));
    if (!parsed || parsed.schemaVersion !== REPOSITORY_SCHEMA_VERSION) {
      throw new Error(`Unsupported repository schema in ${dbFile}`);
    }
    state = parsed;
  } else {
    state = initialState ? clone(initialState) : createEmptyRepositoryState();
  }
  // Additive collections: older dev DB files remain readable without a schema bump.
  if (!Array.isArray(state.incidentReports)) state.incidentReports = [];

  let txLock = Promise.resolve();

  function persistAtomic(nextState) {
    if (!dbFile) return;
    const dir = dirname(dbFile);
    mkdirSync(dir, { recursive: true });
    const tmp = `${dbFile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(nextState, null, 2), 'utf8');
    renameSync(tmp, dbFile);
  }

  async function withEvidenceReconcileLock(work) {
    // Coordinate with incident writers: both use txLock so reconciliation cannot
    // observe/delete between a writer read/check and commit in this process.
    const run = txLock.then(() => work({ listIncidentEvidenceForReconciliation }));
    txLock = run.catch(() => {});
    return run;
  }

  function runTransaction(mutator) {
    const run = txLock.then(async () => {
      const draft = clone(state);
      const txHelpers = {
        appendAudit({ eventType, actorId, actorRole, orgId, targetType, targetId, detail = {} }) {
          const seq = draft.auditLog.length + 1;
          const prevHash =
            draft.auditLog.length > 0
              ? draft.auditLog[draft.auditLog.length - 1].entryHash
              : '0'.repeat(64);
          const base = {
            seq,
            eventId: randomUUID(),
            timestamp: new Date().toISOString(),
            eventType,
            actorId,
            actorRole,
            orgId: orgId ?? null,
            targetType,
            targetId,
            detail,
          };
          const entryHash = hashAuditEntry(base, prevHash);
          const full = { ...base, prevHash, entryHash };
          draft.auditLog.push(full);
          return full;
        },
        consumeNonce(nonce, actorId, nowMs = now(), ttlMs = 3600_000) {
          if (typeof nonce !== 'string' || nonce.trim().length < 8 || nonce.length > 128) {
            throw domainError(
              400,
              'INVALID_NONCE',
              'Valid Idempotency-Key / nonce (8-128 chars) is required',
            );
          }
          for (const [k, exp] of Object.entries(draft.usedNonces)) {
            if (exp <= nowMs) delete draft.usedNonces[k];
          }
          const scopedKey = `${actorId}:${nonce.trim()}`;
          if (draft.usedNonces[scopedKey]) {
            throw domainError(409, 'REPLAY_DETECTED', 'Duplicate or replayed request nonce');
          }
          draft.usedNonces[scopedKey] = nowMs + ttlMs;
        },
      };

      const result = await mutator(draft, txHelpers);
      draft.txVersion += 1;
      persistAtomic(draft);
      state = draft;
      return result;
    });

    txLock = run.catch(() => {});
    return run;
  }

  function readSnapshot() {
    return clone(state);
  }

  const mode = dbFile ? 'single_instance_file_dev' : 'single_instance_memory_dev';

  async function ping() {
    return { ok: true, mode };
  }

  async function authenticateTokenHash(presentedHash) {
    const user = state.users.find((u) => u.tokenSha256 === presentedHash);
    if (!user) return null;
    const org = state.organizations.find((o) => o.orgId === user.orgId) ?? null;
    return { user: clone(user), org: org ? clone(org) : null };
  }

  async function listOrgWorkflowData(orgId) {
    return {
      submissions: clone(state.submissions.filter((s) => s.orgId === orgId)),
      evidence: clone(state.evidence.filter((e) => e.orgId === orgId)),
      authorizations: clone(state.authorizations.filter((a) => a.orgId === orgId)),
      occupancy: clone(state.occupancyObservations.filter((o) => o.orgId === orgId)),
    };
  }

  async function createOrReviseSubmissionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    payload,
    facilityId,
    sourceRevision,
    record,
    targetStatus,
    rawEvidence,
  }) {
    return runTransaction((draft, tx) => {
      tx.consumeNonce(nonce, actor.userId, nowMs);

      const existing = draft.submissions.find((s) => s.facilityId === facilityId);
      if (existing && existing.orgId !== actor.orgId) {
        throw domainError(403, 'CROSS_TENANT_FORBIDDEN', 'Facility belongs to another organization');
      }

      if (existing) {
        if (
          payload.expectedRevision !== undefined &&
          payload.expectedRevision !== existing.revisionNumber
        ) {
          throw domainError(409, 'CONFLICT', 'Submission was modified concurrently; refresh and retry');
        }
        if (existing.sourceRevision === sourceRevision && payload.allowSameRevision !== true) {
          throw domainError(409, 'DUPLICATE_REVISION', 'New sourceRevision is required for a revision');
        }
      }

      const submissionId = existing ? existing.submissionId : `sub_${randomUUID().slice(0, 12)}`;
      const revisionNumber = existing ? existing.revisionNumber + 1 : 1;
      const sourceId = `org_${actor.orgId}`;

      const evidenceIds = [];
      for (const item of rawEvidence) {
        if (!item || typeof item !== 'object' || !isNonEmptyString(item.type) || !isNonEmptyString(item.reference)) {
          continue;
        }
        const evidenceId = `evd_${randomUUID().slice(0, 12)}`;
        evidenceIds.push(evidenceId);
        draft.evidence.push({
          evidenceId,
          submissionId,
          orgId: actor.orgId,
          facilityId,
          revisionNumber,
          type: item.type.trim(),
          reference: item.reference.trim(),
          publicCitation: isNonEmptyString(item.publicCitation) ? item.publicCitation.trim() : null,
          createdAt: nowIso,
          createdBy: actor.userId,
        });
      }

      const nextSubmission = {
        submissionId,
        orgId: actor.orgId,
        facilityId,
        submittedBy: actor.userId,
        sourceId,
        sourceRevision,
        revisionNumber,
        status: targetStatus,
        evidenceIds,
        record,
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso,
      };

      if (existing) {
        const idx = draft.submissions.findIndex((s) => s.submissionId === existing.submissionId);
        draft.submissions[idx] = nextSubmission;
      } else {
        draft.submissions.push(nextSubmission);
      }

      tx.appendAudit({
        eventType: existing ? 'FACILITY_REVISED' : 'FACILITY_SUBMITTED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'submission',
        targetId: submissionId,
        detail: { facilityId, sourceRevision, revisionNumber, status: targetStatus },
      });

      return nextSubmission;
    });
  }

  async function listCuratorQueueData() {
    return {
      submissions: clone(state.submissions),
      evidence: clone(state.evidence),
      authorizations: clone(state.authorizations).map((a) => ({
        ...a,
        signature: a.signature ? `${a.signature.slice(0, 12)}…` : null,
      })),
      auditLog: clone(state.auditLog.slice(-50)),
    };
  }

  async function decideSubmissionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    submissionId,
    payload,
    decision,
    signingSecret,
    signAuthFn,
  }) {
    return runTransaction((draft, tx) => {
      tx.consumeNonce(nonce, actor.userId, nowMs);

      const subIdx = draft.submissions.findIndex((s) => s.submissionId === submissionId);
      if (subIdx === -1) throw domainError(404, 'NOT_FOUND', 'Submission not found');
      const sub = draft.submissions[subIdx];

      if (sub.submittedBy === actor.userId || sub.orgId === actor.orgId) {
        throw domainError(
          403,
          'SEPARATION_OF_DUTIES',
          'Curator cannot review a submission from their own account or organization',
        );
      }

      if (
        payload.expectedRevision !== undefined &&
        payload.expectedRevision !== sub.revisionNumber
      ) {
        throw domainError(409, 'CONFLICT', 'Submission revision changed; refresh and retry');
      }

      const subEvidence = draft.evidence.filter((e) => sub.evidenceIds.includes(e.evidenceId));

      if (decision === 'approved') {
        if (
          payload.sourceRight !== true ||
          payload.operatorAuthorization !== true ||
          payload.conditionsVerified !== true ||
          subEvidence.length === 0
        ) {
          throw domainError(
            400,
            'APPROVAL_INCOMPLETE',
            'Approval requires sourceRight, operatorAuthorization, conditionsVerified, and attached evidence',
          );
        }
        if (payload.expiresAt && !isCanonicalUtcTimestamp(payload.expiresAt)) {
          throw domainError(400, 'INVALID_EXPIRY', 'expiresAt must be a canonical UTC timestamp');
        }
      }

      draft.authorizations = draft.authorizations.filter((a) => a.facilityId !== sub.facilityId);

      const flags = {
        sourceRight: payload.sourceRight === true,
        operatorAuthorization: payload.operatorAuthorization === true,
        conditionsVerified: payload.conditionsVerified === true,
      };

      const authRecord = {
        authId: `auth_${randomUUID().slice(0, 12)}`,
        facilityId: sub.facilityId,
        orgId: sub.orgId,
        sourceId: resolveSourceId(sub.record),
        sourceRevision: sub.sourceRevision,
        revisionNumber: sub.revisionNumber,
        approvedDigest: computeApprovedRecordDigest(sub.record, flags),
        decision,
        sourceRight: flags.sourceRight,
        operatorAuthorization: flags.operatorAuthorization,
        conditionsVerified: flags.conditionsVerified,
        evidence: subEvidence.map((e) => ({
          type: e.type,
          reference: e.reference,
          publicCitation: e.publicCitation,
        })),
        verifiedAt: nowIso,
        reviewedBy: actor.userId,
        ...(payload.expiresAt ? { expiresAt: payload.expiresAt } : {}),
        ...(decision === 'revoked' ? { revokedAt: nowIso, revokedBy: actor.userId } : {}),
      };
      authRecord.signature = signAuthFn(authRecord, signingSecret);

      draft.authorizations.push(authRecord);
      sub.status = decision;
      sub.updatedAt = nowIso;

      tx.appendAudit({
        eventType:
          decision === 'approved'
            ? 'FACILITY_APPROVED'
            : decision === 'revoked'
              ? 'FACILITY_REVOKED'
              : 'FACILITY_REJECTED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'authorization',
        targetId: authRecord.authId,
        detail: {
          facilityId: sub.facilityId,
          submissionId,
          revisionNumber: sub.revisionNumber,
          approvedDigest: authRecord.approvedDigest,
          reason: isNonEmptyString(payload.reason) ? payload.reason.trim() : null,
        },
      });

      return authRecord;
    });
  }

  async function recordOccupancyTx({
    actor,
    nonce,
    obsId = `obs_${randomUUID().slice(0, 12)}`,
    facilityId,
    spacesFree,
    spacesTotal,
    feedSource,
    observedAt,
    signingSecret,
    nowMs = now(),
  }) {
    if (!isNonEmptyString(signingSecret)) {
      throw domainError(
        503,
        'SIGNING_NOT_CONFIGURED',
        'CURATOR_SIGNING_SECRET is required on server; fail-closed',
      );
    }

    return runTransaction((draft, tx) => {
      tx.consumeNonce(nonce, actor.userId, nowMs);

      const sub = draft.submissions.find((s) => s.facilityId === facilityId);
      if (!sub) throw domainError(404, 'NOT_FOUND', 'Facility submission not found');
      if (sub.orgId !== actor.orgId) {
        throw domainError(403, 'CROSS_TENANT_FORBIDDEN', 'Cannot update occupancy for another organization');
      }

      const matchingAuths = draft.authorizations.filter((a) => a.facilityId === facilityId);
      if (matchingAuths.length === 0) {
        throw domainError(409, 'FACILITY_NOT_APPROVED', 'Occupancy updates require an active curator approval');
      }
      if (matchingAuths.length > 1) {
        throw domainError(409, 'APPROVAL_CONFLICT', 'Conflicting authorizations detected; quarantined');
      }
      const activeAuth = matchingAuths[0];

      if (activeAuth.orgId !== actor.orgId) {
        throw domainError(403, 'CROSS_TENANT_FORBIDDEN', 'Authorization organization mismatch');
      }
      if (!isValidCuratorAuthorization(activeAuth, nowMs)) {
        throw domainError(409, 'APPROVAL_INACTIVE', 'Approval is rejected, revoked, expired, or invalid');
      }
      if (!verifyAuthorizationSignature(activeAuth, signingSecret)) {
        throw domainError(409, 'INVALID_APPROVAL_SIGNATURE', 'Curator signature failed verification');
      }
      if (
        sub.status !== 'approved' ||
        activeAuth.sourceRevision !== sub.sourceRevision ||
        activeAuth.revisionNumber !== sub.revisionNumber ||
        activeAuth.approvedDigest !== computeApprovedRecordDigest(sub.record, activeAuth)
      ) {
        throw domainError(
          409,
          'APPROVAL_REVISION_MISMATCH',
          'Submission changed since approval; re-approval required before occupancy updates',
        );
      }

      const approvedCapacity = sub.record.availability?.spacesTotal ?? null;
      if (spacesTotal !== undefined && spacesTotal !== null && spacesTotal !== approvedCapacity) {
        throw domainError(
          400,
          'CAPACITY_MISMATCH',
          'Occupancy update cannot alter curator-approved capacity',
        );
      }

      const fresh = applyAvailabilityFreshness(
        {
          state: 'known',
          spacesFree,
          spacesTotal: approvedCapacity,
          source: feedSource,
          observedAt,
        },
        { nowMs },
      );
      if (fresh.state !== 'known') {
        throw domainError(
          400,
          'INVALID_OCCUPANCY',
          'Occupancy observation failed freshness, range, or free <= total validation',
        );
      }

      const latestForFacility = draft.occupancyObservations
        .filter((o) => o.facilityId === facilityId)
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];

      if (
        latestForFacility &&
        Date.parse(fresh.observedAt) <= Date.parse(latestForFacility.observedAt)
      ) {
        throw domainError(
          409,
          'OUT_OF_ORDER_OBSERVATION',
          'Observation timestamp must be strictly newer than the latest recorded observation',
        );
      }

      const obs = {
        obsId,
        facilityId,
        orgId: actor.orgId,
        authId: activeAuth.authId,
        sourceRevision: activeAuth.sourceRevision,
        revisionNumber: activeAuth.revisionNumber,
        approvedDigest: activeAuth.approvedDigest,
        spacesFree: fresh.spacesFree,
        spacesTotal: approvedCapacity,
        source: fresh.source,
        observedAt: fresh.observedAt,
        recordedAt: new Date(nowMs).toISOString(),
        recordedBy: actor.userId,
        authorized: true,
      };
      draft.occupancyObservations.push(obs);

      tx.appendAudit({
        eventType: 'AGGREGATE_OCCUPANCY_RECORDED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'facility',
        targetId: facilityId,
        detail: {
          obsId: obs.obsId,
          authId: obs.authId,
          sourceRevision: obs.sourceRevision,
          spacesFree: obs.spacesFree,
          observedAt: obs.observedAt,
        },
      });

      return obs;
    });
  }

  async function loadVerifiedPublicState() {
    const byFacility = new Map();
    for (const a of state.authorizations) {
      if (!a || !a.facilityId) continue;
      byFacility.set(a.facilityId, byFacility.has(a.facilityId) ? null : a);
    }

    const rows = [];
    for (const auth of byFacility.values()) {
      if (!auth) continue;
      const sub = state.submissions.find(
        (s) =>
          s.facilityId === auth.facilityId &&
          s.orgId === auth.orgId &&
          s.sourceRevision === auth.sourceRevision &&
          s.revisionNumber === auth.revisionNumber &&
          s.status === 'approved',
      );
      if (!sub) continue;

      const approvedCapacity = sub.record.availability?.spacesTotal ?? null;
      const latestObs =
        state.occupancyObservations
          .filter(
            (o) =>
              o.facilityId === sub.facilityId &&
              o.orgId === sub.orgId &&
              o.authId === auth.authId &&
              o.sourceRevision === auth.sourceRevision &&
              o.revisionNumber === auth.revisionNumber &&
              o.approvedDigest === auth.approvedDigest &&
              o.authorized === true &&
              o.spacesTotal === approvedCapacity,
          )
          .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0] ?? null;

      rows.push({
        record: clone(sub.record),
        auth: clone(auth),
        latestObs: latestObs ? clone(latestObs) : null,
      });
    }
    return rows;
  }

  function canReadIncident(actor, report) {
    if (!actor || !report) return false;
    if (actor.role === 'curator') return true;
    return report.reporterOrgId === actor.orgId;
  }

  async function createIncidentReportTx({ actor, nonce, nowMs, report, promoteEvidence }) {
    return runTransaction(async (draft, tx) => {
      await promoteEvidence?.();
      tx.consumeNonce(nonce, actor.userId, nowMs);
      if (!report || report.reporterId !== actor.userId || report.reporterOrgId !== actor.orgId) {
        throw domainError(
          403,
          'CROSS_TENANT_FORBIDDEN',
          'Cannot report an incident for another user or organization',
        );
      }
      if (draft.incidentReports.some((existing) => existing.reportId === report.reportId)) {
        throw domainError(409, 'CONFLICT', 'Incident report already exists');
      }
      draft.incidentReports.push(clone(report));
      tx.appendAudit({
        eventType: 'INCIDENT_REPORTED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'incident_report',
        targetId: report.reportId,
        detail: { problemType: report.problemType, photoCount: report.photos.length },
      });
      return clone(report);
    });
  }

  async function getIncidentReportData({ actor, reportId }) {
    const report = state.incidentReports.find((item) => item.reportId === reportId);
    if (!report || !canReadIncident(actor, report)) return null;
    return clone(report);
  }

  async function listIncidentReportData({ actor, status = null }) {
    return state.incidentReports
      .filter(
        (report) =>
          canReadIncident(actor, report) &&
          (status === null || status === undefined || report.review.status === status),
      )
      .map((report) => clone(report))
      .sort(
        (a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.reportId.localeCompare(b.reportId),
      );
  }

  async function reviewIncidentTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    reportId,
    decision,
    reason,
    redactions = [],
    freshnessWindowMinutes,
    promoteEvidence,
  }) {
    return runTransaction(async (draft, tx) => {
      await promoteEvidence?.();
      tx.consumeNonce(nonce, actor.userId, nowMs);
      if (actor.role !== 'curator') {
        throw domainError(403, 'FORBIDDEN', 'Curator role is required');
      }
      if (decision !== 'approved' && decision !== 'rejected') {
        throw domainError(400, 'INVALID_DECISION', 'decision must be approved or rejected');
      }
      const report = draft.incidentReports.find((item) => item.reportId === reportId);
      if (!report) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
      if (report.reporterId === actor.userId) {
        throw domainError(
          403,
          'SEPARATION_OF_DUTIES',
          'Reviewer must be a different person from the reporter',
        );
      }
      if (report.review.status !== 'pending') {
        throw domainError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
      }

      if (decision === 'approved') {
        for (const entry of redactions) {
          const photo = report.photos.find((item) => item.photoId === entry.photoId);
          if (!photo) {
            throw domainError(400, 'INVALID_REDACTION', 'Unknown photo for redaction');
          }
          if (
            !isNonEmptyString(entry.redactedKey) ||
            !/^[a-f0-9]{64}$/.test(String(entry.redactedSha256 ?? ''))
          ) {
            throw domainError(400, 'INVALID_REDACTION', 'Redacted derivative metadata is required');
          }
          photo.redactedKey = entry.redactedKey;
          photo.redactedSha256 = entry.redactedSha256;
          photo.redactedAt = entry.redactedAt;
          photo.redactedBy = entry.redactedBy;
          photo.redactions = Array.isArray(entry.boxes)
            ? entry.boxes.map((box) => ({ ...box }))
            : [];
        }
        if (report.photos.some((photo) => !isNonEmptyString(photo.redactedKey))) {
          throw domainError(
            400,
            'REDACTION_REQUIRED',
            'Every photo needs a redacted derivative before approval',
          );
        }
      }

      let status = decision;
      let canonicalReportId = null;
      if (decision === 'approved') {
        canonicalReportId = findDuplicateCanonical({
          problemType: report.problemType,
          geohash7: report.geohash7,
          capturedAt: report.capturedAt,
          approvedReports: draft.incidentReports.filter(
            (item) => item.review.status === 'approved',
          ),
          windowMinutes: freshnessWindowMinutes,
        });
        if (canonicalReportId) status = 'duplicate';
      }

      report.review = {
        status,
        reviewerId: actor.userId,
        reviewedAt: nowIso,
        reason: reason ?? null,
        canonicalReportId,
      };
      report.updatedAt = nowIso;
      report.history.push({
        at: nowIso,
        event:
          status === 'duplicate'
            ? 'DUPLICATE_LINKED'
            : status === 'approved'
              ? 'REVIEW_APPROVED'
              : 'REVIEW_REJECTED',
        actorId: actor.userId,
        actorRole: actor.role,
        detail: {
          decision,
          status,
          canonicalReportId,
          reason: reason ?? null,
        },
      });

      tx.appendAudit({
        eventType: 'INCIDENT_REVIEWED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'incident_report',
        targetId: reportId,
        detail: { decision, status, canonicalReportId },
      });

      return clone(report);
    });
  }

  async function listApprovedIncidentsForClustering() {
    return state.incidentReports
      .filter((report) => report.review.status === 'approved' && !report.review.canonicalReportId)
      .map((report) => ({
        geohash7: report.geohash7,
        problemType: report.problemType,
        reviewStatus: report.review.status,
        canonicalReportId: report.review.canonicalReportId,
        capturedAt: report.capturedAt,
        reviewedAt: report.review.reviewedAt,
      }));
  }

  async function listIncidentEvidenceForReconciliation() {
    return state.incidentReports.map((report) => ({
      reportId: report.reportId,
      reviewStatus: report.review.status,
      reviewedAt: report.review.reviewedAt ?? null,
      updatedAt: report.updatedAt,
      photos: report.photos.map((photo) => ({
        originalKey: photo.originalKey,
        redactedKey: photo.redactedKey ?? null,
      })),
    }));
  }

  async function recordIncidentExportTx({ actor, nonce, reportId, exportId, nowMs }) {
    return runTransaction((draft, tx) => {
      tx.consumeNonce(nonce, actor.userId, nowMs);
      if (actor.role !== 'curator') {
        throw domainError(403, 'FORBIDDEN', 'Curator role is required');
      }
      const report = draft.incidentReports.find((item) => item.reportId === reportId);
      if (!report) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
      if (report.review.status !== 'approved' || report.review.canonicalReportId) {
        throw domainError(
          409,
          'EXPORT_REQUIRES_APPROVAL',
          'Only an approved non-duplicate report can be exported',
        );
      }
      if (report.photos.some((photo) => !isNonEmptyString(photo.redactedKey))) {
        throw domainError(
          409,
          'EXPORT_REQUIRES_REDACTION',
          'Every photo needs a redacted derivative before export',
        );
      }
      tx.appendAudit({
        eventType: 'INCIDENT_EXPORT_DRAFT_CREATED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'incident_report',
        targetId: reportId,
        detail: { exportId },
      });
      return { exportId, reportId };
    });
  }

  async function persistIncidentRedactionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    reportId,
    photoId,
    redactedKey,
    redactedSha256,
    redactedAt,
    redactedBy,
    boxes,
    promoteEvidence,
  }) {
    return runTransaction(async (draft, tx) => {
      await promoteEvidence?.();
      tx.consumeNonce(nonce, actor.userId, nowMs);
      if (actor.role !== 'curator') {
        throw domainError(403, 'FORBIDDEN', 'Curator role is required');
      }
      const report = draft.incidentReports.find((item) => item.reportId === reportId);
      if (!report) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
      if (report.reporterId === actor.userId) {
        throw domainError(
          403,
          'SEPARATION_OF_DUTIES',
          'Reviewer must be a different person from the reporter',
        );
      }
      if (report.review.status !== 'pending') {
        throw domainError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
      }
      const photo = report.photos.find((item) => item.photoId === photoId);
      if (!photo) throw domainError(404, 'NOT_FOUND', 'Photo not found');
      if (
        !isNonEmptyString(redactedKey) ||
        !/^[a-f0-9]{64}$/.test(String(redactedSha256 ?? ''))
      ) {
        throw domainError(400, 'INVALID_REDACTION', 'Redacted derivative metadata is required');
      }

      photo.redactedKey = redactedKey;
      photo.redactedSha256 = redactedSha256;
      photo.redactedAt = redactedAt;
      photo.redactedBy = redactedBy;
      photo.redactions = (boxes ?? []).map((box) => ({ ...box }));

      report.history.push({
        at: nowIso,
        event: 'REDACTION_RECORDED',
        actorId: actor.userId,
        actorRole: actor.role,
        detail: { photoId, regionCount: boxes?.length ?? 0 },
      });
      report.updatedAt = nowIso;

      tx.appendAudit({
        eventType: 'INCIDENT_PHOTO_REDACTED',
        actorId: actor.userId,
        actorRole: actor.role,
        orgId: actor.orgId,
        targetType: 'incident_photo',
        targetId: photoId,
        detail: { reportId, regionCount: boxes?.length ?? 0 },
      });

      return clone(report);
    });
  }

  return {
    mode,
    runTransaction,
    readSnapshot,
    getTxVersion: () => state.txVersion,
    getDbFile: () => dbFile,
    ping,
    authenticateTokenHash,
    listOrgWorkflowData,
    createOrReviseSubmissionTx,
    listCuratorQueueData,
    decideSubmissionTx,
    recordOccupancyTx,
    loadVerifiedPublicState,
    createIncidentReportTx,
    getIncidentReportData,
    listIncidentReportData,
    reviewIncidentTx,
    listApprovedIncidentsForClustering,
    recordIncidentExportTx,
    persistIncidentRedactionTx,
    listIncidentEvidenceForReconciliation,
    withEvidenceReconcileLock,
  };
}
