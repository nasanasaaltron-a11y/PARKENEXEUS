// Parking-problem incident domain: bounded validation, freshness labels, geohash
// deduplication, reviewed-only clustering, and reviewer-approved draft export.
// Pure functions only: no I/O, no network, no automated allegations, no police contact.

import { isCanonicalUtcTimestamp, isNonEmptyString, isPlainObject } from './value-guards.js';

export const INCIDENT_PROBLEM_TYPES = Object.freeze([
  'illegal_parking',
  'blocked_access',
  'double_parking',
  'obstruction',
]);

export const INCIDENT_REVIEW_STATUSES = Object.freeze([
  'pending',
  'approved',
  'rejected',
  'duplicate',
]);

export const DEFAULT_FRESHNESS_WINDOW_MINUTES = 90;
export const MIN_FRESHNESS_WINDOW_MINUTES = 60;
export const MAX_FRESHNESS_WINDOW_MINUTES = 120;

export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_ACCURACY_METERS = 1000;
export const MAX_PHOTOS_PER_REPORT = 4;

export const DEFAULT_CLUSTER_MIN_REPORTS = 3;
export const MIN_CLUSTER_MIN_REPORTS = 2;

const MAX_FACILITY_ID_LENGTH = 100;
const MAX_FUTURE_CAPTURE_SKEW_MS = 5 * 60_000;

function ok(value) {
  return { ok: true, value };
}

function fail(code, message) {
  return { ok: false, code, message };
}

function clampInteger(raw, min, max, fallback) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function resolveFreshnessWindowMinutes(raw) {
  return clampInteger(
    raw,
    MIN_FRESHNESS_WINDOW_MINUTES,
    MAX_FRESHNESS_WINDOW_MINUTES,
    DEFAULT_FRESHNESS_WINDOW_MINUTES,
  );
}

export function resolveClusterMinReports(raw) {
  return clampInteger(raw, MIN_CLUSTER_MIN_REPORTS, 100, DEFAULT_CLUSTER_MIN_REPORTS);
}

/**
 * Exact freshness labels. A stale or unknown capture time is never presented as live.
 * @param {{ capturedAt?: string | null; nowMs?: number; windowMinutes?: number }} params
 */
export function freshnessLabelFor({ capturedAt, nowMs = Date.now(), windowMinutes } = {}) {
  const window = resolveFreshnessWindowMinutes(windowMinutes);
  const capturedMs = typeof capturedAt === 'string' ? Date.parse(capturedAt) : NaN;
  if (!Number.isFinite(capturedMs)) {
    return { state: 'unknown', ageMinutes: null, label: 'Unknown capture time' };
  }
  const ageMinutes = (nowMs - capturedMs) / 60_000;
  // A capture time materially in the future is a clock inconsistency, not live data.
  if (ageMinutes < -5) {
    return { state: 'unknown', ageMinutes: null, label: 'Unknown capture time' };
  }
  if (ageMinutes <= window) {
    return { state: 'fresh', ageMinutes, label: `Fresh (<= ${window} min)` };
  }
  return {
    state: 'stale',
    ageMinutes,
    label: `Stale (captured ${Math.floor(ageMinutes)} min ago)`,
  };
}

export function validateIncidentLocation(location) {
  if (!isPlainObject(location)) return fail('INVALID_LOCATION', 'location object is required');
  const { lat, lon, accuracyMeters } = location;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return fail('INVALID_LOCATION', 'location.lat must be a finite WGS84 latitude');
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    return fail('INVALID_LOCATION', 'location.lon must be a finite WGS84 longitude');
  }
  if (
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters < 0 ||
    accuracyMeters > MAX_ACCURACY_METERS
  ) {
    return fail(
      'INVALID_LOCATION',
      `location.accuracyMeters (device geolocation accuracy) must be 0..${MAX_ACCURACY_METERS}`,
    );
  }
  return ok({ lat, lon, accuracyMeters });
}

/**
 * Validate a reporter submission payload (photo bytes are validated separately by
 * the image module). Never trusts client role/org/reporter identity fields.
 */
