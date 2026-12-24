// In-memory data store over the JSON snapshot files in backend/data/.
// Records are normalized through an allowlist on the way out: only contract
// fields are ever serialized, so extra keys in a data file (for example
// personal data, private references, or reviewer identities) cannot leak.
//
// Curator-held authorization gate:
// - Requires a unique active curator decision per facilityId (duplicates/conflicts fail closed).
// - Enforces explicit revocation/expiry at read time.
// - Enforces deterministic SHA-256 digest binding over approved static fields.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineMeters } from './geo.js';
import {
  applyAvailabilityFreshness,
  computeApprovedRecordDigest,
  isNonEmptyString,
  isValidCuratorAuthorization,
  redactEvidenceForPublic,
  resolveSourceId,
} from './ingest.js';
import { verifyAuthorizationSignature } from './onboarding.js';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

const DEFAULT_DISCLAIMER =
  'Verify current rules and signage on site. This is not a guarantee of parking availability.';

const DEMO_LABEL = '[DEMO DATA]';

const FACILITY_TYPES = new Set(['surface', 'garage', 'street', 'other']);
const VERIFICATION_STATES = new Set(['verified', 'unverified', 'demo']);
const AVAILABILITY_STATES = new Set(['known', 'unknown', 'stale']);

function asString(value, fallback = '') {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function asNullableString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asNullableInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasUsableIdentity(record) {
  return typeof record.id === 'string' && record.id.length > 0;
}

function hasUsableCoordinates(record) {
  return (
    Number.isFinite(record.latitude) &&
    Number.isFinite(record.longitude) &&
    record.latitude >= -90 &&
    record.latitude <= 90 &&
    record.longitude >= -180 &&
    record.longitude <= 180
  );
}

function isServable(record) {
  return isRecord(record) && hasUsableIdentity(record) && hasUsableCoordinates(record);
}

// Fail-closed index: any facilityId with > 1 entry (duplicates or conflicts,
// including an approved entry paired with a revoked/denied/invalid entry) is quarantined.
function buildAuthorizationIndex(authorizations) {
  const grouped = new Map();
  if (!Array.isArray(authorizations)) return grouped;
  for (const auth of authorizations) {
    if (!isRecord(auth) || !isNonEmptyString(auth.facilityId)) {
      grouped.set('__invalid__', null);
      continue;
    }
    const id = auth.facilityId;
    if (grouped.has(id)) {
      // Duplicate or conflicting entry -> quarantine entire facilityId
      grouped.set(id, null);
    } else {
      grouped.set(id, auth);
    }
  }
  return grouped;
}

function findMatchingAuthorization(
  record,
  authIndex,
  nowMs,
  { requireSignedAuthorizations = false, signingSecret = null } = {},
) {
  if (!isRecord(record) || record.isDemo !== false) return null;
  const auth = authIndex.get(record.id);
  if (!auth || !isValidCuratorAuthorization(auth, nowMs)) return null;
  const sourceId = resolveSourceId(record);
  if (!sourceId || !isNonEmptyString(record.sourceRevision)) return null;
  if (auth.sourceId !== sourceId || auth.sourceRevision !== record.sourceRevision) return null;
  const expectedDigest = computeApprovedRecordDigest(record, auth);
  if (auth.approvedDigest !== expectedDigest) return null;
  if (requireSignedAuthorizations) {
    if (!signingSecret || !verifyAuthorizationSignature(auth, signingSecret)) return null;
  }
  return auth;
}

function isVerifiedPublic(record, authIndex, nowMs, sigOpts) {
  return findMatchingAuthorization(record, authIndex, nowMs, sigOpts) !== null;
}

function isDemoRecord(record) {
  return record.isDemo === true;
}

function normalizeVerification(verification, authorization = null, isDemo = false) {
  if (authorization) {
    return {
      state: 'verified',
      sourceRight: authorization.sourceRight === true,
      operatorAuthorization: authorization.operatorAuthorization === true,
      conditionsVerified: authorization.conditionsVerified === true,
      evidence: redactEvidenceForPublic(authorization.evidence),
      verifiedAt: asNullableString(authorization.verifiedAt),
    };
  }
  const raw = isRecord(verification) ? verification : {};
  return {
    state: isDemo ? 'demo' : VERIFICATION_STATES.has(raw.state) && raw.state !== 'verified' ? raw.state : 'unverified',
    sourceRight: false,
    operatorAuthorization: false,
    conditionsVerified: false,
    evidence: isDemo ? redactEvidenceForPublic(raw.evidence) : [],
    verifiedAt: null,
  };
}

function normalizeAvailability(availability, { isDemo = false, nowMs, maxAvailabilityAgeMs } = {}) {
  if (!isDemo) {
    return applyAvailabilityFreshness(availability, { nowMs, maxAgeMs: maxAvailabilityAgeMs });
  }
  const raw = isRecord(availability) ? availability : {};
  let state = AVAILABILITY_STATES.has(raw.state) ? raw.state : 'unknown';
  const spacesFree = asNullableInteger(raw.spacesFree);
  const spacesTotal = asNullableInteger(raw.spacesTotal);
  if (state === 'known' && spacesFree === null) state = 'unknown';
  if (state === 'known' && spacesTotal !== null && spacesFree > spacesTotal) state = 'unknown';
  return {
    state,
    spacesFree: state === 'known' ? spacesFree : null,
    spacesTotal,
    source: asNullableString(raw.source),
    observedAt: asNullableString(raw.observedAt),
  };
}

function normalizeSource(source) {
  const raw = isRecord(source) ? source : {};
  return {
    name: asString(raw.name, 'Unknown source'),
    url: asString(raw.url),
    license: asString(raw.license, 'unknown'),
    attribution: asString(raw.attribution, 'Unknown attribution'),
    retrievedAt: asString(raw.retrievedAt),
  };
}

function baseDisplayName(record) {
  return asString(record.displayName) || asString(record.name, 'Unnamed facility');
}

function demoDisplayName(record) {
  const name = baseDisplayName(record);
  return name.startsWith(DEMO_LABEL) ? name : `${DEMO_LABEL} ${name}`;
}

export function toPublicFacility(record, options = {}) {
  const isDemo = isDemoRecord(record);
  const out = {
    id: asString(record.id),
    name: asString(record.name, 'Unnamed facility'),
    displayName: isDemo ? demoDisplayName(record) : baseDisplayName(record),
    locality: asString(record.locality),
    address: asString(record.address),
    latitude: record.latitude,
    longitude: record.longitude,
    facilityType: FACILITY_TYPES.has(record.facilityType) ? record.facilityType : 'other',
    operator: {
      name: asString(record.operator?.name, 'Unknown operator'),
      authorizationVerified: options.authorization
        ? options.authorization.operatorAuthorization === true
        : false,
    },
    verification: normalizeVerification(record.verification, options.authorization ?? null, isDemo),
    availability: normalizeAvailability(record.availability, {
      isDemo,
      nowMs: options.nowMs,
      maxAvailabilityAgeMs: options.maxAvailabilityAgeMs,
    }),
    ...(record.pricing &&
    record.pricing.verified === true &&
    Number.isFinite(record.pricing.hourlyInr) &&
    record.pricing.hourlyInr >= 0
      ? {
          pricing: {
            verified: true,
            currency: 'INR',
            hourlyInr: Number(record.pricing.hourlyInr.toFixed(2)),
            notes: typeof record.pricing.notes === 'string' ? record.pricing.notes : null,
          },
        }
      : {}),
    conditions: Array.isArray(record.conditions)
      ? record.conditions.filter((condition) => typeof condition === 'string')
      : [],
    source: normalizeSource(record.source),
    isDemo,
    disclaimer: asString(record.disclaimer, DEFAULT_DISCLAIMER),
    ...(options.distanceMeters !== undefined && options.distanceMeters !== null
      ? { distanceMeters: options.distanceMeters }
      : {}),
  };
  return out;
}

function matchesBbox(record, bbox) {
  if (bbox === null) return true;
  return (
    record.longitude >= bbox.minLon &&
    record.longitude <= bbox.maxLon &&
    record.latitude >= bbox.minLat &&
    record.latitude <= bbox.maxLat
  );
}

function matchesLocality(record, locality) {
  if (locality === null) return true;
  return asString(record.locality).toLowerCase().includes(locality.toLowerCase());
}

export function createStore({
  facilities = [],
  demoFacilities = [],
  authorizations = [],
  allowDemo = true,
  requireSignedAuthorizations = false,
  signingSecret = null,
  now = () => Date.now(),
  maxAvailabilityAgeMs,
} = {}) {
  if (
    !Array.isArray(facilities) ||
    !Array.isArray(demoFacilities) ||
    !Array.isArray(authorizations)
  ) {
    throw new TypeError(
      'createStore expects facilities, demoFacilities, and authorizations arrays',
    );
  }

  const licensedRecords = facilities.filter(isRecord);
  const demoRecords = allowDemo ? demoFacilities.filter(isRecord) : [];
  const authIndex = buildAuthorizationIndex(authorizations);
  const sigOpts = { requireSignedAuthorizations, signingSecret };

  function queryFacilities({
    bbox = null,
    locality = null,
    limit = 50,
    includeDemo = false,
    refPoint = null,
  } = {}) {
    const nowMs = now();
    const demoAllowedAndRequested = allowDemo === true && includeDemo === true;
    const candidates = [];
    for (const record of licensedRecords) {
      const auth = findMatchingAuthorization(record, authIndex, nowMs, sigOpts);
      if (auth && isServable(record)) {
        candidates.push({ record, authorization: auth });
      }
    }
    if (demoAllowedAndRequested) {
      for (const record of demoRecords) {
        if (isDemoRecord(record) && isServable(record)) {
          candidates.push({ record, authorization: null });
        }
      }
    }

    const matches = candidates.filter(
      ({ record }) => matchesBbox(record, bbox) && matchesLocality(record, locality),
    );

    let ordered;
    if (refPoint !== null) {
      ordered = matches
        .map(({ record, authorization }) => ({
          record,
          authorization,
          distanceMeters: haversineMeters(
            refPoint.latitude,
            refPoint.longitude,
            record.latitude,
            record.longitude,
          ),
        }))
        .sort((a, b) => {
          const d = (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity);
          return d !== 0 ? d : String(a.record.id).localeCompare(String(b.record.id));
        });
    } else {
      ordered = matches.map(({ record, authorization }) => ({
        record,
        authorization,
        distanceMeters: null,
      }));
    }

    const items = ordered
      .slice(0, limit)
      .map(({ record, authorization, distanceMeters }) =>
        toPublicFacility(record, { authorization, distanceMeters, nowMs, maxAvailabilityAgeMs }),
      );
    return {
      items,
      meta: {
        total: matches.length,
        returned: items.length,
        generatedAt: new Date(nowMs).toISOString(),
        demoIncluded: demoAllowedAndRequested,
      },
    };
  }

  function getFacility(id) {
    if (typeof id !== 'string' || id.length === 0) return null;
    const nowMs = now();

    const licensed = licensedRecords.find((record) => record.id === id);
    if (licensed !== undefined) {
      const auth = findMatchingAuthorization(licensed, authIndex, nowMs, sigOpts);
      return auth && isServable(licensed)
        ? toPublicFacility(licensed, { authorization: auth, nowMs, maxAvailabilityAgeMs })
        : null;
    }

    if (!allowDemo) return null;
    const demo = demoRecords.find((record) => record.id === id);
    if (demo !== undefined && isDemoRecord(demo) && isServable(demo)) {
      return toPublicFacility(demo, { nowMs, maxAvailabilityAgeMs });
    }
    return null;
  }

  function dataMode() {
    const nowMs = now();
    if (
      licensedRecords.some(
        (record) => isVerifiedPublic(record, authIndex, nowMs, sigOpts) && isServable(record),
      )
    ) {
      return 'licensed';
    }
    return allowDemo ? 'demo' : 'unpopulated';
  }

  return { queryFacilities, getFacility, dataMode };
}

function readRecords(file) {
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${file} must contain a JSON array`);
  }
  return parsed;
}

export function loadStore({ dataDir = DATA_DIR, now, maxAvailabilityAgeMs } = {}) {
  return createStore({
    facilities: readRecords(join(dataDir, 'facilities.json')),
    demoFacilities: readRecords(join(dataDir, 'facilities.demo.json')),
    authorizations: readRecords(join(dataDir, 'authorizations.json')),
    now,
    maxAvailabilityAgeMs,
  });
}
