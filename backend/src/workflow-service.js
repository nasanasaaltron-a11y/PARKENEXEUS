// End-to-end async commercial onboarding & public verification service.
// Works uniformly over PostgreSQL transactional repository and single-instance dev repo:
// - Tenant isolation & role separation (operator vs curator)
// - Cryptographic HMAC-SHA256 signing & strict fail-closed public verification
// - Write-time & read-time occupancy binding to active approval, revision, digest, capacity
// - Zero whole-DB snapshots in production PostgreSQL mode

import {
  computeApprovedRecordDigest,
  hasValidEvidence,
  isCanonicalUtcTimestamp,
  isNonEmptyString,
  isPlainObject,
  isValidCuratorAuthorization,
} from './ingest.js';
import { signAuthorizationDecision, verifyAuthorizationSignature } from './onboarding.js';
import { createStore } from './store.js';

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function validateCoordinates(record) {
  return (
    Number.isFinite(record.latitude) &&
    Number.isFinite(record.longitude) &&
    record.latitude >= -90 &&
    record.latitude <= 90 &&
    record.longitude >= -180 &&
    record.longitude <= 180
  );
}

function sanitizePricing(rawPricing) {
  if (!isPlainObject(rawPricing) || rawPricing.verified !== true) return null;
  if (!Number.isFinite(rawPricing.hourlyInr) || rawPricing.hourlyInr < 0) return null;
  return {
    verified: true,
    currency: 'INR',
    hourlyInr: Number(rawPricing.hourlyInr.toFixed(2)),
    notes: isNonEmptyString(rawPricing.notes) ? rawPricing.notes.trim() : null,
  };
}

