# PARKENEXEUS — Online Vector Map Provider Architecture

## 1. Active Provider Stack
- **Rendering Engine:** `maplibre-gl` (official npm package, `BSD-3-Clause`).
- **Online Vector Provider:** **OpenFreeMap** (`https://tiles.openfreemap.org/styles/liberty`, `MIT` tooling + `ODbL-1.0` OpenStreetMap / OpenMapTiles data).
- **Mandatory Visible Attribution:** `OpenFreeMap © OpenMapTiles · Data from OpenStreetMap (ODbL)`.
- **Offline / Error Fallback:** Verified local Nagpur OpenStreetMap snapshot ([backend/data/nagpur.basemap.json](file:///e:/PARKNEXEUS/backend/data/nagpur.basemap.json)) rendered via [app/components/SpatialMap.tsx](file:///e:/PARKNEXEUS/app/components/SpatialMap.tsx) with explicit `LOCAL FALLBACK · ODbL SNAPSHOT` status.

## 2. Licensing, Terms & SLA Limitations
- **Keyless & Commercial Permitted:** OpenFreeMap requires no API key, account, or tracking cookies, and allows commercial web usage.
- **No SLA / No Bulk Downloads:** The public `tiles.openfreemap.org` service is provided as-is without uptime guarantees. PARKENEXEUS requests only interactive viewport tiles (no pre-fetching or bulk caching).
- **Production Self-Hosted Migration Path:** Before high-traffic commercial SLA commitments, deploy self-hosted **Protomaps (`PMTiles`)** on object storage/CDN or a dedicated **OpenFreeMap** tile server and point `OPENFREEMAP_LIBERTY.styleUrl` in `backend/src/map-provider.js` to the self-hosted HTTPS origin.

## 3. Privacy & Security Controls
- **No User Tracking or GPS:** MapLibre's `GeolocateControl` is never mounted, and `Permissions-Policy: geolocation=()` remains enforced in `next.config.ts`.
- **Catalog-Only Search:** Location/area filters search only PARKENEXEUS's local catalog/API; user search text is never sent to external geocoding endpoints.
- **CSP & Web Worker Handling:** MapLibre GL JS spawns client Web Workers (`blob:` URLs by default) and connects to `https://tiles.openfreemap.org`. Production CSP policies must allow:
  - `worker-src 'self' blob:`
  - `connect-src 'self' https://tiles.openfreemap.org`
  - `img-src 'self' data: blob: https://tiles.openfreemap.org`

## 4. Failure & Fallback Modes
`InteractiveMap.tsx` automatically transitions to `LOCAL FALLBACK` (`SpatialMap`) whenever:
1. `navigator.onLine === false`
2. WebGL context creation is unsupported or lost (`webglcontextcreationerror` / `webglcontextlost`)
3. Initial `https://tiles.openfreemap.org/styles/liberty` load errors or times out (`9000 ms`)
4. Map provider configuration fails `validateMapProviderConfig`

## 5. Building Height Provenance (3 states, never "measured")

Online Liberty vector tiles expose OpenMapTiles `render_height`, derived from raw OSM tags
with a provider fallback. `classifyBuildingHeight()` in `backend/src/map-provider.js` maps each
rendered building feature to exactly one state; `InteractiveMap.tsx` shows the state in the
telemetry counters, colors the extrusion, and labels the feature on hover.

| State | Condition | Exact displayed wording | Extrusion |
|---|---|---|---|
| `provider_height` | `render_height > 5 m` | `Provider-rendered height (>5 m; raw OSM tags unverified)` | Yes, plus ground shadow |
| `provider_default_estimate` | `0 < render_height <= 5 m` | `5 m provider default estimate (height unconfirmed)` | Yes, pale, no shadow |
| `no_height_data` | missing, `0`, or invalid | `No height data (flat footprint)` | No volume; flat 2D footprint |

These are provider/OSM-derived values, **not measured heights**. No survey, LiDAR, or
photogrammetric measurement is performed or implied.

## 6. Local ODbL Fallback (no heights, no extrusion)

`backend/data/nagpur.basemap.json` contains roads, parking footprints, place nodes, and
building outlines with **zero building heights**. `summarizeLocalBuildingHeights()` reports
`No building height data (local ODbL fallback)` and `extrusionAvailable: false`; `SpatialMap`
renders flat SVG footprints only. Even if an OSM `height` tag were present later, it stays
unverified and is never extruded.

Place-node landmarks are categorized by `classifyLandmark()` from tags already in the extract:
`suburb`/`quarter`/`city`/`town` → District, `neighbourhood`/`village` → Neighbourhood, and
`amenity` values (when present) → Transit, Hospital, Market, or Government. The current
extract contains only suburb/neighbourhood place nodes, so higher landmark categories are
defined but not rendered until such nodes exist in a vetted extract. Road strokes are ordered
by hierarchy (trunk on top of primary/secondary/tertiary).

Attribution stays visible: `OpenFreeMap © OpenMapTiles · Data from OpenStreetMap (ODbL)` for
online tiles and `© OpenStreetMap contributors` (ODbL 1.0) for the local fallback.

## 7. Known Limits

- India has **no Google photorealistic 3D mesh**; no photorealistic city mesh is claimed here.
- Google imagery is **never** used as live evidence, and nothing is scraped.
- Provider heights are OSM-tag-derived and unverified; the 5 m default is an estimate.
- The local fallback has no height data and cannot display 3D buildings.
- Terrain (Terrarium DEM) is an optional, separate SRTM/GMTED2010 relief layer, not building geometry.
