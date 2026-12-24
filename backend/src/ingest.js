// Vetted source adapter and validation pipeline for parking facility ingestion.
// Separates untrusted raw source records from curator-held authorization decisions.
// No source adapter may self-authorize or auto-promote a candidate.

import { createHash } from 'node:crypto';

import {
  isCanonicalUtcTimestamp,
  isNonEmptyString,
  isPlainObject,
} from './value-guards.js';

export { isCanonicalUtcTimestamp, isNonEmptyString, isPlainObject };

export const DEFAULT_AVAILABILITY_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_CLOCK_SKEW_MS = 60 * 1000; // 60 seconds

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

function hasValidCoordinates(record) {
  return (
    Number.isFinite(record.latitude) &&
    Number.isFinite(record.longitude) &&
    record.latitude >= -90 &&
    record.latitude <= 90 &&
    record.longitude >= -180 &&
    record.longitude <= 180
  );
}

export function hasValidEvidence(evidence) {
  if (!Array.isArray(evidence) || evidence.length === 0) return false;
  return evidence.every(
    (item) =>
      isPlainObject(item) &&
      isNonEmptyString(item.type) &&
      isNonEmptyString(item.reference),
  );
}

export function resolveSourceId(record) {
  if (!isPlainObject(record?.source)) return null;
  if (isNonEmptyString(record.source.id)) return record.source.id.trim();
  if (isNonEmptyString(record.source.name)) return record.source.name.trim();
  return null;
}

/**
 * Computes a deterministic SHA-256 digest of the curator-approved static fields
 * (identity, coordinates, conditions, capacity, and source/rights), excluding
 * changing occupancy (spacesFree, observedAt, availability.state).
 */
