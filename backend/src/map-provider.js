// Online vector map provider adapter, opt-in open DEM config, and fail-safe fallback selector.
// Uses keyless OpenFreeMap Liberty style (commercial use permitted, no SLA, no API key)
// with automatic fallback to our verified local Nagpur ODbL snapshot on offline,
// timeout, style/tile error, or WebGL unavailability.

export const NAGPUR_3D_NEIGHBOURHOODS = [
  {
    id: 'sitabuldi',
    label: 'Sitabuldi · Zero Mile (Dense Core)',
    center: [79.0816, 21.1456], // [lon, lat]
    zoom2d: 15.2,
    zoom3d: 16.2,
    pitch3d: 60,
    bearing3d: -28,
  },
  {
    id: 'central_ave',
    label: 'Central Ave · Ganeshpeth (19–68m Tagged)',
    center: [79.0992, 21.1394],
    zoom2d: 15.4,
    zoom3d: 16.1,
    pitch3d: 62,
    bearing3d: 32,
  },
  {
    id: 'ramdaspeth',
    label: 'Ramdaspeth (8–30m Tagged)',
    center: [79.0704, 21.1376],
    zoom2d: 15.4,
    zoom3d: 16.3,
    pitch3d: 60,
    bearing3d: -40,
  },
];

export const OPENFREEMAP_LIBERTY = {
  id: 'openfreemap_liberty',
  name: 'OpenFreeMap (Liberty)',
  styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  allowedOrigins: ['https://tiles.openfreemap.org'],
  requiresKey: false,
  requiresClickwrapAcceptance: false,
  license: 'ODbL-1.0 (OpenStreetMap) / MIT (OpenFreeMap)',
  attribution: 'OpenFreeMap © OpenMapTiles · Data from OpenStreetMap (ODbL)',
  slaStatus: 'Public service without SLA; no bulk tile downloads',
  privacyGuarantee:
    'Only public vector tile coordinates for the active viewport are requested. Zero user IDs, cookies, or device GPS are transmitted.',
  defaultCenter: [79.0816, 21.1456], // Central Nagpur Sitabuldi / Zero Mile [lon, lat]
  defaultZoom: 15.2,
  default3dZoom: 16.2,
  default3dPitch: 60,
  default3dBearing: -28,
};

