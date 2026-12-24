"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  BUILDING_HEIGHT_PROVENANCE,
  NAGPUR_3D_NEIGHBOURHOODS,
  OPENFREEMAP_LIBERTY,
  TERRARIUM_DEM,
  classifyBuildingHeight,
  resolveMapProviderState,
  summarizeBuildingHeights,
  validateDemProviderConfig,
} from "../../backend/src/map-provider.js";
import { LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL } from "../../backend/src/basemap.js";
import { formatDistance } from "../../backend/src/geo.js";
import { SpatialMap, type ReferencePoint, type SpatialFacility } from "./SpatialMap";

type Telemetry = {
  zoom: number;
  pitch: number;
  bearing: number;
  extrudedFeatures: number;
  providerHeightFeatures: number;
  estimateHeightFeatures: number;
  noHeightFeatures: number;
  maxHeightMeters: number | null;
};

const DEM_SOURCE_ID = "nagpur-terrarium-dem";
const DEM_HILLSHADE_LAYER_ID = "nagpur-terrarium-hillshade";
const BUILDING_2D_DETAIL_ID = "building-2d-detail";
const BUILDING_GROUND_SHADOW_ID = "building-ground-shadow";
const PARKING_GROUND_SOURCE_ID = "parking-ground-points";
const PARKING_GROUND_RING_ID = "parking-ground-rings";

function probeWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function buildParkingGeoJson(items: SpatialFacility[], selected: string | null) {
  return {
    type: "FeatureCollection" as const,
    features: items.map((item) => ({
      type: "Feature" as const,
      id: item.id,
      properties: {
        id: item.id,
        selected: selected === item.id,
        kind: item.isCandidate ? "candidate" : item.isDemo ? "demo" : "verified",
      },
      geometry: {
        type: "Point" as const,
        coordinates: [item.longitude, item.latitude],
      },
    })),
  };
}

function configure3dScene(map: MapLibreMap) {
  // Asymmetric warm sunlight for distinct illuminated walls vs shaded facades & roof depth
  map.setLight({
    anchor: "map",
    color: "#fff4df",
    intensity: 0.72,
    position: [1.45, 132, 36],
  });

  if (map.getLayer("building-3d")) {
    map.setLayerZoomRange("building-3d", 13.2, 24);
    // 3-state height provenance: provider height (>5m, unverified OSM tags),
    // OpenMapTiles 5m default estimate, or no height data at all.
    map.setPaintProperty("building-3d", "fill-extrusion-color", [
      "case",
      [">", ["coalesce", ["get", "render_height"], 0], 5],
      BUILDING_HEIGHT_PROVENANCE.provider_height.color,
      [">", ["coalesce", ["get", "render_height"], 0], 0],
      BUILDING_HEIGHT_PROVENANCE.provider_default_estimate.color,
      BUILDING_HEIGHT_PROVENANCE.no_height_data.color,
    ]);
    map.setPaintProperty("building-3d", "fill-extrusion-height", [
      "coalesce",
      ["get", "render_height"],
      0,
    ]);
    map.setPaintProperty("building-3d", "fill-extrusion-base", [
      "coalesce",
      ["get", "render_min_height"],
      0,
    ]);
    map.setPaintProperty("building-3d", "fill-extrusion-vertical-gradient", true);
    map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.94);

    // Per-feature provenance on hover: never present the provider value as measured.
    const provenancePopup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      maxWidth: "280px",
    });
    map.on("mousemove", "building-3d", (ev) => {
      const props = ev.features?.[0]?.properties ?? {};
      const classification = classifyBuildingHeight(props.render_height);
      const el = document.createElement("div");
      el.className = "building-height-tip";
      const title = document.createElement("strong");
      title.textContent = classification.label;
      const detail = document.createElement("span");
      if (classification.state === "no_height_data") {
        detail.textContent = "No extrusion height in the provider tile; shown as a flat footprint.";
      } else {
        detail.textContent = `Provider render_height ${Number(props.render_height)} m · OSM-derived, not measured`;
      }
      el.append(title, detail);
      provenancePopup.setLngLat(ev.lngLat).setDOMContent(el).addTo(map);
    });
    map.on("mouseleave", "building-3d", () => provenancePopup.remove());

    if (!map.getLayer(BUILDING_GROUND_SHADOW_ID)) {
      map.addLayer(
        {
          id: BUILDING_GROUND_SHADOW_ID,
          type: "fill",
          source: "openmaptiles",
          "source-layer": "building",
          minzoom: 13.2,
          // Only provider-rendered heights cast a shadow; estimates and no-data stay flat.
          filter: [
            "all",
            ["!", ["has", "hide_3d"]],
            [">", ["coalesce", ["get", "render_height"], 0], 5],
          ],
          paint: {
            "fill-color": "rgba(18, 28, 22, 0.22)",
            "fill-translate": [3, 4],
            "fill-translate-anchor": "map",
          },
        },
        "building-3d",
      );
    }
  }

  // Flat 2D building footprints stay visible in both modes: no-height buildings
  // are never extruded, so their footprint is all that is honestly available.
  if (!map.getLayer(BUILDING_2D_DETAIL_ID) && map.getSource("openmaptiles")) {
    map.addLayer(
      {
        id: BUILDING_2D_DETAIL_ID,
        type: "fill",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 13,
        paint: {
          "fill-color": "#d5dbd0",
          "fill-outline-color": "#a2ae9e",
        },
      },
      map.getLayer("building-3d") ? "building-3d" : undefined,
    );
  }

  // Grounded WGS84 circles aligned flat onto the map surface under pins
  if (!map.getSource(PARKING_GROUND_SOURCE_ID)) {
    map.addSource(PARKING_GROUND_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: PARKING_GROUND_RING_ID,
      type: "circle",
      source: PARKING_GROUND_SOURCE_ID,
      paint: {
        "circle-radius": ["case", ["get", "selected"], 10, 7],
        "circle-color": [
          "match",
          ["get", "kind"],
          "verified",
          "rgba(36, 75, 59, 0.35)",
          "candidate",
          "rgba(47, 85, 115, 0.35)",
          "rgba(154, 96, 33, 0.35)",
        ],
        "circle-stroke-width": 2,
        "circle-stroke-color": [
          "case",
          ["get", "selected"],
          "#d8f36b",
          "#ffffff",
        ],
        "circle-pitch-alignment": "map",
      },
    });
  }
}

