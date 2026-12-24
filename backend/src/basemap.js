// Vetted GeoJSON basemap adapter.
// Enforces permitted open/public licences, bounded geometry, proper polygon
// ring closure, size caps, and attribution metadata. Fails closed on violations.

const PERMITTED_LICENSES = new Set(['ODbL-1.0', 'CC0-1.0', 'GODL-India', 'CC-BY-4.0']);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const CANONICAL_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const MAX_FEATURES = 2000;
const MAX_VERTICES = 25000;

// The local ODbL extract carries no building heights (all heightMeters are null),
// so the fallback must state that plainly and never extrude invented volumes.
export const LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL =
  'No building height data (local ODbL fallback)';
export const LOCAL_FALLBACK_TAGGED_HEIGHT_LABEL =
  'OSM-tagged building heights only (unverified; flat rendering, no 3D extrusion)';

const LANDMARK_CATEGORIES = Object.freeze({
  transit: Object.freeze({ category: 'transit', label: 'Transit', color: '#7fd0ff' }),
  hospital: Object.freeze({ category: 'hospital', label: 'Hospital', color: '#ff9b9b' }),
  market: Object.freeze({ category: 'market', label: 'Market', color: '#ffc98a' }),
  government: Object.freeze({ category: 'government', label: 'Government', color: '#c4b5ff' }),
  district: Object.freeze({ category: 'district', label: 'District', color: '#9fd0ff' }),
  neighbourhood: Object.freeze({
    category: 'neighbourhood',
    label: 'Neighbourhood',
    color: '#b8c8e6',
  }),
});

const AMENITY_CATEGORY = Object.freeze({
  bus_station: 'transit',
  station: 'transit',
  public_transport: 'transit',
  ferry_terminal: 'transit',
  railway: 'transit',
  tram_stop: 'transit',
  hospital: 'hospital',
  clinic: 'hospital',
  doctors: 'hospital',
  marketplace: 'market',
  market: 'market',
  government: 'government',
  townhall: 'government',
  courthouse: 'government',
  police: 'government',
  post_office: 'government',
});

// Cartographic road hierarchy: rank controls draw order (higher rank drawn on top).
export const ROAD_HIERARCHY = Object.freeze({
  trunk: Object.freeze({ stroke: '#a5793a', width: '0.85', rank: 4 }),
  primary: Object.freeze({ stroke: '#506753', width: '0.65', rank: 3 }),
  secondary: Object.freeze({ stroke: '#738976', width: '0.45', rank: 2 }),
  tertiary: Object.freeze({ stroke: '#9fb1a1', width: '0.28', rank: 1 }),
});

export function resolveRoadStyle(highway) {
  return ROAD_HIERARCHY[String(highway ?? '')] ?? ROAD_HIERARCHY.tertiary;
}

/**
 * Categorize an existing OSM place node for fallback labels. Only tags already
 * present in the vetted extract are used; unknown values return null (no label).
 * @param {{ place?: unknown; amenity?: unknown } | null | undefined} properties
 */
export function classifyLandmark(properties) {
  if (!properties || typeof properties !== 'object') return null;
  const amenity = String(properties.amenity ?? '').trim().toLowerCase();
  const amenityCategory = AMENITY_CATEGORY[amenity];
  if (amenityCategory) return LANDMARK_CATEGORIES[amenityCategory];

  const place = String(properties.place ?? '').trim().toLowerCase();
  if (place === 'suburb' || place === 'quarter' || place === 'city' || place === 'town') {
    return LANDMARK_CATEGORIES.district;
  }
  if (place === 'neighbourhood' || place === 'village') {
    return LANDMARK_CATEGORIES.neighbourhood;
  }
  return null;
}

/**
 * Summarize what the local fallback can honestly say about building heights.
 * Even OSM-tagged heights stay unverified and are never extruded here.
 * @param {Array<{ properties?: { kind?: unknown; heightMeters?: unknown } }>} features
 */