export const TERRARIUM_DEM = {
  id: 'aws_mapzen_terrarium_dem',
  name: 'AWS Open Data / Mapzen Terrarium DEM (SRTM 30m / GMTED2010)',
  tileUrl: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  allowedOrigins: ['https://s3.amazonaws.com'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 15,
  requiresKey: false,
  requiresClickwrapAcceptance: false,
  license: 'Public Open Data (USGS SRTM 30m & GMTED2010 / NOAA ETOPO1)',
  attribution: 'Terrain: Mapzen/AWS Open Data Terrarium (USGS SRTM 30m / GMTED2010)',
};

export const LOCAL_ODBL_FALLBACK = {
  id: 'local_odbl_nagpur_snapshot',
  name: 'Local Verified Nagpur ODbL Extract',
  license: 'ODbL-1.0',
  attribution: '© OpenStreetMap contributors — Available under ODbL 1.0 (Local snapshot)',
  slaStatus: 'Offline / fallback local snapshot (not live)',
};

// Building height provenance. Provider values are never measured heights:
// OpenMapTiles derives render_height from OSM tags and falls back to a 5 m default.
const PROVIDER_DEFAULT_HEIGHT_MAX_METERS = 5;

export const BUILDING_HEIGHT_PROVENANCE = Object.freeze({
  provider_height: Object.freeze({
    state: 'provider_height',
    label: 'Provider-rendered height (>5 m; raw OSM tags unverified)',
    shortLabel: 'Provider height',
    color: '#c9824a',
  }),
  provider_default_estimate: Object.freeze({
    state: 'provider_default_estimate',
    label: '5 m provider default estimate (height unconfirmed)',
    shortLabel: '5 m estimate',
    color: '#b7c3b5',
  }),
  no_height_data: Object.freeze({
    state: 'no_height_data',
    label: 'No height data (flat footprint)',
    shortLabel: 'No height data',
    color: '#8a958a',
  }),
});

/**
 * Classify one rendered building's height provenance without claiming a measured height.
 * @param {unknown} renderHeight OpenMapTiles `render_height` property.
 */
export function classifyBuildingHeight(renderHeight) {
  const value = typeof renderHeight === 'number' ? renderHeight : Number(renderHeight);
  if (!Number.isFinite(value) || value <= 0) return BUILDING_HEIGHT_PROVENANCE.no_height_data;
  if (value > PROVIDER_DEFAULT_HEIGHT_MAX_METERS) {
    return BUILDING_HEIGHT_PROVENANCE.provider_height;
  }
  return BUILDING_HEIGHT_PROVENANCE.provider_default_estimate;
}

/**
 * Count rendered building features per provenance state and track the largest
 * provider-rendered value (still unverified OSM-derived data, never a measurement).
 * @param {unknown[]} renderHeights
 */
export function summarizeBuildingHeights(renderHeights = []) {
  const summary = {
    total: 0,
    providerHeight: 0,
    providerDefaultEstimate: 0,
    noHeightData: 0,
    maxProviderHeightMeters: null,
  };
  for (const raw of Array.isArray(renderHeights) ? renderHeights : []) {
    const classification = classifyBuildingHeight(raw);
    summary.total += 1;
    if (classification.state === 'provider_height') {
      summary.providerHeight += 1;
      const value = Number(raw);
      if (summary.maxProviderHeightMeters === null || value > summary.maxProviderHeightMeters) {
        summary.maxProviderHeightMeters = value;
      }
    } else if (classification.state === 'provider_default_estimate') {
      summary.providerDefaultEstimate += 1;
    } else {
      summary.noHeightData += 1;
    }
  }
  return summary;
}

const FORBIDDEN_KEY_PARAMS = ['key', 'api_key', 'apikey', 'token', 'access_token', 'secret'];

export function validateMapProviderConfig(config = OPENFREEMAP_LIBERTY) {
  if (!config || typeof config !== 'object') {
    return { ok: false, reason: 'Provider config must be an object' };
  }
  if (config.requiresKey !== false) {
    return { ok: false, reason: 'Keyless provider policy forbids paid/shared API keys' };
  }
  if (config.requiresClickwrapAcceptance === true) {
    return { ok: false, reason: 'Provider requires explicit owner terms acceptance; use fallback' };
  }
  let parsed;
  try {
    parsed = new URL(config.styleUrl);
  } catch {
    return { ok: false, reason: 'Invalid styleUrl' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Provider styleUrl must use HTTPS' };
  }
  if (!Array.isArray(config.allowedOrigins) || !config.allowedOrigins.includes(parsed.origin)) {
    return { ok: false, reason: 'Provider origin not in allowlist' };
  }
  for (const param of FORBIDDEN_KEY_PARAMS) {
    if (parsed.searchParams.has(param)) {
      return { ok: false, reason: `Forbidden credential query param: ${param}` };
    }
  }
  return { ok: true, reason: null, origin: parsed.origin };
}

export function validateDemProviderConfig(config = TERRARIUM_DEM) {
  if (!config || typeof config !== 'object') {
    return { ok: false, reason: 'DEM config must be an object' };
  }
  if (config.requiresKey !== false || config.requiresClickwrapAcceptance === true) {
    return { ok: false, reason: 'DEM provider policy forbids keys or clickwrap agreements' };
  }
  let parsed;
  try {
    parsed = new URL(config.tileUrl.replace('{z}', '14').replace('{x}', '11791').replace('{y}', '7207'));
  } catch {
    return { ok: false, reason: 'Invalid DEM tileUrl' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'DEM tileUrl must use HTTPS' };
  }
  if (!Array.isArray(config.allowedOrigins) || !config.allowedOrigins.includes(parsed.origin)) {
    return { ok: false, reason: 'DEM origin not in allowlist' };
  }
  for (const param of FORBIDDEN_KEY_PARAMS) {
    if (parsed.searchParams.has(param)) {
      return { ok: false, reason: `Forbidden credential query param: ${param}` };
    }
  }
  return { ok: true, reason: null, origin: parsed.origin };
}

/**
 * @param {{
 *   onlineCapable?: boolean;
 *   webglSupported?: boolean;
 *   styleLoaded?: boolean;
 *   loadError?: string | null;
 *   timedOut?: boolean;
 *   providerConfig?: typeof OPENFREEMAP_LIBERTY;
 * }} [params]
 */
export function resolveMapProviderState({
  onlineCapable = true,
  webglSupported = true,
  styleLoaded = false,
  loadError = null,
  timedOut = false,
  providerConfig = OPENFREEMAP_LIBERTY,
} = {}) {
  const valid = validateMapProviderConfig(providerConfig);
  if (!valid.ok) {
    return {
      mode: 'local_fallback',
      provider: LOCAL_ODBL_FALLBACK,
      statusLabel: 'LOCAL FALLBACK · ODbL SNAPSHOT',
      reason: valid.reason,
      isLiveOnline: false,
    };
  }
  if (!onlineCapable) {
    return {
      mode: 'local_fallback',
      provider: LOCAL_ODBL_FALLBACK,
      statusLabel: 'OFFLINE FALLBACK · ODbL SNAPSHOT',
      reason: 'Browser reported offline state',
      isLiveOnline: false,
    };
  }
  if (!webglSupported) {
    return {
      mode: 'local_fallback',
      provider: LOCAL_ODBL_FALLBACK,
      statusLabel: 'FALLBACK · WEBGL UNAVAILABLE',
      reason: 'WebGL rendering context is unavailable',
      isLiveOnline: false,
    };
  }
  if (timedOut || loadError) {
    return {
      mode: 'local_fallback',
      provider: LOCAL_ODBL_FALLBACK,
      statusLabel: 'FALLBACK · ONLINE STYLE UNAVAILABLE',
      reason: timedOut ? 'Style load timed out' : String(loadError),
      isLiveOnline: false,
    };
  }
  return {
    mode: 'online_vector',
    provider: providerConfig,
    statusLabel: styleLoaded
      ? 'ONLINE 3D VECTOR MAP · OPENFREEMAP LIBERTY'
      : 'CONNECTING · OPENFREEMAP LIBERTY',
    reason: null,
    isLiveOnline: styleLoaded,
  };
}