export function createWorkflowService({ repo, getSigningSecret, now = () => Date.now() }) {
  async function checkHealth() {
    if (!repo) return { configured: false, reachable: false, mode: 'unconfigured_fail_closed' };
    return repo.ping();
  }

  async function listOrgSubmissions(actor) {
    return repo.listOrgWorkflowData(actor.orgId);
  }

  async function createOrReviseSubmission(actor, payload, nonce) {
    if (!isPlainObject(payload)) throw httpError(400, 'INVALID_REQUEST', 'Payload must be an object');
    if (isNonEmptyString(payload.orgId) && payload.orgId !== actor.orgId) {
      throw httpError(403, 'CROSS_TENANT_FORBIDDEN', 'Cannot submit for another organization');
    }

    const facilityId = isNonEmptyString(payload.facilityId) ? payload.facilityId.trim() : '';
    const name = isNonEmptyString(payload.name) ? payload.name.trim() : '';
    const locality = isNonEmptyString(payload.locality) ? payload.locality.trim() : '';
    const address = isNonEmptyString(payload.address) ? payload.address.trim() : '';
    const sourceRevision = isNonEmptyString(payload.sourceRevision)
      ? payload.sourceRevision.trim()
      : '';
    const facilityType = ['surface', 'garage', 'street', 'other'].includes(payload.facilityType)
      ? payload.facilityType
      : 'other';

    if (!facilityId || !name || !locality || !address || !sourceRevision) {
      throw httpError(
        400,
        'INVALID_SUBMISSION',
        'facilityId, name, locality, address, and sourceRevision are required',
      );
    }
    if (!validateCoordinates(payload)) {
      throw httpError(400, 'INVALID_COORDINATES', 'Valid WGS84 latitude and longitude are required');
    }

    const rawEvidence = Array.isArray(payload.evidence) ? payload.evidence : [];
    const targetStatus = payload.status === 'draft' ? 'draft' : 'pending_review';
    if (targetStatus === 'pending_review' && !hasValidEvidence(rawEvidence)) {
      throw httpError(
        400,
        'EVIDENCE_REQUIRED',
        'Submitting for review requires at least one evidence item with type and reference',
      );
    }

    const spacesTotal =
      Number.isSafeInteger(payload.spacesTotal) && payload.spacesTotal >= 0
        ? payload.spacesTotal
        : null;
    const conditions = Array.isArray(payload.conditions)
      ? payload.conditions.filter((c) => isNonEmptyString(c)).map((c) => c.trim())
      : [];
    const pricing = sanitizePricing(payload.pricing);

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const sourceId = `org_${actor.orgId}`;
    const record = {
      id: facilityId,
      name,
      displayName: isNonEmptyString(payload.displayName) ? payload.displayName.trim() : name,
      locality,
      address,
      latitude: payload.latitude,
      longitude: payload.longitude,
      facilityType,
      operator: { name: actor.orgName, authorizationVerified: false },
      conditions,
      ...(pricing ? { pricing } : {}),
      availability: {
        state: 'unknown',
        spacesFree: null,
        spacesTotal,
        source: null,
        observedAt: null,
      },
      sourceRevision,
      source: {
        id: sourceId,
        name: `${actor.orgName} Operator Portal`,
        url: isNonEmptyString(payload.sourceUrl) ? payload.sourceUrl.trim() : '',
        license: isNonEmptyString(payload.license) ? payload.license.trim() : 'Operator-Authorized',
        attribution: actor.orgName,
        retrievedAt: nowIso,
      },
      isDemo: false,
    };

    return repo.createOrReviseSubmissionTx({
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
    });
  }

  async function recordAggregateOccupancy(actor, payload, nonce) {
    const signingSecret = getSigningSecret();
    if (!signingSecret) {
      throw httpError(
        503,
        'SIGNING_NOT_CONFIGURED',
        'CURATOR_SIGNING_SECRET is required on server; fail-closed',
      );
    }
    if (!isPlainObject(payload)) throw httpError(400, 'INVALID_REQUEST', 'Payload must be an object');
    const facilityId = isNonEmptyString(payload.facilityId) ? payload.facilityId.trim() : '';
    const source = isNonEmptyString(payload.source) ? payload.source.trim() : '';
    const observedAt = isNonEmptyString(payload.observedAt) ? payload.observedAt.trim() : '';

    if (!facilityId || !source || !isCanonicalUtcTimestamp(observedAt)) {
      throw httpError(
        400,
        'INVALID_OCCUPANCY',
        'facilityId, source, and canonical UTC observedAt are required',
      );
    }

    return repo.recordOccupancyTx({
      actor,
      nonce,
      facilityId,
      spacesFree: payload.spacesFree,
      spacesTotal: payload.spacesTotal,
      feedSource: source,
      observedAt,
      signingSecret,
      nowMs: now(),
    });
  }

  async function listCuratorQueue() {
    return repo.listCuratorQueueData();
  }

  async function decideSubmission(actor, submissionId, payload, nonce) {
    const signingSecret = getSigningSecret();
    if (!signingSecret) {
      throw httpError(
        503,
        'SIGNING_NOT_CONFIGURED',
        'CURATOR_SIGNING_SECRET is required on server; fail-closed',
      );
    }
    if (!isPlainObject(payload) || !isNonEmptyString(submissionId)) {
      throw httpError(400, 'INVALID_REQUEST', 'submissionId and decision payload are required');
    }
    const decision = payload.decision;
    if (!['approved', 'rejected', 'revoked'].includes(decision)) {
      throw httpError(400, 'INVALID_DECISION', 'decision must be approved, rejected, or revoked');
    }

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();

    return repo.decideSubmissionTx({
      actor,
      nonce,
      nowMs,
      nowIso,
      submissionId,
      payload,
      decision,
      signingSecret,
      signAuthFn: signAuthorizationDecision,
    });
  }

  /**
   * Builds a strictly verified public Store asynchronously from database rows.
   * Propagates DATABASE_UNAVAILABLE when repo is configured but unreachable.
   */
  async function buildPublicStore({ demoFacilities = [], allowDemo = false } = {}) {
    const signingSecret = getSigningSecret();
    const nowMs = now();
    const verifiedWorkflowFacilities = [];
    const verifiedWorkflowAuths = [];

    if (repo) {
      const dbRows = await repo.loadVerifiedPublicState();
      if (signingSecret) {
        for (const { record, auth, latestObs } of dbRows) {
          if (!auth || !isValidCuratorAuthorization(auth, nowMs)) continue;
          if (!verifyAuthorizationSignature(auth, signingSecret)) continue;
          if (auth.approvedDigest !== computeApprovedRecordDigest(record, auth)) continue;

          const approvedCapacity = record.availability?.spacesTotal ?? null;
          const recordWithOccupancy = {
            ...record,
            availability: latestObs
              ? {
                  state: 'known',
                  spacesFree: latestObs.spacesFree,
                  spacesTotal: approvedCapacity,
                  source: latestObs.source,
                  observedAt: latestObs.observedAt,
                }
              : record.availability,
          };

          verifiedWorkflowFacilities.push(recordWithOccupancy);
          verifiedWorkflowAuths.push(auth);
        }
      }
    }

    return createStore({
      facilities: verifiedWorkflowFacilities,
      authorizations: verifiedWorkflowAuths,
      demoFacilities: allowDemo ? demoFacilities : [],
      allowDemo,
      requireSignedAuthorizations: true,
      signingSecret,
      now,
    });
  }

  return {
    checkHealth,
    listOrgSubmissions,
    createOrReviseSubmission,
    recordAggregateOccupancy,
    listCuratorQueue,
    decideSubmission,
    buildPublicStore,
  };
}
