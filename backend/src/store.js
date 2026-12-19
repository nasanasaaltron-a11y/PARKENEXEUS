// In-memory data store over the JSON snapshot files in api/data/.
// Records are normalized through an allowlist on the way out: only contract
// fields are ever serialized, so extra keys in a data file (for example
// personal data) cannot leak into API responses.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  return Number.isInteger(value) ? value : null;
}

function asBoolean(value) {
  return value === true;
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

// Public visibility rule, fail closed. The primary contract rule is
// state === "verified" && isDemo === false; DATA_MODEL.md additionally states
// that a verified record must have all three authorization booleans, evidence
// and verifiedAt. Any violation is a data error and is excluded.
function isVerifiedPublic(record) {
  const verification = isRecord(record.verification) ? record.verification : {};
  return (
    record.isDemo === false &&
    verification.state === 'verified' &&
    verification.sourceRight === true &&
    verification.operatorAuthorization === true &&
    verification.conditionsVerified === true &&
    Array.isArray(verification.evidence) &&
    verification.evidence.length > 0 &&
    typeof verification.verifiedAt === 'string' &&
    verification.verifiedAt.length > 0
  );
}

function isDemoRecord(record) {
  return record.isDemo === true;
}

function normalizeEvidence(evidence) {
  if (!Array.isArray(evidence)) return [];
  return evidence
    .filter(isRecord)
    .map((item) => ({ type: asString(item.type, 'unknown'), reference: asString(item.reference) }));
}

function normalizeVerification(verification) {
  const raw = isRecord(verification) ? verification : {};
  return {
    state: VERIFICATION_STATES.has(raw.state) ? raw.state : 'unverified',
    sourceRight: asBoolean(raw.sourceRight),
    operatorAuthorization: asBoolean(raw.operatorAuthorization),
    conditionsVerified: asBoolean(raw.conditionsVerified),
    evidence: normalizeEvidence(raw.evidence),
    verifiedAt: asNullableString(raw.verifiedAt),
  };
}

function normalizeAvailability(availability) {
  const raw = isRecord(availability) ? availability : {};
  let state = AVAILABILITY_STATES.has(raw.state) ? raw.state : 'unknown';
  const spacesFree = asNullableInteger(raw.spacesFree);
  // `known` without a usable number is a data error: downgrade rather than
  // ever exposing a "known" state with a null count.
  if (state === 'known' && spacesFree === null) state = 'unknown';
  return {
    state,
    // Only a `known` observation may expose a free-space count.
    // `stale`/`unknown` never carry a number as if it were current.
    spacesFree: state === 'known' ? spacesFree : null,
    spacesTotal: asNullableInteger(raw.spacesTotal),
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

export function toPublicFacility(record) {
  const isDemo = isDemoRecord(record);
  return {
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
      authorizationVerified: asBoolean(record.operator?.authorizationVerified),
    },
    verification: normalizeVerification(record.verification),
    availability: normalizeAvailability(record.availability),
    conditions: Array.isArray(record.conditions)
      ? record.conditions.filter((condition) => typeof condition === 'string')
      : [],
    source: normalizeSource(record.source),
    isDemo,
    disclaimer: asString(record.disclaimer, DEFAULT_DISCLAIMER),
  };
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

export function createStore({ facilities = [], demoFacilities = [] } = {}) {
  if (!Array.isArray(facilities) || !Array.isArray(demoFacilities)) {
    throw new TypeError('createStore expects facilities and demoFacilities arrays');
  }

  const licensedRecords = facilities.filter(isRecord);
  const demoRecords = demoFacilities.filter(isRecord);

  function queryFacilities({ bbox = null, locality = null, limit = 50, includeDemo = false } = {}) {
    const candidates = [];
    for (const record of licensedRecords) {
      if (isVerifiedPublic(record) && isServable(record)) candidates.push(record);
    }
    if (includeDemo === true) {
      for (const record of demoRecords) {
        if (isDemoRecord(record) && isServable(record)) candidates.push(record);
      }
    }

    const matches = candidates.filter(
      (record) => matchesBbox(record, bbox) && matchesLocality(record, locality),
    );
    const items = matches.slice(0, limit).map(toPublicFacility);
    return {
      items,
      meta: {
        total: matches.length,
        returned: items.length,
        generatedAt: new Date().toISOString(),
        demoIncluded: includeDemo === true,
      },
    };
  }

  function getFacility(id) {
    if (typeof id !== 'string' || id.length === 0) return null;

    const licensed = licensedRecords.find((record) => record.id === id);
    if (licensed !== undefined) {
      // An unverified record answers exactly like an unknown id: 404.
      return isVerifiedPublic(licensed) && isServable(licensed) ? toPublicFacility(licensed) : null;
    }

    const demo = demoRecords.find((record) => record.id === id);
    if (demo !== undefined && isDemoRecord(demo) && isServable(demo)) {
      return toPublicFacility(demo);
    }
    return null;
  }

  function dataMode() {
    return licensedRecords.some((record) => isVerifiedPublic(record) && isServable(record))
      ? 'licensed'
      : 'demo';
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

export function loadStore({ dataDir = DATA_DIR } = {}) {
  return createStore({
    facilities: readRecords(join(dataDir, 'facilities.json')),
    demoFacilities: readRecords(join(dataDir, 'facilities.demo.json')),
  });
}
