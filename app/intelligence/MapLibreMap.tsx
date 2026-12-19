"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

type ParkingFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: { id: string; name: string; access: string; fee: string; capacity: string; source: string };
};
type ParkingCollection = { type: "FeatureCollection"; features: ParkingFeature[] };
type MapInstance = {
  on(event: string, callback: (event?: { error?: Error }) => void): void;
  addControl(control: unknown, position?: string): void;
  addSource(id: string, source: { type: string; data: ParkingCollection }): void;
  addLayer(layer: Record<string, unknown>): void;
  getSource(id: string): { setData(data: ParkingCollection): void } | undefined;
  setLayoutProperty(layer: string, property: string, value: string): void;
  flyTo(options: Record<string, unknown>): void;
  remove(): void;
};
type MapLibreGlobal = {
  Map: new (options: Record<string, unknown>) => MapInstance;
  NavigationControl: new () => unknown;
};
declare global { interface Window { maplibregl?: MapLibreGlobal } }

export default function MapLibreMap({ showParking }: { showParking: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const [libraryReady, setLibraryReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [status, setStatus] = useState("Loading street map…");
  const [parkingCount, setParkingCount] = useState<number | null>(null);

  useEffect(() => {
    if (!libraryReady || !containerRef.current || mapRef.current || !window.maplibregl) return;
    const map = new window.maplibregl.Map({
      container: containerRef.current,
      style: "https://tiles.openfreemap.org/styles/positron",
      center: [79.0882, 21.1458],
      zoom: 11.4,
      minZoom: 9,
      maxZoom: 19,
      attributionControl: true,
    });
    mapRef.current = map;
    map.addControl(new window.maplibregl.NavigationControl(), "top-right");
    map.on("load", async () => {
      setMapReady(true);
      setStatus("Map loaded · loading OpenStreetMap parking records…");
      map.addSource("osm-parking", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "osm-parking-points",
        type: "circle",
        source: "osm-parking",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3, 15, 7],
          "circle-color": "#315940",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      });
      try {
        const response = await fetch("/api/intelligence/parking", { headers: { Accept: "application/geo+json" } });
        if (!response.ok) throw new Error("Parking data source is temporarily unavailable.");
        const payload = await response.json() as { data: ParkingCollection; meta: { count: number; source: string } };
        map.getSource("osm-parking")?.setData(payload.data);
        setParkingCount(payload.meta.count);
        setStatus(payload.meta.count ? "OpenStreetMap records loaded · not field verified" : "No mapped parking records returned for this area");
      } catch {
        setStatus("Street map available · parking data source unavailable");
      }
    });
    map.on("error", () => setStatus("Map service reported a loading issue. Retry by refreshing the page."));
    return () => { map.remove(); mapRef.current = null; };
  }, [libraryReady]);

  useEffect(() => {
    if (!mapReady) return;
    mapRef.current?.setLayoutProperty("osm-parking-points", "visibility", showParking ? "visible" : "none");
  }, [mapReady, showParking]);

  function focusNagpur() {
    mapRef.current?.flyTo({ center: [79.0882, 21.1458], zoom: 11.4, essential: true });
  }

  return (
    <div className="maplibre-shell">
      <Script src="https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl.js" strategy="afterInteractive" onReady={() => setLibraryReady(true)} />
      <div ref={containerRef} className="maplibre-canvas" aria-label="Interactive street map centred on Nagpur" />
      {!mapReady && <div className="maplibre-loading"><span className="maplibre-spinner" />{status}</div>}
      <div className="maplibre-status">
        <span className="maplibre-status-dot" />
        <span>{status}</span>
        {parkingCount !== null && <b>{parkingCount} mapped records</b>}
      </div>
      <button className="maplibre-reset" type="button" onClick={focusNagpur} aria-label="Reset map to Nagpur">⌖</button>
    </div>
  );
}