function applyDimensionLayerVisibility(map: MapLibreMap, mode: "2d" | "3d") {
  const show3d = mode === "3d";
  if (map.getLayer("building-3d")) {
    map.setLayoutProperty("building-3d", "visibility", show3d ? "visible" : "none");
  }
  if (map.getLayer(BUILDING_GROUND_SHADOW_ID)) {
    map.setLayoutProperty(BUILDING_GROUND_SHADOW_ID, "visibility", show3d ? "visible" : "none");
  }
  if (map.getLayer("building")) {
    map.setLayoutProperty("building", "visibility", show3d ? "none" : "visible");
  }
}

export function InteractiveMap({
  items,
  selected,
  onSelect,
  refPoint,
}: {
  items: SpatialFacility[];
  selected: string | null;
  onSelect: (id: string) => void;
  refPoint: ReferencePoint;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const modeRef = useRef<"2d" | "3d">("3d");
  const terrainEnabledRef = useRef(false);

  const [mode, setMode] = useState<"2d" | "3d">("3d");
  const [neighbourhoodId, setNeighbourhoodId] = useState<string>(NAGPUR_3D_NEIGHBOURHOODS[0].id);
  const [terrainEnabled, setTerrainEnabled] = useState(false);
  const [terrainStatus, setTerrainStatus] = useState<string>(
    "OFF (Flat WGS84 ground plane · no DEM terrain active)",
  );
  const [mounted, setMounted] = useState(false);
  const [onlineCapable, setOnlineCapable] = useState(true);
  const [webglSupported, setWebglSupported] = useState(true);
  const [styleLoaded, setStyleLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [telemetry, setTelemetry] = useState<Telemetry>({
    zoom: OPENFREEMAP_LIBERTY.default3dZoom,
    pitch: OPENFREEMAP_LIBERTY.default3dPitch,
    bearing: OPENFREEMAP_LIBERTY.default3dBearing,
    extrudedFeatures: 0,
    providerHeightFeatures: 0,
    estimateHeightFeatures: 0,
    noHeightFeatures: 0,
    maxHeightMeters: null,
  });

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    terrainEnabledRef.current = terrainEnabled;
  }, [terrainEnabled]);

  useEffect(() => {
    setWorkerUrl("/api/map-worker");
    setOnlineCapable(navigator.onLine !== false);
    setWebglSupported(probeWebGL());
    setMounted(true);

    const onOnline = () => setOnlineCapable(true);
    const onOffline = () => setOnlineCapable(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const refreshTelemetry = useCallback((map: MapLibreMap) => {
    const zoom = Number(map.getZoom().toFixed(1));
    const pitch = Number(map.getPitch().toFixed(0));
    const bearing = Number(map.getBearing().toFixed(0));

    let extrudedFeatures = 0;
    let providerHeightFeatures = 0;
    let estimateHeightFeatures = 0;
    let noHeightFeatures = 0;
    let maxHeightMeters: number | null = null;

    if (modeRef.current === "3d" && map.getLayer("building-3d")) {
      const rendered = map.queryRenderedFeatures({ layers: ["building-3d"] });
      extrudedFeatures = rendered.length;
      const summary = summarizeBuildingHeights(
        rendered.map((feature) => feature.properties?.render_height),
      );
      providerHeightFeatures = summary.providerHeight;
      estimateHeightFeatures = summary.providerDefaultEstimate;
      noHeightFeatures = summary.noHeightData;
      maxHeightMeters = summary.maxProviderHeightMeters;
    }

    setTelemetry({
      zoom,
      pitch,
      bearing,
      extrudedFeatures,
      providerHeightFeatures,
      estimateHeightFeatures,
      noHeightFeatures,
      maxHeightMeters,
    });
  }, []);

  const providerState = useMemo(
    () =>
      resolveMapProviderState({
        onlineCapable,
        webglSupported,
        styleLoaded,
        loadError,
        timedOut,
      }),
    [onlineCapable, webglSupported, styleLoaded, loadError, timedOut],
  );

  // Initialize MapLibre GL JS with OpenFreeMap Liberty 3D configuration
  useEffect(() => {
    if (!mounted || providerState.mode === "local_fallback") return;
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let loaded = false;

    const timeoutId = window.setTimeout(() => {
      if (!disposed && !loaded) setTimedOut(true);
    }, 9000);

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: OPENFREEMAP_LIBERTY.styleUrl,
        center: OPENFREEMAP_LIBERTY.defaultCenter as [number, number],
        zoom: OPENFREEMAP_LIBERTY.default3dZoom,
        pitch: OPENFREEMAP_LIBERTY.default3dPitch,
        bearing: OPENFREEMAP_LIBERTY.default3dBearing,
        maxPitch: 70,
        attributionControl: false,
      });
    } catch (err) {
      window.clearTimeout(timeoutId);
      setLoadError(err instanceof Error ? err.message : "Failed to initialize WebGL map");
      return;
    }

    map.addControl(
      new NavigationControl({
        visualizePitch: true,
        showCompass: true,
        showZoom: true,
      }),
      "top-right",
    );
    map.addControl(new ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-right");

    map.on("load", () => {
      if (disposed) return;
      loaded = true;
      window.clearTimeout(timeoutId);
      configure3dScene(map);
      applyDimensionLayerVisibility(map, modeRef.current);
      setStyleLoaded(true);
      setLoadError(null);
      setTimedOut(false);
      refreshTelemetry(map);
    });

    map.on("idle", () => {
      if (!disposed && loaded) refreshTelemetry(map);
    });

    map.on("moveend", () => {
      if (!disposed && loaded) refreshTelemetry(map);
    });

    map.on("error", (ev: { sourceId?: string; error?: { message?: string } }) => {
      if (disposed) return;
      // If optional DEM tiles error, fail terrain cleanly without breaking base vector map
      if (ev?.sourceId === DEM_SOURCE_ID || terrainEnabledRef.current) {
        if (ev?.sourceId === DEM_SOURCE_ID) {
          map.setTerrain(null);
          setTerrainEnabled(false);
          setTerrainStatus("UNAVAILABLE (reverted to flat ground)");
          return;
        }
      }
      if (loaded) return;
      window.clearTimeout(timeoutId);
      const msg = ev?.error?.message || "Online vector style/tile request failed";
      setLoadError(msg);
    });

    const canvas = map.getCanvas();
    const onWebglLost = () => {
      if (!disposed) setLoadError("WebGL context lost");
    };
    canvas?.addEventListener("webglcontextlost", onWebglLost);

    mapRef.current = map;

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      canvas?.removeEventListener("webglcontextlost", onWebglLost);
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [mounted, providerState.mode, retryToken, refreshTelemetry]);

  // Toggle optional licensed SRTM/GMTED2010 Terrarium DEM layer (explicitly opt-in)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded || providerState.mode !== "online_vector") return;

    if (!terrainEnabled) {
      map.setTerrain(null);
      if (map.getLayer(DEM_HILLSHADE_LAYER_ID)) {
        map.setLayoutProperty(DEM_HILLSHADE_LAYER_ID, "visibility", "none");
      }
      setTerrainStatus("OFF (Flat WGS84 ground plane · no DEM terrain active)");
      return;
    }

    const validDem = validateDemProviderConfig(TERRARIUM_DEM);
    if (!validDem.ok) {
      setTerrainEnabled(false);
      setTerrainStatus(`BLOCKED (${validDem.reason})`);
      return;
    }

    if (!map.getSource(DEM_SOURCE_ID)) {
      map.addSource(DEM_SOURCE_ID, {
        type: "raster-dem",
        tiles: [TERRARIUM_DEM.tileUrl],
        tileSize: TERRARIUM_DEM.tileSize,
        encoding: "terrarium",
        maxzoom: TERRARIUM_DEM.maxzoom,
      });
    }
    if (!map.getLayer(DEM_HILLSHADE_LAYER_ID)) {
      map.addLayer(
        {
          id: DEM_HILLSHADE_LAYER_ID,
          type: "hillshade",
          source: DEM_SOURCE_ID,
          paint: {
            "hillshade-exaggeration": 0.4,
            "hillshade-shadow-color": "#4f5c4e",
            "hillshade-highlight-color": "#fdfcf7",
          },
        },
        map.getLayer("building-ground-shadow") ? "building-ground-shadow" : undefined,
      );
    } else {
      map.setLayoutProperty(DEM_HILLSHADE_LAYER_ID, "visibility", "visible");
    }

    map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: 1.8 });
    setTerrainStatus("ON (USGS SRTM 30m / GMTED2010 · 1.8× vertical exaggeration · no SLA)");
  }, [terrainEnabled, styleLoaded, providerState.mode]);

  // Sync catalog pins, grounded GeoJSON rings, and reference crosshair into MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || providerState.mode !== "online_vector") return;

    const groundSource = map.getSource(PARKING_GROUND_SOURCE_ID) as GeoJSONSource | undefined;
    if (groundSource) {
      groundSource.setData(buildParkingGeoJson(items, selected));
    }

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    if (refPoint) {
      const refEl = document.createElement("div");
      refEl.className = "ml-ref-marker";
      refEl.title = refPoint.label;
      const refCross = document.createElement("span");
      refCross.textContent = "+";
      const refLabel = document.createElement("small");
      refLabel.textContent = refPoint.label;
      refEl.append(refCross, refLabel);
      const refMarker = new Marker({ element: refEl, anchor: "bottom" })
        .setLngLat([refPoint.longitude, refPoint.latitude])
        .addTo(map);
      markersRef.current.push(refMarker);
    }

    for (const item of items) {
      const isSelected = selected === item.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ml-pin ${isSelected ? "is-selected" : ""} ${
        item.isCandidate ? "is-candidate" : item.isDemo ? "is-demo" : "is-verified"
      }`;
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.setAttribute(
        "aria-label",
        `Select ${item.displayName} at ${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}`,
      );
      btn.title = `${item.displayName}${
        item.distanceMeters !== undefined && item.distanceMeters !== null
          ? ` (${formatDistance(item.distanceMeters)} straight-line)`
          : ""
      }`;

      const glyph = document.createElement("span");
      glyph.className = "ml-pin-glyph";
      glyph.textContent =
        item.facilityType === "garage"
          ? "P"
          : item.facilityType === "surface"
            ? "S"
            : item.facilityType === "street"
              ? "L"
              : "⌖";
      btn.appendChild(glyph);

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelect(item.id);
      });

      const marker = new Marker({ element: btn, anchor: "bottom" })
        .setLngLat([item.longitude, item.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [items, selected, refPoint, onSelect, providerState.mode, styleLoaded]);

  // Fly to selected facility cleanly keeping 3D/2D camera perspective
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    if (selected) {
      const target = items.find((i) => i.id === selected);
      if (target) {
        map.flyTo({
          center: [target.longitude, target.latitude],
          zoom: Math.max(map.getZoom(), modeRef.current === "3d" ? 16.2 : 15.2),
          duration: 500,
        });
      }
    }
  }, [selected, items, styleLoaded]);

  const switchDimension = (nextMode: "2d" | "3d") => {
    setMode(nextMode);
    modeRef.current = nextMode;
    const map = mapRef.current;
    if (!map) return;

    applyDimensionLayerVisibility(map, nextMode);

    if (nextMode === "3d") {
      map.easeTo({
        zoom: Math.max(map.getZoom(), OPENFREEMAP_LIBERTY.default3dZoom),
        pitch: OPENFREEMAP_LIBERTY.default3dPitch,
        bearing:
          Math.abs(map.getBearing()) < 5 ? OPENFREEMAP_LIBERTY.default3dBearing : map.getBearing(),
        duration: 450,
      });
    } else {
      map.easeTo({
        zoom: Math.min(map.getZoom(), OPENFREEMAP_LIBERTY.defaultZoom),
        pitch: 0,
        bearing: 0,
        duration: 400,
      });
    }
  };

  const focusNeighbourhood = (id: string) => {
    setNeighbourhoodId(id);
    const preset = NAGPUR_3D_NEIGHBOURHOODS.find((n) => n.id === id);
    const map = mapRef.current;
    if (!preset || !map) return;
    map.flyTo({
      center: preset.center as [number, number],
      zoom: mode === "3d" ? preset.zoom3d : preset.zoom2d,
      pitch: mode === "3d" ? preset.pitch3d : 0,
      bearing: mode === "3d" ? preset.bearing3d : 0,
      duration: 600,
    });
  };

  const retryOnline = () => {
    setStyleLoaded(false);
    setLoadError(null);
    setTimedOut(false);
    setRetryToken((n) => n + 1);
  };

  if (providerState.mode === "local_fallback") {
    return (
      <div className="fallback-map-wrap">
        <div className="fallback-banner" role="status">
          <div>
            <strong>{providerState.statusLabel}</strong>
            <span>
              {providerState.reason}. Showing the verified local Nagpur ODbL extract (not live).{" "}
              {LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL}.
            </span>
          </div>
          <button type="button" onClick={retryOnline}>
            Retry online map ↻
          </button>
        </div>
        <SpatialMap items={items} selected={selected} onSelect={onSelect} refPoint={refPoint} />
      </div>
    );
  }

  return (
    <div className="map-panel">
      <div className="map-toolbar">
        <div>
          <span
            className={providerState.isLiveOnline ? "map-live-dot" : "map-live-dot connecting"}
            aria-hidden="true"
          />
          <span>{providerState.statusLabel}</span>
        </div>
        <span>KEYLESS VECTOR TILES · NO SLA</span>
      </div>

      <div className="map-controls" role="toolbar" aria-label="Interactive MapLibre camera controls">
        <div className="map-mode-group" role="group" aria-label="Map dimension mode">
          <button
            type="button"
            className={mode === "2d" ? "mode-active" : ""}
            aria-pressed={mode === "2d"}
            onClick={() => switchDimension("2d")}
          >
            2D Plan
          </button>
          <button
            type="button"
            className={mode === "3d" ? "mode-active" : ""}
            aria-pressed={mode === "3d"}
            onClick={() => switchDimension("3d")}
          >
            3D Perspective
          </button>
        </div>

        <select
          className="map-neighbourhood-select"
          aria-label="Nagpur 3D neighbourhood focus"
          value={neighbourhoodId}
          onChange={(e) => focusNeighbourhood(e.target.value)}
        >
          {NAGPUR_3D_NEIGHBOURHOODS.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn({ duration: 250 })}
          aria-label="Zoom in map"
        >
          + Zoom
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut({ duration: 250 })}
          aria-label="Zoom out map"
        >
          − Zoom
        </button>
        <button
          type="button"
          onClick={() => {
            const m = mapRef.current;
            if (m) m.easeTo({ bearing: m.getBearing() - 30, duration: 300 });
          }}
          aria-label="Rotate map left"
        >
          ↺ Orbit
        </button>
        <button
          type="button"
          onClick={() => {
            const m = mapRef.current;
            if (m) m.easeTo({ bearing: m.getBearing() + 30, duration: 300 });
          }}
          aria-label="Rotate map right"
        >
          ↻ Orbit
        </button>
        <button
          type="button"
          className={terrainEnabled ? "mode-active" : ""}
          aria-pressed={terrainEnabled}
          onClick={() => setTerrainEnabled((v) => !v)}
          title="Opt-in USGS SRTM 30m / Mapzen Terrarium elevation relief"
        >
          {terrainEnabled ? "Terrain: ON" : "Terrain: OFF"}
        </button>
        <button
          type="button"
          className="map-reset-btn"
          onClick={() => focusNeighbourhood(neighbourhoodId)}
          aria-label="Reset map view"
        >
          Reset View
        </button>
      </div>

      <div
        className="map-canvas maplibre-host"
        role="region"
        aria-label="Interactive OpenFreeMap 3D vector map of Nagpur"
      >
        <div ref={containerRef} className="maplibre-container" />
        {!styleLoaded && (
          <div className="map-loading-overlay" role="status">
            Loading OpenFreeMap Liberty 3D geometry…
          </div>
        )}
      </div>

      <div className="map-3d-telemetry" role="status" aria-live="polite">
        <span>
          <strong>CAMERA</strong> z{telemetry.zoom} · pitch {telemetry.pitch}° · bearing{" "}
          {telemetry.bearing}°
        </span>
        <span>
          <strong>3D EXTRUSIONS</strong>{" "}
          {mode === "3d"
            ? `${telemetry.extrudedFeatures} OpenMapTiles building feature batch(es) (${telemetry.providerHeightFeatures} provider-rendered height >5m${
                telemetry.maxHeightMeters
                  ? `, max ${telemetry.maxHeightMeters}m — unverified raw OSM tags`
                  : ""
              }; ${telemetry.estimateHeightFeatures} at 5m provider default estimate; ${telemetry.noHeightFeatures} with no height data)`
            : "Off in 2D Plan mode (switch to 3D Perspective for extrusions)"}
        </span>
        <span>
          <strong>GROUND RELIEF</strong> {terrainStatus}
        </span>
      </div>

      <div className="map-attribution-bar">
        <span>
          {OPENFREEMAP_LIBERTY.attribution} ·{" "}
          <a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">
            OpenFreeMap
          </a>{" "}
          ·{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            ODbL
          </a>
          {terrainEnabled && ` · ${TERRARIUM_DEM.attribution}`}
        </span>
        <span>Viewport tiles only · No GPS tracking</span>
      </div>

      <div className="map-legend">
        <span>
          <i className="legend-extrusion-provider" aria-hidden="true" />{" "}
          {BUILDING_HEIGHT_PROVENANCE.provider_height.label}
        </span>
        <span>
          <i className="legend-extrusion-estimate" aria-hidden="true" />{" "}
          {BUILDING_HEIGHT_PROVENANCE.provider_default_estimate.label}
        </span>
        <span>
          <i className="legend-extrusion-none" aria-hidden="true" />{" "}
          {BUILDING_HEIGHT_PROVENANCE.no_height_data.label}
        </span>
        <span>
          <i className="legend-verified" aria-hidden="true" /> Verified listing
        </span>
        <span>
          <i className="legend-candidate" aria-hidden="true" /> Candidate (unverified)
        </span>
        <span>
          <i className="legend-selected" aria-hidden="true" /> Selected
        </span>
        <span>
          <i className="legend-ref" aria-hidden="true" /> Reference point
        </span>
      </div>
    </div>
  );
}
