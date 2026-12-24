// Commercial role-separated operator onboarding, curator review, HMAC-signed
// authorization evidence, and append-only audit trail.
// Operator submissions NEVER auto-promote; separation of duties is enforced.

import { createHmac, randomUUID } from 'node:crypto';
import {
  computeApprovedRecordDigest,
  hasValidEvidence,
  isCanonicalUtcTimestamp,
  isNonEmptyString,
  isPlainObject,
  resolveSourceId,
} from './ingest.js';

export function signAuthorizationDecision(auth, hmacSecret) {
  if (!isPlainObject(auth) || !isNonEmptyString(hmacSecret)) {
    throw new TypeError('signAuthorizationDecision requires auth object and non-empty hmacSecret');
  }
  const canonical = JSON.stringify({
    facilityId: auth.facilityId,
    sourceId: auth.sourceId,
    sourceRevision: auth.sourceRevision,
    approvedDigest: auth.approvedDigest,
    decision: auth.decision,
    sourceRight: auth.sourceRight,
    operatorAuthorization: auth.operatorAuthorization,
    conditionsVerified: auth.conditionsVerified,
    verifiedAt: auth.verifiedAt,
    reviewedBy: auth.reviewedBy,
  });
  return createHmac('sha256', hmacSecret).update(canonical).digest('hex');
}

export function verifyAuthorizationSignature(auth, hmacSecret) {
  if (!isPlainObject(auth) || !isNonEmptyString(auth.signature) || !isNonEmptyString(hmacSecret)) {
    return false;
  }
  const expected = signAuthorizationDecision(auth, hmacSecret);
  return auth.signature === expected;
}

export function createOnboardingWorkflow({ hmacSecret = null, now = () => Date.now() } = {}) {
  const submissions = new Map();
  const auditLog = [];

  function appendAudit(eventType, actorRole, actorId, targetId, detail = {}) {
    const entry = {
      eventId: randomUUID(),
      timestamp: new Date(now()).toISOString(),
      eventType,
      actorRole,
      actorId,
      targetId,
      detail,
    };
    auditLog.push(entry);
    return entry;
  }

  function submitOperatorFacility(rawSubmission, { actorRole, actorId }) {
    if (actorRole !== 'operator' && actorRole !== 'admin') {
      throw new Error('Only operator or admin roles may submit facility records');
    }
    if (!isNonEmptyString(actorId)) {
      throw new Error('actorId is required for audit attribution');
    }
    if (!isPlainObject(rawSubmission) || !isNonEmptyString(rawSubmission.id) || !isNonEmptyString(rawSubmission.name)) {
      throw new Error('Invalid facility submission: id and name are required');
    }
    if (
      !Number.isFinite(rawSubmission.latitude) ||
      !Number.isFinite(rawSubmission.longitude) ||
      rawSubmission.latitude < -90 ||
      rawSubmission.latitude > 90 ||
      rawSubmission.longitude < -180 ||
      rawSubmission.longitude > 180
    ) {
      throw new Error('Invalid facility coordinates');
    }

    const submissionId = `sub_${randomUUID().slice(0, 12)}`;
    const record = {
      ...rawSubmission,
      isDemo: false,
      verification: {
        state: 'unverified',
        sourceRight: false,
        operatorAuthorization: false,
        conditionsVerified: false,
        evidence: [],
        verifiedAt: null,
      },
    };
    const stored = {
      submissionId,
      submittedBy: actorId,
      submittedAt: new Date(now()).toISOString(),
      status: 'pending_review',
      record,
    };
    submissions.set(submissionId, stored);
    appendAudit('FACILITY_SUBMITTED', actorRole, actorId, record.id, {
      submissionId,
      sourceRevision: record.sourceRevision ?? null,
    });
    return stored;
  }

  function reviewSubmission(
    submissionId,
    {
      actorRole,
      curatorId,
      decision,
      sourceRight = false,
      operatorAuthorization = false,
      conditionsVerified = false,
      evidence = [],
      expiresAt = null,
      reason = '',
    },
  ) {
    if (actorRole !== 'curator') {
      throw new Error('Only curator role may issue authorization decisions');
    }
    if (!isNonEmptyString(curatorId)) {
      throw new Error('curatorId is required');
    }
    const sub = submissions.get(submissionId);
    if (!sub) {
      throw new Error('Submission not found');
    }
    // Enforce separation of duties: submitter cannot self-approve
    if (sub.submittedBy === curatorId) {
      throw new Error('Separation of duties violation: submitter cannot approve own submission');
    }
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new Error('Decision must be approved or rejected');
    }

    const verifiedAt = new Date(now()).toISOString();
    if (decision === 'approved') {
      if (
        sourceRight !== true ||
        operatorAuthorization !== true ||
        conditionsVerified !== true ||
        !hasValidEvidence(evidence) ||
        !isNonEmptyString(sub.record.sourceRevision) ||
        !resolveSourceId(sub.record)
      ) {
        throw new Error('Approval requires all 3 flags, valid evidence, sourceId, and sourceRevision');
      }
      if (expiresAt !== null && !isCanonicalUtcTimestamp(expiresAt)) {
        throw new Error('expiresAt must be a canonical UTC timestamp');
      }
    }

    const flags = { sourceRight, operatorAuthorization, conditionsVerified };
    const authDecision = {
      facilityId: sub.record.id,
      sourceId: resolveSourceId(sub.record) ?? 'unknown',
      sourceRevision: sub.record.sourceRevision ?? '',
      approvedDigest: computeApprovedRecordDigest(sub.record, flags),
      decision,
      sourceRight: sourceRight === true,
      operatorAuthorization: operatorAuthorization === true,
      conditionsVerified: conditionsVerified === true,
      evidence,
      verifiedAt,
      reviewedBy: curatorId,
      ...(expiresAt ? { expiresAt } : {}),
    };

    if (hmacSecret) {
      authDecision.signature = signAuthorizationDecision(authDecision, hmacSecret);
    }

    sub.status = decision;
    appendAudit(
      decision === 'approved' ? 'FACILITY_APPROVED' : 'FACILITY_REJECTED',
      'curator',
      curatorId,
      sub.record.id,
      {
        submissionId,
        approvedDigest: authDecision.approvedDigest,
        signed: Boolean(authDecision.signature),
        reason,
      },
    );

    return authDecision;
  }

  function revokeAuthorization(authDecision, { actorRole, curatorId, reason = 'revoked' }) {
    if (actorRole !== 'curator' && actorRole !== 'admin') {
      throw new Error('Only curator or admin role may revoke authorizations');
    }
    const revokedAt = new Date(now()).toISOString();
    const updated = {
      ...authDecision,
      decision: 'revoked',
      revokedAt,
      revokedBy: curatorId,
    };
    appendAudit('AUTHORIZATION_REVOKED', actorRole, curatorId, authDecision.facilityId, {
      reason,
      revokedAt,
    });
    return updated;
  }

  return {
    submitOperatorFacility,
    reviewSubmission,
    revokeAuthorization,
    getAuditLog: () => [...auditLog],
    getSubmission: (id) => submissions.get(id) ?? null,
  };
}