export function summarizeLocalBuildingHeights(features = []) {
  const buildings = (Array.isArray(features) ? features : []).filter(
    (feature) => feature?.properties?.kind === 'building',
  );
  const taggedHeightBuildings = buildings.filter((feature) => {
    const meters = Number(feature?.properties?.heightMeters);
    return Number.isFinite(meters) && meters > 0;
  }).length;
  return {
    totalBuildings: buildings.length,
    taggedHeightBuildings,
    hasMeasuredHeights: false,
    extrusionAvailable: false,
    state: taggedHeightBuildings > 0 ? 'tagged_height_unverified' : 'no_height_data',
    label:
      taggedHeightBuildings > 0
        ? LOCAL_FALLBACK_TAGGED_HEIGHT_LABEL
        : LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL,
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isCanonicalUtcTimestamp(value) {
  if (!isNonEmptyString(value) || !CANONICAL_UTC_RE.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  const roundTrip = new Date(ms).toISOString();
  return value.length === 20 ? roundTrip.slice(0, 19) + 'Z' === value : roundTrip === value;
}

function isValidBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 4) return false;
  const [minLon, minLat, maxLon, maxLat] = bounds;
  return (
    Number.isFinite(minLon) &&
    Number.isFinite(minLat) &&
    Number.isFinite(maxLon) &&
    Number.isFinite(maxLat) &&
    minLon >= -180 &&
    maxLon <= 180 &&
    minLat >= -90 &&
    maxLat <= 90 &&
    minLon < maxLon &&
    minLat < maxLat
  );
}

function isCoordInBounds(coord, bounds) {
  if (
    !Array.isArray(coord) ||
    coord.length < 2 ||
    !Number.isFinite(coord[0]) ||
    !Number.isFinite(coord[1])
  ) {
    return false;
  }
  const [lon, lat] = coord;
  const eps = 1e-6;
  return (
    lon >= bounds[0] - eps &&
    lon <= bounds[2] + eps &&
    lat >= bounds[1] - eps &&
    lat <= bounds[3] + eps
  );
}

function isClosedRing(ring, bounds) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  if (!ring.every((pt) => isCoordInBounds(pt, bounds))) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function countVertices(geometry) {
  if (geometry.type === 'Point') return 1;
  if (geometry.type === 'LineString') return geometry.coordinates.length;
  if (geometry.type === 'Polygon') {
    return geometry.coordinates.reduce((sum, ring) => sum + ring.length, 0);
  }
  return 0;
}

function isValidGeometry(geometry, bounds) {
  if (!isPlainObject(geometry) || !isNonEmptyString(geometry.type)) return false;
  if (geometry.type === 'Point') return isCoordInBounds(geometry.coordinates, bounds);
  if (geometry.type === 'LineString') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 2 &&
      geometry.coordinates.every((pt) => isCoordInBounds(pt, bounds))
    );
  }
  if (geometry.type === 'Polygon') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 1 &&
      geometry.coordinates.every((ring) => isClosedRing(ring, bounds))
    );
  }
  return false;
}

export function validateBasemapCollection(raw) {
  if (!isPlainObject(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
    return { ok: false, reason: 'Invalid GeoJSON FeatureCollection', metadata: null, features: [] };
  }
  if (raw.features.length > MAX_FEATURES) {
    return { ok: false, reason: 'Basemap feature count exceeds limit', metadata: null, features: [] };
  }

  const meta = isPlainObject(raw.metadata) ? raw.metadata : null;
  if (
    !meta ||
    !isNonEmptyString(meta.sourceName) ||
    !isNonEmptyString(meta.license) ||
    !PERMITTED_LICENSES.has(meta.license.trim()) ||
    !isNonEmptyString(meta.attribution) ||
    !isCanonicalUtcTimestamp(meta.retrievedAt) ||
    !isValidBounds(meta.bounds) ||
    !isNonEmptyString(meta.sha256) ||
    !SHA256_HEX_RE.test(meta.sha256.trim())
  ) {
    return {
      ok: false,
      reason: 'Basemap missing permitted license, attribution, bounds, sha256, or canonical UTC retrievedAt',
      metadata: null,
      features: [],
    };
  }

  const features = [];
  let totalVertices = 0;
  for (const f of raw.features) {
    if (!isPlainObject(f) || f.type !== 'Feature' || !isValidGeometry(f.geometry, meta.bounds)) {
      return {
        ok: false,
        reason: 'Basemap contains invalid, unclosed, or out-of-bounds geometry',
        metadata: null,
        features: [],
      };
    }
    totalVertices += countVertices(f.geometry);
    if (totalVertices > MAX_VERTICES) {
      return {
        ok: false,
        reason: 'Basemap vertex count exceeds limit',
        metadata: null,
        features: [],
      };
    }
    features.push(f);
  }

  return {
    ok: true,
    reason: null,
    metadata: {
      sourceName: meta.sourceName.trim(),
      license: meta.license.trim(),
      attribution: meta.attribution.trim(),
      retrievedAt: meta.retrievedAt.trim(),
      bounds: meta.bounds,
      sha256: meta.sha256.trim(),
      derivativeTerms: isNonEmptyString(meta.derivativeTerms) ? meta.derivativeTerms.trim() : null,
    },
    features,
  };
}
