// Separate LOCAL research/candidate catalog store.
// Candidates are unverified geographic discoveries (e.g. OSM amenity=parking).
// They are NEVER merged into public verified facilities and NEVER infer
// public access, capacity, live availability, or operator authorization.

import { haversineMeters } from './geo.js';
import { isNonEmptyString, isPlainObject } from './ingest.js';

const FACILITY_TYPES = new Set(['surface', 'garage', 'street', 'other']);
const CANDIDATE_DISCLAIMER =
  'Mapped in OpenStreetMap — operator not verified, access & availability unknown. Do not assume public parking permission; verify signage on site.';

function sanitizeOsmTags(tags) {
  if (!isPlainObject(tags)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(tags)) {
    if (typeof k === 'string' && typeof v === 'string' && k.length <= 64 && v.length <= 200) {
      clean[k] = v;
    }
  }
  return clean;
}

function normalizeCandidate(raw) {
  if (!isPlainObject(raw) || !isNonEmptyString(raw.id)) return null;
  if (
    !Number.isFinite(raw.latitude) ||
    !Number.isFinite(raw.longitude) ||
    raw.latitude < -90 ||
    raw.latitude > 90 ||
    raw.longitude < -180 ||
    raw.longitude > 180
  ) {
    return null;
  }
  const source = isPlainObject(raw.source) ? raw.source : {};
  return {
    id: raw.id.trim(),
    osmType: isNonEmptyString(raw.osmType) ? raw.osmType.trim() : 'unknown',
    osmId: Number.isSafeInteger(raw.osmId) ? raw.osmId : null,
    name: isNonEmptyString(raw.name) ? raw.name.trim() : `Unnamed OSM parking (${raw.id})`,
    locality: isNonEmptyString(raw.locality) ? raw.locality.trim() : 'Nagpur (OSM bbox)',
    address: isNonEmptyString(raw.address) ? raw.address.trim() : 'Address not tagged in OSM',
    latitude: raw.latitude,
    longitude: raw.longitude,
    facilityType: FACILITY_TYPES.has(raw.facilityType) ? raw.facilityType : 'other',
    osmTags: sanitizeOsmTags(raw.osmTags),
    status: 'candidate_unverified',
    operatorVerified: false,
    availability: {
      state: 'unknown',
      spacesFree: null,
      spacesTotal: null,
      source: null,
      observedAt: null,
    },
    source: {
      name: isNonEmptyString(source.name) ? source.name.trim() : 'OpenStreetMap',
      url: isNonEmptyString(source.url) ? source.url.trim() : '',
      license: isNonEmptyString(source.license) ? source.license.trim() : 'ODbL-1.0',
      attribution: isNonEmptyString(source.attribution)
        ? source.attribution.trim()
        : '© OpenStreetMap contributors — Available under ODbL 1.0',
      retrievedAt: isNonEmptyString(source.retrievedAt) ? source.retrievedAt.trim() : '',
    },
    disclaimer: CANDIDATE_DISCLAIMER,
  };
}

export function createCandidateStore(catalog = {}) {
  const rawCandidates = Array.isArray(catalog?.candidates) ? catalog.candidates : [];
  const seen = new Set();
  const records = [];

  for (const raw of rawCandidates) {
    const normalized = normalizeCandidate(raw);
    if (!normalized) continue;
    const dedupKey =
      normalized.osmId !== null ? `${normalized.osmType}:${normalized.osmId}` : normalized.id;
    if (seen.has(dedupKey) || seen.has(normalized.id)) continue;
    seen.add(dedupKey);
    seen.add(normalized.id);
    records.push(normalized);
  }

  const metadata = isPlainObject(catalog?.metadata) ? catalog.metadata : {};

  function queryCandidates({ bbox = null, locality = null, limit = 50, refPoint = null } = {}) {
    const matches = records.filter((rec) => {
      if (bbox !== null) {
        if (
          rec.longitude < bbox.minLon ||
          rec.longitude > bbox.maxLon ||
          rec.latitude < bbox.minLat ||
          rec.latitude > bbox.maxLat
        ) {
          return false;
        }
      }
      if (locality !== null) {
        const hay = `${rec.name} ${rec.locality} ${rec.address}`.toLowerCase();
        if (!hay.includes(locality.toLowerCase())) return false;
      }
      return true;
    });

    const ordered =
      refPoint !== null
        ? matches
            .map((rec) => ({
              ...rec,
              distanceMeters: haversineMeters(
                refPoint.latitude,
                refPoint.longitude,
                rec.latitude,
                rec.longitude,
              ),
            }))
            .sort((a, b) => {
              const d = (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity);
              return d !== 0 ? d : a.id.localeCompare(b.id);
            })
        : matches;

    const items = ordered.slice(0, limit);
    return {
      items,
      meta: {
        total: matches.length,
        returned: items.length,
        generatedAt: new Date().toISOString(),
        catalogType: 'local_research_candidates',
        sourceName: metadata.sourceName ?? 'OpenStreetMap Overpass API',
        license: metadata.license ?? 'ODbL-1.0',
        attribution:
          metadata.attribution ?? '© OpenStreetMap contributors — Available under ODbL 1.0',
        rawSha256: metadata.rawSha256 ?? null,
        retrievedAt: metadata.retrievedAt ?? null,
      },
    };
  }

  return { queryCandidates, count: () => records.length };
}