export function computeApprovedRecordDigest(
  record,
  { sourceRight = true, operatorAuthorization = true, conditionsVerified = true } = {},
) {
  if (!isPlainObject(record)) return null;
  const payload = {
    id: isNonEmptyString(record.id) ? record.id : '',
    name: isNonEmptyString(record.name) ? record.name : '',
    displayName: isNonEmptyString(record.displayName) ? record.displayName : '',
    locality: isNonEmptyString(record.locality) ? record.locality : '',
    address: isNonEmptyString(record.address) ? record.address : '',
    latitude: record.latitude,
    longitude: record.longitude,
    facilityType: isNonEmptyString(record.facilityType) ? record.facilityType : 'other',
    operatorName: isNonEmptyString(record.operator?.name) ? record.operator.name : '',
    conditions: Array.isArray(record.conditions)
      ? record.conditions.filter((c) => typeof c === 'string')
      : [],
    spacesTotal:
      Number.isSafeInteger(record.availability?.spacesTotal) &&
      record.availability.spacesTotal >= 0
        ? record.availability.spacesTotal
        : null,
    sourceId: resolveSourceId(record) ?? '',
    sourceName: isNonEmptyString(record.source?.name) ? record.source.name : '',
    sourceLicense: isNonEmptyString(record.source?.license) ? record.source.license : '',
    sourceRevision: isNonEmptyString(record.sourceRevision) ? record.sourceRevision : '',
    sourceRight: sourceRight === true,
    operatorAuthorization: operatorAuthorization === true,
    conditionsVerified: conditionsVerified === true,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function isValidCuratorAuthorization(auth, nowMs = Date.now()) {
  if (!isPlainObject(auth)) return false;
  if (
    !isNonEmptyString(auth.facilityId) ||
    !isNonEmptyString(auth.sourceId) ||
    !isNonEmptyString(auth.sourceRevision) ||
    !isNonEmptyString(auth.approvedDigest) ||
    !SHA256_HEX_RE.test(auth.approvedDigest) ||
    auth.decision !== 'approved' ||
    auth.sourceRight !== true ||
    auth.operatorAuthorization !== true ||
    auth.conditionsVerified !== true ||
    !hasValidEvidence(auth.evidence) ||
    !isCanonicalUtcTimestamp(auth.verifiedAt) ||
    !isNonEmptyString(auth.reviewedBy)
  ) {
    return false;
  }
  // Explicit revocation fails closed
  if (auth.revokedAt !== undefined && auth.revokedAt !== null) {
    return false;
  }
  // Optional expiry must be canonical UTC and strictly in the future
  if (auth.expiresAt !== undefined && auth.expiresAt !== null) {
    if (!isCanonicalUtcTimestamp(auth.expiresAt)) return false;
    if (Date.parse(auth.expiresAt) <= nowMs) return false;
  }
  return true;
}

/**
 * Redacts private evidence references/paths and reviewer identities for public API responses.
 */
export function redactEvidenceForPublic(evidence) {
  if (!Array.isArray(evidence)) return [];
  return evidence.filter(isPlainObject).map((item) => {
    const type = isNonEmptyString(item.type) ? item.type.trim() : 'unknown';
    const rawRef = isNonEmptyString(item.reference) ? item.reference.trim() : '';
    const reference = isNonEmptyString(item.publicCitation)
      ? item.publicCitation.trim()
      : `ev_${createHash('sha256').update(`${type}:${rawRef}`).digest('hex').slice(0, 12)}`;
    return { type, reference };
  });
}

export function applyAvailabilityFreshness(
  availability,
  {
    nowMs = Date.now(),
    maxAgeMs = DEFAULT_AVAILABILITY_TTL_MS,
    maxClockSkewMs = MAX_CLOCK_SKEW_MS,
  } = {},
) {
  const raw = isPlainObject(availability) ? availability : {};
  const spacesTotal =
    Number.isSafeInteger(raw.spacesTotal) && raw.spacesTotal >= 0 ? raw.spacesTotal : null;
  const source = isNonEmptyString(raw.source) ? raw.source.trim() : null;
  const rawObservedAt = isNonEmptyString(raw.observedAt) ? raw.observedAt.trim() : null;
  const validObservedAt = isCanonicalUtcTimestamp(rawObservedAt) ? rawObservedAt : null;

  if (raw.state !== 'known') {
    return {
      state: raw.state === 'stale' ? 'stale' : 'unknown',
      spacesFree: null,
      spacesTotal,
      source,
      observedAt: validObservedAt,
    };
  }

  if (!Number.isSafeInteger(raw.spacesFree) || raw.spacesFree < 0) {
    return { state: 'unknown', spacesFree: null, spacesTotal, source, observedAt: validObservedAt };
  }

  if (spacesTotal !== null && raw.spacesFree > spacesTotal) {
    return { state: 'unknown', spacesFree: null, spacesTotal, source, observedAt: validObservedAt };
  }

  if (!source) {
    return { state: 'unknown', spacesFree: null, spacesTotal, source: null, observedAt: validObservedAt };
  }

  if (!validObservedAt) {
    return { state: 'unknown', spacesFree: null, spacesTotal, source, observedAt: null };
  }

  const observedMs = Date.parse(validObservedAt);
  if (observedMs > nowMs + maxClockSkewMs) {
    return { state: 'unknown', spacesFree: null, spacesTotal, source, observedAt: null };
  }

  if (nowMs - observedMs > maxAgeMs) {
    return { state: 'stale', spacesFree: null, spacesTotal, source, observedAt: validObservedAt };
  }

  return {
    state: 'known',
    spacesFree: raw.spacesFree,
    spacesTotal,
    source,
    observedAt: validObservedAt,
  };
}

export function sanitizeUntrustedSourceRecord(record) {
  if (!isPlainObject(record)) return null;
  const copy = { ...record };
  delete copy.verification;
  return copy;
}

export function classifyIngestedRecord(record, authorizations = [], nowMs = Date.now()) {
  if (!isPlainObject(record)) {
    return { status: 'rejected', reason: 'Record must be an object' };
  }
  if (!isNonEmptyString(record.id) || !isNonEmptyString(record.name)) {
    return { status: 'rejected', reason: 'Missing id or name' };
  }
  if (!hasValidCoordinates(record)) {
    return { status: 'rejected', reason: 'Invalid or out-of-range coordinates' };
  }
  const sourceId = resolveSourceId(record);
  if (!sourceId || !isNonEmptyString(record.source?.license)) {
    return { status: 'rejected', reason: 'Missing source identity or license' };
  }
  if (record.isDemo === true) {
    return { status: 'rejected', reason: 'Demo records are isolated from production ingestion' };
  }
  if (!isNonEmptyString(record.sourceRevision)) {
    return { status: 'candidate', reason: 'Missing sourceRevision for curator binding' };
  }

  const matchingEntries = Array.isArray(authorizations)
    ? authorizations.filter((auth) => isPlainObject(auth) && auth.facilityId === record.id)
    : [];

  // Fail closed on missing, duplicate, or conflicting curator entries
  if (matchingEntries.length !== 1) {
    return {
      status: 'candidate',
      reason:
        matchingEntries.length > 1
          ? 'Conflicting or duplicate curator authorization decisions'
          : 'No matching curator-held authorization decision',
    };
  }

  const auth = matchingEntries[0];
  if (!isValidCuratorAuthorization(auth, nowMs)) {
    return { status: 'candidate', reason: 'Curator authorization is invalid, denied, revoked, or expired' };
  }

  const expectedDigest = computeApprovedRecordDigest(record, auth);
  if (
    auth.sourceId !== sourceId ||
    auth.sourceRevision !== record.sourceRevision ||
    auth.approvedDigest !== expectedDigest
  ) {
    return {
      status: 'candidate',
      reason: 'Curator authorization does not match sourceId, sourceRevision, or static content digest',
    };
  }

  return { status: 'verified', reason: null, authorization: auth };
}

export function ingestSourceBatch(records, { authorizations = [], ...freshnessOptions } = {}) {
  if (!Array.isArray(records)) {
    throw new TypeError('ingestSourceBatch expects an array of records');
  }
  const nowMs = freshnessOptions.nowMs ?? Date.now();
  const verified = [];
  const candidates = [];
  const rejected = [];

  for (const raw of records) {
    const clean = sanitizeUntrustedSourceRecord(raw);
    const classification = classifyIngestedRecord(clean, authorizations, nowMs);
    if (classification.status === 'verified') {
      verified.push({
        ...clean,
        availability: applyAvailabilityFreshness(clean.availability, { ...freshnessOptions, nowMs }),
      });
    } else if (classification.status === 'candidate') {
      candidates.push({
        id: clean.id,
        name: clean.name,
        locality: clean.locality ?? '',
        source: clean.source,
        sourceRevision: clean.sourceRevision ?? null,
        reason: classification.reason,
      });
    } else {
      rejected.push({ id: raw?.id ?? null, reason: classification.reason });
    }
  }

  return { verified, candidates, rejected };
}