export function validateIncidentSubmission(payload, { nowMs = Date.now() } = {}) {
  if (!isPlainObject(payload)) return fail('INVALID_REQUEST', 'Payload must be an object');

  if (!INCIDENT_PROBLEM_TYPES.includes(payload.problemType)) {
    return fail(
      'INVALID_PROBLEM_TYPE',
      `problemType must be one of: ${INCIDENT_PROBLEM_TYPES.join(', ')}`,
    );
  }

  const location = validateIncidentLocation(payload.location);
  if (!location.ok) return location;

  if (!isNonEmptyString(payload.description)) {
    return fail('INVALID_DESCRIPTION', 'description is required');
  }
  const description = payload.description.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return fail('INVALID_DESCRIPTION', `description must be at most ${MAX_DESCRIPTION_LENGTH} chars`);
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(description)) {
    return fail('INVALID_DESCRIPTION', 'description must be plain text without control characters');
  }

  if (!isCanonicalUtcTimestamp(payload.capturedAt)) {
    return fail('INVALID_CAPTURED_AT', 'capturedAt must be a canonical UTC timestamp');
  }
  if (Date.parse(payload.capturedAt) > nowMs + MAX_FUTURE_CAPTURE_SKEW_MS) {
    return fail('INVALID_CAPTURED_AT', 'capturedAt must not be in the future');
  }

  let facilityId = null;
  if (payload.facilityId !== undefined && payload.facilityId !== null && payload.facilityId !== '') {
    if (!isNonEmptyString(payload.facilityId)) {
      return fail('INVALID_FACILITY_ID', 'facilityId must be a non-empty string');
    }
    facilityId = payload.facilityId.trim();
    if (facilityId.length > MAX_FACILITY_ID_LENGTH) {
      return fail('INVALID_FACILITY_ID', 'facilityId is too long');
    }
  }

  const photos = Array.isArray(payload.photos) ? payload.photos : [];
  if (photos.length < 1 || photos.length > MAX_PHOTOS_PER_REPORT) {
    return fail('INVALID_PHOTOS', `photos must contain 1..${MAX_PHOTOS_PER_REPORT} items`);
  }
  if (photos.some((photo) => !isPlainObject(photo) || !isNonEmptyString(photo.dataBase64))) {
    return fail('INVALID_PHOTOS', 'each photo requires base64 data');
  }

  return ok({
    problemType: payload.problemType,
    facilityId,
    location: location.value,
    description,
    capturedAt: payload.capturedAt,
    photos,
  });
}

const GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function encodeGeohash(latitude, longitude, precision = 7) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let hash = '';
  let bits = 0;
  let char = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonMin + lonMax) / 2;
      if (longitude >= mid) {
        char = (char << 1) | 1;
        lonMin = mid;
      } else {
        char <<= 1;
        lonMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (latitude >= mid) {
        char = (char << 1) | 1;
        latMin = mid;
      } else {
        char <<= 1;
        latMax = mid;
      }
    }
    even = !even;
    bits += 1;
    if (bits === 5) {
      hash += GEOHASH_BASE32[char];
      bits = 0;
      char = 0;
    }
  }
  return hash;
}

export function decodeGeohashCenter(hash) {
  if (typeof hash !== 'string' || hash.length === 0) return null;
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let even = true;
  for (const c of hash) {
    const idx = GEOHASH_BASE32.indexOf(c);
    if (idx < 0) return null;
    for (let mask = 16; mask >= 1; mask >>= 1) {
      if (even) {
        const mid = (lonMin + lonMax) / 2;
        if (idx & mask) lonMin = mid;
        else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (idx & mask) latMin = mid;
        else latMax = mid;
      }
      even = !even;
    }
  }
  return { latitude: (latMin + latMax) / 2, longitude: (lonMin + lonMax) / 2 };
}

/**
 * Pick the canonical approved report for a duplicate, if any: same problem type,
 * same geohash-7 cell, and capture times within the freshness window.
 */
