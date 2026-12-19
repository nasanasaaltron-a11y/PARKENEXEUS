"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

type MapInstance = {
  on(event: string, callback: (event?: { error?: Error }) => void): void;
  addControl(control: unknown, position?: string): void;
  addLayer(layer: Record<string, unknown>): void;
  setLayoutProperty(layer: string, property: string, value: string): void;
  flyTo(options: Record<string, unknown>): void;
  remove(): void;
};
type MapLibreGlobal = {
  Map: new (options: Record<string, unknown>) => MapInstance;
  NavigationControl: new () => unknown;
};
declare global { interface Window { maplibregl?: MapLibreGlobal } }

export default function MapLibreMap({ showParking, studyArea }: { showParking: boolean; studyArea: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const [libraryReady, setLibraryReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [status, setStatus] = useState("Loading Nagpur street map…");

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
    map.on("load", () => {
      map.addLayer({
        id: "osm-parking-areas",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "landuse",
        filter: ["==", ["get", "class"], "parking"],
        paint: { "fill-color": "#a7c36b", "fill-opacity": 0.36, "fill-outline-color": "#66854a" },
      });
      map.addLayer({
        id: "osm-parking-pois",
        type: "circle",
        source: "openmaptiles",
        "source-layer": "poi",
        filter: ["==", ["get", "class"], "parking"],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3, 15, 7],
          "circle-color": "#315940",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      });
      setMapReady(true);
      setStatus("OpenStreetMap features · community mapped, not field verified");
    });
    map.on("error", () => setStatus("Map service reported a loading issue. Refresh to retry."));
    return () => { map.remove(); mapRef.current = null; };
  }, [libraryReady]);

  useEffect(() => {
    if (!mapReady) return;
    const centers: Record<string, [number, number]> = {
      "Nagpur · Citywide": [79.0882, 21.1458],
      "Sitabuldi · Pilot proposal": [79.0785, 21.1458],
      "Itwari · Pilot proposal": [79.1045, 21.1535],
    };
    mapRef.current?.flyTo({ center: centers[studyArea] ?? centers["Nagpur · Citywide"], zoom: studyArea === "Nagpur · Citywide" ? 11.4 : 14.2, essential: true });
  }, [mapReady, studyArea]);

  useEffect(() => {
    if (!mapReady) return;
    const visibility = showParking ? "visible" : "none";
    mapRef.current?.setLayoutProperty("osm-parking-areas", "visibility", visibility);
    mapRef.current?.setLayoutProperty("osm-parking-pois", "visibility", visibility);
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
      </div>
      <button className="maplibre-reset" type="button" onClick={focusNagpur} aria-label="Reset map to Nagpur">⌖</button>
    </div>
  );
}
