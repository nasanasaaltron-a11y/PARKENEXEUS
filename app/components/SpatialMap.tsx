"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { computeGeoBounds, formatDistance, projectCoord } from "../../backend/src/geo.js";
import {
  classifyLandmark,
  resolveRoadStyle,
  summarizeLocalBuildingHeights,
  validateBasemapCollection,
} from "../../backend/src/basemap.js";
import nagpurBasemapRaw from "../../backend/data/nagpur.basemap.json";

export type SpatialFacility = {
  id: string;
  displayName: string;
  locality: string;
  latitude: number;
  longitude: number;
  facilityType: "surface" | "garage" | "street" | "other";
  isDemo: boolean;
  isCandidate?: boolean;
  distanceMeters?: number | null;
  availability: {
    state: "known" | "unknown" | "stale";
    spacesFree: number | null;
    spacesTotal: number | null;
  };
};

export type ReferencePoint = {
  latitude: number;
  longitude: number;
  label: string;
} | null;

type BasemapFeature = {
  id?: string | number;
  properties?: {
    kind?: string;
    highway?: string;
    place?: string;
    amenity?: string;
    name?: string | null;
    heightMeters?: number | null;
  };
  geometry: { type: string; coordinates: unknown };
};

const ICONS: Record<string, string> = {
  garage: "▥",
  surface: "▦",
  street: "⌁",
  other: "⌖",
};