export function findDuplicateCanonical({
  problemType,
  geohash7,
  capturedAt,
  approvedReports = [],
  windowMinutes,
}) {
  const window = resolveFreshnessWindowMinutes(windowMinutes);
  const capturedMs = Date.parse(capturedAt);
  if (!Number.isFinite(capturedMs)) return null;

  const matches = approvedReports.filter((report) => {
    if (!report || report.problemType !== problemType) return false;
    if (report.geohash7 !== geohash7) return false;
    const status = report.reviewStatus ?? report.review?.status;
    if (status !== 'approved') return false;
    const ms = Date.parse(report.capturedAt);
    if (!Number.isFinite(ms)) return false;
    return Math.abs(ms - capturedMs) / 60_000 <= window;
  });
  matches.sort(
    (a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt) || a.reportId.localeCompare(b.reportId),
  );
  return matches.length > 0 ? matches[0].canonicalReportId || matches[0].reportId : null;
}

/**
 * Aggregate only approved non-duplicate reports by geohash-7 cell, separating
 * fresh observations from historical and unknown capture times. Never returns
 * reporter identity, photos, or individual records.
 */
export const CLUSTER_ACTIVITY_LABELS = Object.freeze({
  active_fresh: 'Active hotspot - fresh observations',
  historical: 'Historical hotspot - no fresh observations',
  unknown: 'Unknown capture time',
});

export function buildIncidentClusters(
  rows,
  { minReports, nowMs = Date.now(), windowMinutes } = {},
) {
  const threshold = resolveClusterMinReports(minReports);
  const window = resolveFreshnessWindowMinutes(windowMinutes);
  const cells = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.reviewStatus !== 'approved' || row.canonicalReportId) continue;
    if (!INCIDENT_PROBLEM_TYPES.includes(row.problemType)) continue;
    const geohash7 = row.geohash7 || encodeGeohash(row.latitude, row.longitude, 7);
    if (typeof geohash7 !== 'string' || geohash7.length !== 7) continue;

    let cell = cells.get(geohash7);
    if (!cell) {
      cell = {
        cell: geohash7,
        reportCount: 0,
        countsByProblemType: {},
        freshReports: 0,
        historicalReports: 0,
        unknownCaptureTime: 0,
        latestCapturedAt: null,
        lastReviewedAt: null,
      };
      cells.set(geohash7, cell);
    }
    cell.reportCount += 1;
    cell.countsByProblemType[row.problemType] =
      (cell.countsByProblemType[row.problemType] || 0) + 1;

    const capturedMs = Date.parse(row.capturedAt);
    if (Number.isFinite(capturedMs)) {
      if (!cell.latestCapturedAt || capturedMs > Date.parse(cell.latestCapturedAt)) {
        cell.latestCapturedAt = new Date(capturedMs).toISOString();
      }
    }
    const freshness = freshnessLabelFor({
      capturedAt: row.capturedAt,
      nowMs,
      windowMinutes: window,
    });
    if (freshness.state === 'fresh') cell.freshReports += 1;
    else if (freshness.state === 'stale') cell.historicalReports += 1;
    else cell.unknownCaptureTime += 1;

    if (row.reviewedAt && (!cell.lastReviewedAt || row.reviewedAt > cell.lastReviewedAt)) {
      cell.lastReviewedAt = row.reviewedAt;
    }
  }

  return [...cells.values()]
    .filter((cell) => cell.reportCount >= threshold)
    .map((cell) => {
      const latestCapturedMs = Date.parse(cell.latestCapturedAt ?? '');
      const state =
        cell.freshReports > 0
          ? 'active_fresh'
          : cell.historicalReports > 0
            ? 'historical'
            : 'unknown';
      return {
        cell: cell.cell,
        reportCount: cell.reportCount,
        countsByProblemType: cell.countsByProblemType,
        freshReports: cell.freshReports,
        historicalReports: cell.historicalReports,
        unknownCaptureTime: cell.unknownCaptureTime,
        state,
        latestCapturedAt: cell.latestCapturedAt,
        latestCaptureAgeMinutes: Number.isFinite(latestCapturedMs)
          ? Math.max(0, Math.floor((nowMs - latestCapturedMs) / 60_000))
          : null,
        centroid: decodeGeohashCenter(cell.cell),
        lastReviewedAt: cell.lastReviewedAt,
      };
    })
    .sort((a, b) => b.reportCount - a.reportCount || a.cell.localeCompare(b.cell));
}

