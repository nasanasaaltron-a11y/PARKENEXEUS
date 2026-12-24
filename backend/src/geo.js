// Pure WGS84 geospatial helpers: Haversine distance and local equirectangular projection.
// Uses zero external libraries and zero device geolocation.

const EARTH_RADIUS_METERS = 6371000;
const DEG_TO_RAD = Math.PI / 180;

export const NAGPUR_REFERENCE = {
  latitude: 21.1498,
  longitude: 79.0806,
  label: 'Nagpur Zero Mile',
};

export const NAGPUR_BBOX = '79.04,21.11,79.13,21.18';

export function haversineMeters(lat1, lon1, lat2, lon2) {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lon2)
  ) {
    return null;
  }
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Computes a bounding box around points with padding, or falls back to Nagpur bounds.
 * @param {Array<{ latitude: number, longitude: number }>} points
 * @param {{ latitude: number, longitude: number } | null} [refPoint]
 */
export function computeGeoBounds(points, refPoint = null) {
  const valid = points.filter(
    (p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude),
  );
  if (refPoint && Number.isFinite(refPoint.latitude) && Number.isFinite(refPoint.longitude)) {
    valid.push(refPoint);
  }
  if (valid.length === 0) {
    return {
      minLat: 21.11,
      maxLat: 21.18,
      minLon: 79.04,
      maxLon: 79.13,
    };
  }
  let minLat = Math.min(...valid.map((p) => p.latitude));
  let maxLat = Math.max(...valid.map((p) => p.latitude));
  let minLon = Math.min(...valid.map((p) => p.longitude));
  let maxLon = Math.max(...valid.map((p) => p.longitude));

  const latSpan = Math.max(maxLat - minLat, 0.02);
  const lonSpan = Math.max(maxLon - minLon, 0.02);
  const latPad = latSpan * 0.18;
  const lonPad = lonSpan * 0.18;

  minLat = Math.max(-90, minLat - latPad);
  maxLat = Math.min(90, maxLat + latPad);
  minLon = Math.max(-180, minLon - lonPad);
  maxLon = Math.min(180, maxLon + lonPad);

  return { minLat, maxLat, minLon, maxLon };
}

/**
 * Projects a WGS84 (latitude, longitude) coordinate into [10, 90] percentage
 * coordinates using local equirectangular scaling cos(centerLat).
 */
export function projectCoord(lat, lon, bounds) {
  const centerLat = (bounds.minLat + bounds.maxLat) / 2;
  const cosLat = Math.max(0.1, Math.cos(centerLat * DEG_TO_RAD));
  const rawLatSpan = Math.max(bounds.maxLat - bounds.minLat, 0.001);
  const rawLonSpan = Math.max((bounds.maxLon - bounds.minLon) * cosLat, 0.001);
  const span = Math.max(rawLatSpan, rawLonSpan);

  const centerLon = (bounds.minLon + bounds.maxLon) / 2;
  const dx = ((lon - centerLon) * cosLat) / span;
  const dy = (lat - centerLat) / span;

  return {
    xPct: Math.min(92, Math.max(8, 50 + dx * 76)),
    yPct: Math.min(92, Math.max(8, 50 - dy * 76)),
    spanMeters: Math.round(span * 111320),
  };
}