const DEFAULT_2D = { mode: "2d" as const, pitch: 0, yaw: 0, panX: 0, panY: 0, zoom: 1 };
const DEFAULT_3D = { mode: "3d" as const, pitch: 50, yaw: -16, panX: 0, panY: 0, zoom: 1 };
const SCALE_LINE_PX = 44;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function SpatialMap({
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
  const [view, setView] = useState<{
    mode: "2d" | "3d";
    pitch: number;
    yaw: number;
    panX: number;
    panY: number;
    zoom: number;
  }>(DEFAULT_2D);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSizePx, setStageSizePx] = useState(280);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      if (el.offsetWidth > 0) setStageSizePx(el.offsetWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dragRef = useRef<{
    x: number;
    y: number;
    pitch: number;
    yaw: number;
    panX: number;
    panY: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const basemap = useMemo(() => validateBasemapCollection(nagpurBasemapRaw), []);
  const bounds = useMemo(() => computeGeoBounds(items, refPoint), [items, refPoint]);

  const basemapCoverage = useMemo(() => {
    const b = basemap.metadata?.bounds as [number, number, number, number] | undefined;
    if (!b) return { inCoverage: false, label: "No basemap" };
    const overlaps =
      bounds.maxLon >= b[0] &&
      bounds.minLon <= b[2] &&
      bounds.maxLat >= b[1] &&
      bounds.minLat <= b[3];
    return {
      inCoverage: overlaps,
      label: overlaps
        ? `Nagpur coverage (${b[1].toFixed(2)}°–${b[3].toFixed(2)}°N, ${b[0].toFixed(2)}°–${b[2].toFixed(2)}°E)`
        : "Viewport outside Nagpur ODbL basemap coverage",
    };
  }, [basemap, bounds]);

  const projectedItems = useMemo(
    () =>
      items.map((item) => {
        const proj = projectCoord(item.latitude, item.longitude, bounds);
        return { item, ...proj };
      }),
    [items, bounds],
  );

  const projectedRef = useMemo(() => {
    if (!refPoint) return null;
    return projectCoord(refPoint.latitude, refPoint.longitude, bounds);
  }, [refPoint, bounds]);

  // Pre-project cartographic layers, deduplicate labels, and order roads by hierarchy
  const cartographicLayers = useMemo(() => {
    if (!basemap.ok || !basemapCoverage.inCoverage) {
      return {
        buildings: [] as { id: string; points: string }[],
        parkingFootprints: [] as { id: string; points: string }[],
        roads: [] as { id: string; points: string; highway: string; rank: number }[],
        streetLabels: [] as { id: string; name: string; highway: string; xPct: number; yPct: number }[],
        placeLabels: [] as {
          id: string;
          name: string;
          category: string;
          label: string;
          color: string;
          xPct: number;
          yPct: number;
        }[],
      };
    }

    const buildings: { id: string; points: string }[] = [];
    const parkingFootprints: { id: string; points: string }[] = [];
    const roads: { id: string; points: string; highway: string; rank: number }[] = [];
    const streetLabels: { id: string; name: string; highway: string; xPct: number; yPct: number }[] = [];
    const placeLabels: {
      id: string;
      name: string;
      category: string;
      label: string;
      color: string;
      xPct: number;
      yPct: number;
    }[] = [];

    const seenStreetNames = new Set<string>();
    const placedLabels: [number, number][] = [];

    const canPlaceLabel = (x: number, y: number, minDist = 11) => {
      if (x < 8 || x > 92 || y < 10 || y > 90) return false;
      for (const [px, py] of placedLabels) {
        if (Math.hypot(px - x, py - y) < minDist) return false;
      }
      placedLabels.push([x, y]);
      return true;
    };

    for (const feature of basemap.features as BasemapFeature[]) {
      const kind = feature.properties?.kind;
      const geom = feature.geometry;
      const id = String(feature.id ?? "");

      if (kind === "place" && geom.type === "Point") {
        const [lon, lat] = geom.coordinates as [number, number];
        const p = projectCoord(lat, lon, bounds);
        const name = feature.properties?.name;
        const landmark = classifyLandmark(feature.properties);
        if (name && landmark && placeLabels.length < 18 && canPlaceLabel(p.xPct, p.yPct, 13)) {
          placeLabels.push({ id, name, ...landmark, xPct: p.xPct, yPct: p.yPct });
        }
      } else if (kind === "road" && geom.type === "LineString") {
        const coords = geom.coordinates as [number, number][];
        const projected = coords.map(([lon, lat]) => projectCoord(lat, lon, bounds));
        const pts = projected.map((p) => `${p.xPct.toFixed(2)},${p.yPct.toFixed(2)}`).join(" ");
        const highway = feature.properties?.highway ?? "tertiary";
        roads.push({ id, points: pts, highway, rank: resolveRoadStyle(highway).rank });

        const name = feature.properties?.name;
        if (
          name &&
          (highway === "trunk" || highway === "primary" || highway === "secondary") &&
          !seenStreetNames.has(name) &&
          streetLabels.length < 14
        ) {
          const mid = projected[Math.floor(projected.length / 2)];
          if (mid && canPlaceLabel(mid.xPct, mid.yPct, 14)) {
            seenStreetNames.add(name);
            streetLabels.push({ id: `${id}_lbl`, name, highway, xPct: mid.xPct, yPct: mid.yPct });
          }
        }
      } else if (kind === "parking_footprint" && geom.type === "Polygon") {
        const ring = (geom.coordinates as [number, number][][])[0];
        const pts = ring
          .map(([lon, lat]) => {
            const p = projectCoord(lat, lon, bounds);
            return `${p.xPct.toFixed(2)},${p.yPct.toFixed(2)}`;
          })
          .join(" ");
        parkingFootprints.push({ id, points: pts });
      } else if (kind === "building" && geom.type === "Polygon") {
        const ring = (geom.coordinates as [number, number][][])[0];
        const pts = ring
          .map(([lon, lat]) => {
            const p = projectCoord(lat, lon, bounds);
            return `${p.xPct.toFixed(2)},${p.yPct.toFixed(2)}`;
          })
          .join(" ");
        buildings.push({ id, points: pts });
      }
    }

    // Draw minor roads first so trunk/primary roads stay legible on top.
    roads.sort((a, b) => a.rank - b.rank);

    return { buildings, parkingFootprints, roads, streetLabels, placeLabels };
  }, [basemap, basemapCoverage.inCoverage, bounds]);

  const localHeightState = useMemo(
    () => summarizeLocalBuildingHeights(basemap.ok ? basemap.features : []),
    [basemap],
  );

  const landmarkCategories = useMemo(() => {
    const seen = new Map<string, { category: string; label: string; color: string }>();
    for (const lbl of cartographicLayers.placeLabels) {
      if (!seen.has(lbl.category)) {
        seen.set(lbl.category, { category: lbl.category, label: lbl.label, color: lbl.color });
      }
    }
    return [...seen.values()];
  }, [cartographicLayers.placeLabels]);

  const spanMeters =
    projectedItems[0]?.spanMeters ??
    projectedRef?.spanMeters ??
    projectCoord(
      (bounds.minLat + bounds.maxLat) / 2,
      (bounds.minLon + bounds.maxLon) / 2,
      bounds,
    ).spanMeters;

  const metersPerPixel = spanMeters / Math.max(1, stageSizePx * 0.76 * view.zoom);
  const rawScaleMeters = SCALE_LINE_PX * metersPerPixel;
  const scaleBarMeters =
    rawScaleMeters >= 1000
      ? Math.max(500, Math.round(rawScaleMeters / 500) * 500)
      : Math.max(50, Math.round(rawScaleMeters / 50) * 50);

  const switchMode = (mode: "2d" | "3d") => {
    setView((prev) => ({
      ...(mode === "2d" ? DEFAULT_2D : DEFAULT_3D),
      zoom: prev.zoom,
      panX: prev.panX,
      panY: prev.panY,
    }));
  };

  const centerOnSelected = () => {
    const target = projectedItems.find((p) => p.item.id === selected);
    if (!target) return;
    const dxPct = 50 - target.xPct;
    const dyPct = 50 - target.yPct;
    const pxFactor = (stageSizePx / 100) * view.zoom;
    setView((v) => ({
      ...v,
      panX: clamp(dxPct * pxFactor, -200, 200),
      panY: clamp(dyPct * pxFactor, -180, 180),
      zoom: Math.max(v.zoom, 1.35),
    }));
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      pitch: view.pitch,
      yaw: view.yaw,
      panX: view.panX,
      panY: view.panY,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    if (view.mode === "2d") {
      setView((prev) => ({
        ...prev,
        panX: clamp(dragRef.current!.panX + dx, -200, 200),
        panY: clamp(dragRef.current!.panY + dy, -180, 180),
      }));
    } else {
      setView((prev) => ({
        ...prev,
        yaw: clamp(dragRef.current!.yaw + dx * 0.25, -60, 60),
        pitch: clamp(dragRef.current!.pitch - dy * 0.22, 24, 68),
      }));
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div className="map-panel">
      <div className="map-toolbar">
        <div>
          <span className="map-live-dot" aria-hidden="true" />
          <span>{view.mode === "3d" ? "3D PERSPECTIVE MAP" : "2D CARTOGRAPHIC MAP"}</span>
        </div>
        <span>{basemapCoverage.label}</span>
      </div>

      <div className="map-controls" role="toolbar" aria-label="Cartographic map controls">
        <div className="map-mode-group" role="group" aria-label="Map dimension mode">
          <button
            type="button"
            className={view.mode === "2d" ? "mode-active" : ""}
            aria-pressed={view.mode === "2d"}
            onClick={() => switchMode("2d")}
          >
            2D Plan
          </button>
          <button
            type="button"
            className={view.mode === "3d" ? "mode-active" : ""}
            aria-pressed={view.mode === "3d"}
            onClick={() => switchMode("3d")}
          >
            3D Perspective
          </button>
        </div>

        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, panX: clamp(v.panX + 28, -200, 200) }))}
          aria-label="Pan map left"
          title="Pan left"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, panX: clamp(v.panX - 28, -200, 200) }))}
          aria-label="Pan map right"
          title="Pan right"
        >
          →
        </button>
        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, panY: clamp(v.panY + 28, -180, 180) }))}
          aria-label="Pan map up"
          title="Pan up"
        >
          ↑
        </button>
        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, panY: clamp(v.panY - 28, -180, 180) }))}
          aria-label="Pan map down"
          title="Pan down"
        >
          ↓
        </button>
        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, yaw: clamp(v.yaw - 12, -60, 60) }))}
          aria-label="Rotate map left"
        >
          ↺
        </button>
        <button
          type="button"
          onClick={() => setView((v) => ({ ...v, yaw: clamp(v.yaw + 12, -60, 60) }))}
          aria-label="Rotate map right"
        >
          ↻
        </button>

        {view.mode === "3d" && (
          <>
            <button
              type="button"
              onClick={() => setView((v) => ({ ...v, pitch: clamp(v.pitch + 6, 24, 68) }))}
              aria-label="Tilt 3D map up"
            >
              ▲ Tilt
            </button>
            <button
              type="button"
              onClick={() => setView((v) => ({ ...v, pitch: clamp(v.pitch - 6, 24, 68) }))}
              aria-label="Tilt 3D map down"
            >
              ▼ Flat
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() =>
            setView((v) => ({ ...v, zoom: clamp(Number((v.zoom + 0.2).toFixed(2)), 0.75, 3.0) }))
          }
          aria-label="Zoom in map"
        >
          +
        </button>
        <button
          type="button"
          onClick={() =>
            setView((v) => ({ ...v, zoom: clamp(Number((v.zoom - 0.2).toFixed(2)), 0.75, 3.0) }))
          }
          aria-label="Zoom out map"
        >
          −
        </button>
        {selected && (
          <button
            type="button"
            onClick={centerOnSelected}
            aria-label="Center map on selected facility"
          >
            ⌖ Center
          </button>
        )}
        <button
          type="button"
          className="map-reset-btn"
          onClick={() => setView(view.mode === "2d" ? DEFAULT_2D : DEFAULT_3D)}
          aria-label="Reset map view"
        >
          Reset
        </button>
      </div>

      <div
        className={`map-canvas map-3d-viewport ${dragging ? "is-dragging" : ""} ${view.mode === "2d" ? "is-2d" : ""}`}
        role="region"
        aria-label="Cartographic 2D and 3D Nagpur parking discovery map"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="map-coord-bounds" aria-hidden="true">
          <span>
            {bounds.maxLat.toFixed(3)}°N, {bounds.minLon.toFixed(3)}°E
          </span>
          <span
            className="map-north-arrow"
            style={{ transform: `rotate(${-view.yaw}deg)` }}
            title="True North"
          >
            N ↑
          </span>
          <span>
            {bounds.minLat.toFixed(3)}°N, {bounds.maxLon.toFixed(3)}°E
          </span>
        </div>

        <div
          ref={stageRef}
          className="map-3d-stage map-stage-square"
          style={{
            transform: `translate(${view.panX}px, ${view.panY}px) rotateX(${view.pitch}deg) rotateZ(${view.yaw}deg) scale(${view.zoom})`,
          }}
        >
          <div className="map-3d-base" aria-hidden="true">
            <div className="map-gridlines" />
            <div className="map-axis map-axis-lat" />
            <div className="map-axis map-axis-lon" />

            {basemap.ok && basemapCoverage.inCoverage && (
              <svg className="map-basemap-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                {cartographicLayers.parkingFootprints.map((p) => (
                  <polygon
                    key={p.id}
                    points={p.points}
                    fill="rgba(47, 85, 115, 0.16)"
                    stroke="#2f5573"
                    strokeWidth="0.3"
                  />
                ))}
                {cartographicLayers.buildings.map((b) => (
                  <polygon
                    key={b.id}
                    points={b.points}
                    fill="rgba(110, 125, 108, 0.12)"
                    stroke="#80947d"
                    strokeWidth="0.22"
                  />
                ))}
                {cartographicLayers.roads.map((r) => {
                  const style = resolveRoadStyle(r.highway);
                  return (
                    <polyline
                      key={r.id}
                      points={r.points}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth={style.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}
              </svg>
            )}

            {cartographicLayers.placeLabels.map((lbl) => (
              <span
                key={lbl.id}
                className={`map-locality-label landmark-${lbl.category}`}
                style={{
                  left: `${lbl.xPct}%`,
                  top: `${lbl.yPct}%`,
                  color: lbl.color,
                  transform: `translate(-50%, -50%) translateZ(2px) rotateZ(${-view.yaw}deg)`,
                }}
              >
                {lbl.name}
              </span>
            ))}

            {cartographicLayers.streetLabels.map((lbl) => (
              <span
                key={lbl.id}
                className={`map-street-label is-${lbl.highway}`}
                style={{
                  left: `${lbl.xPct}%`,
                  top: `${lbl.yPct}%`,
                  transform: `translate(-50%, -50%) translateZ(2px) rotateZ(${-view.yaw}deg)`,
                }}
              >
                {lbl.name}
              </span>
            ))}
          </div>

          {projectedRef && (
            <div
              className="map-ref-pin"
              style={{ left: `${projectedRef.xPct}%`, top: `${projectedRef.yPct}%` }}
              title={refPoint?.label ?? "Reference point"}
              aria-hidden="true"
            >
              <span className="map-ref-cross">+</span>
              <span className="map-ref-label">{refPoint?.label ?? "Ref"}</span>
            </div>
          )}

          {projectedItems.map(({ item, xPct, yPct }) => {
            const isSelected = selected === item.id;
            const stemHeight =
              view.mode === "2d"
                ? 0
                : isSelected
                  ? 44
                  : Math.min(38, 22 + Math.round((item.availability.spacesTotal ?? 60) / 25));

            return (
              <div
                key={item.id}
                className={`map-3d-marker-anchor ${isSelected ? "active" : ""}`}
                style={{ left: `${xPct}%`, top: `${yPct}%` }}
              >
                {view.mode === "3d" && (
                  <>
                    <div className="map-3d-shadow" aria-hidden="true" />
                    <div
                      className="map-3d-stem"
                      style={{ height: `${stemHeight}px` }}
                      aria-hidden="true"
                    />
                  </>
                )}
                <button
                  type="button"
                  className={`map-pin-3d ${isSelected ? "active" : ""} ${item.isCandidate ? "is-candidate" : item.isDemo ? "is-demo" : "is-verified"}`}
                  style={{
                    transform:
                      view.mode === "2d"
                        ? "translate(-50%, -50%)"
                        : `translate(-50%, -50%) translateZ(${stemHeight}px) rotateZ(${-view.yaw}deg) rotateX(${-view.pitch}deg)`,
                  }}
                  onClick={() => onSelect(item.id)}
                  aria-pressed={isSelected}
                  aria-label={`Select ${item.displayName} at ${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}`}
                  title={`${item.displayName} (${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)})`}
                >
                  <span>{ICONS[item.facilityType] || "⌖"}</span>
                </button>
                {isSelected && (
                  <div
                    className="map-3d-callout"
                    style={{
                      transform:
                        view.mode === "2d"
                          ? "translate(-50%, -130%)"
                          : `translate(-50%, -100%) translateZ(${stemHeight + 24}px) rotateZ(${-view.yaw}deg) rotateX(${-view.pitch}deg)`,
                    }}
                    aria-hidden="true"
                  >
                    <strong>{item.displayName}</strong>
                    <span>
                      {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                      {item.distanceMeters !== undefined && item.distanceMeters !== null
                        ? ` · ${formatDistance(item.distanceMeters)} straight-line`
                        : ""}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {items.length === 0 && (
          <div className="map-empty map-empty-top">
            0 verified facilities in current bounds (Nagpur ODbL basemap active)
          </div>
        )}

        <div className="map-bottom-bar">
          <div className="map-scale-note">
            {view.mode === "3d" ? "Drag to orbit" : "Drag to pan"} ·{" "}
            {basemap.ok && basemap.metadata
              ? `${basemap.metadata.attribution} (${basemap.metadata.license})`
              : "Equirectangular WGS84 projection (no street tiles)."}
          </div>
          <div className="map-scale-bar" aria-hidden="true">
            <span className="scale-line" />
            <span>~{formatDistance(scaleBarMeters)}</span>
          </div>
        </div>
      </div>

      <div className="map-legend">
        <span className="map-height-state" role="status">
          <i className="legend-local-flat" aria-hidden="true" />
          {localHeightState.label} · {localHeightState.totalBuildings} flat footprints, no 3D
          extrusion
        </span>
        {landmarkCategories.map((cat) => (
          <span key={cat.category}>
            <i className="legend-landmark" style={{ background: cat.color }} aria-hidden="true" />{" "}
            {cat.label}
          </span>
        ))}
        <span>
          <i className="legend-verified" aria-hidden="true" /> Verified listing
        </span>
        <span>
          <i className="legend-candidate" aria-hidden="true" /> OSM candidate (unverified)
        </span>
        <span>
          <i className="legend-demo" aria-hidden="true" /> Demo fixture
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