export function normalizeRedactionBoxes(boxes) {
  // An explicit empty array means "reviewed, nothing to hide"; it still yields a
  // re-encoded derivative so the export gate has a real artifact.
  if (!Array.isArray(boxes) || boxes.length > 20) return null;
  const normalized = [];
  for (const box of boxes) {
    if (!isPlainObject(box)) return null;
    const { x, y, width, height } = box;
    if (![x, y, width, height].every((v) => Number.isFinite(v))) return null;
    if (x < 0 || y < 0 || width <= 0 || height <= 0) return null;
    if (x + width > 1.000001 || y + height > 1.000001) return null;
    normalized.push({ x, y, width, height });
  }
  return normalized;
}

function osmMapUrl(latitude, longitude) {
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=19/${latitude}/${longitude}`;
}

function externalMapUrl(latitude, longitude) {
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
}

/**
 * Render a curator draft export. Refuses unapproved, duplicate, or unredacted
 * reports; includes redacted evidence references only and never contacts anyone.
 */
export function renderIncidentExport({ report, includeExternalMapLink = false } = {}) {
  if (!report || !isPlainObject(report)) {
    return fail('NOT_FOUND', 'Report is required');
  }
  const review = report.review ?? {};
  if (review.status !== 'approved') {
    return fail('EXPORT_REQUIRES_APPROVAL', 'Only an approved report can be exported');
  }
  if (review.canonicalReportId) {
    return fail('EXPORT_DUPLICATE_FORBIDDEN', 'Duplicate reports cannot be exported');
  }
  const photos = Array.isArray(report.photos) ? report.photos : [];
  if (photos.length === 0) {
    return fail('EXPORT_NO_EVIDENCE', 'Approved report has no evidence photos');
  }
  const unredacted = photos.filter((photo) => !isNonEmptyString(photo.redactedKey));
  if (unredacted.length > 0) {
    return fail(
      'EXPORT_REQUIRES_REDACTION',
      'Every included photo needs a reviewer-approved redacted derivative',
    );
  }

  const { latitude, longitude, accuracyMeters } = report.location;
  const osmUrl = osmMapUrl(latitude, longitude);
  const disclaimer =
    'UNREVIEWED DRAFT - generated for curator review only. Not sent to anyone. Not a legal allegation.';
  const evidence = photos.map((photo) => ({
    photoId: photo.photoId,
    redactedSha256: photo.redactedSha256,
    width: photo.width ?? null,
    height: photo.height ?? null,
    redactionCount: Array.isArray(photo.redactions) ? photo.redactions.length : 0,
  }));

  const json = {
    draft: true,
    sent: false,
    reportId: report.reportId,
    problemType: report.problemType,
    description: report.description,
    capturedAt: report.capturedAt,
    submittedAt: report.submittedAt,
    reviewedAt: review.reviewedAt ?? null,
    freshness: report.freshness ?? null,
    location: {
      latitude,
      longitude,
      accuracyMeters,
      osmUrl,
      ...(includeExternalMapLink
        ? {
            externalMapUrl: externalMapUrl(latitude, longitude),
            externalMapLabel: 'external map link - not evidence',
          }
        : {}),
    },
    redactedEvidence: evidence,
    disclaimer,
  };

  const lines = [
    '# Parking incident draft (UNREVIEWED)',
    '',
    `> ${disclaimer}`,
    '',
    `- Report: ${report.reportId}`,
    `- Problem type: ${report.problemType}`,
    `- Captured at (client claim): ${report.capturedAt}`,
    `- Submitted at: ${report.submittedAt}`,
    `- Reviewed at: ${review.reviewedAt ?? 'n/a'}`,
    `- Freshness: ${report.freshness?.label ?? 'Unknown capture time'}`,
    `- Location: ${latitude}, ${longitude} (±${accuracyMeters} m device accuracy)`,
    `- Map: ${osmUrl}`,
    ...(includeExternalMapLink
      ? [`- External map link (not evidence): ${externalMapUrl(latitude, longitude)}`]
      : []),
    '',
    '## Description (reporter-supplied plain text)',
    '',
    report.description,
    '',
    '## Redacted evidence references',
    '',
    ...evidence.map(
      (item) =>
        `- ${item.photoId}: redacted derivative sha256 ${item.redactedSha256} (${item.redactionCount} redaction region(s))`,
    ),
    '',
    'Originals are private and are never included. Redacted derivatives are stored privately.',
    '',
  ];

  return ok({ markdown: lines.join('\n'), json });
}
