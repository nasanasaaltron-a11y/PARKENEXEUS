"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

type MapLibreMapInstance = {
  on: (event: string, callback: (event?: { error?: Error }) => void) => void;
  addControl: (control: unknown, position?: string) => void;
  addLayer: (layer: Record<string, unknown>) => void;
  getSource: (id: string) => unknown;
  getLayer: (id: string) => unknown;
  setLayoutProperty: (layer: string, property: string, value: string) => void;
  flyTo: (options: Record<string, unknown>) => void;
  remove: () => void;
};

type MapLibreMapConstructor = new (options: Record<string, unknown>) => MapLibreMapInstance;
type MapLibreNavigationControl = new () => unknown;

interface MapLibreGlobal {
  Map?: MapLibreMapConstructor;
  NavigationControl?: MapLibreNavigationControl;
}

type WindowWithMapLibre = Window & { maplibregl?: MapLibreGlobal };

export default function MapLibreMap({ showParking, studyArea }: { showParking: boolean; studyArea: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMapInstance | null>(null);
  const [libraryReady, setLibraryReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState("Loading Nagpur street map…");

  useEffect(() => {
    if (!libraryReady || !containerRef.current || mapRef.current) return;
    const maplibregl = (window as WindowWithMapLibre).maplibregl;
    if (!maplibregl?.Map) return;

    let loaded = false;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: "https://tiles.openfreemap.org/styles/positron",
      center: [79.0882, 21.1458],
      zoom: 11.4,
      minZoom: 9,
      maxZoom: 19,
      attributionControl: true,
    } as Record<string, unknown>);
    mapRef.current = map;
    if (maplibregl.NavigationControl) {
      map.addControl(new maplibregl.NavigationControl(), "top-right");
    }

    const failureTimer = window.setTimeout(() => {
      if (!loaded) {
        setMapFailed(true);
        setStatus("The map is taking too long to load. Check the connection and retry.");
      }
    }, 18000);

    map.on("load", () => {
      try {
        if (map.getSource("openmaptiles")) {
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
        }
        loaded = true;
        window.clearTimeout(failureTimer);
        setMapFailed(false);
        setMapReady(true);
        setStatus(map.getSource("openmaptiles")
          ? "OpenStreetMap features · community mapped, not field verified"
          : "Basemap loaded · parking overlays not available in this style");
      } catch {
        window.clearTimeout(failureTimer);
        setMapFailed(true);
        setStatus("The basemap loaded, but the parking layer could not be added.");
      }
    });

    map.on("error", (event?: { error?: Error }) => {
      if (!loaded && event?.error) {
        window.clearTimeout(failureTimer);
        setMapFailed(true);
        setStatus("Map tiles could not be loaded. Check the connection and retry.");
      }
    });

    return () => {
      window.clearTimeout(failureTimer);
      map.remove();
      mapRef.current = null;
    };
  }, [libraryReady, retryCount]);

  useEffect(() => {
    if (!mapReady) return;
    const centers: Record<string, [number, number]> = {
      "Nagpur · Citywide": [79.0882, 21.1458],
      "Sitabuldi · Pilot proposal": [79.0785, 21.1458],
      "Itwari · Pilot proposal": [79.1045, 21.1535],
    };
    mapRef.current?.flyTo({
      center: centers[studyArea] ?? centers["Nagpur · Citywide"],
      zoom: studyArea === "Nagpur · Citywide" ? 11.4 : 14.2,
      essential: true,
    } as Record<string, unknown>);
  }, [mapReady, studyArea]);

  useEffect(() => {
    if (!mapReady) return;
    const visibility = showParking ? "visible" : "none";
    const map = mapRef.current;
    if (map?.getLayer("osm-parking-areas")) map.setLayoutProperty("osm-parking-areas", "visibility", visibility);
    if (map?.getLayer("osm-parking-pois")) map.setLayoutProperty("osm-parking-pois", "visibility", visibility);
  }, [mapReady, showParking]);

  function retryMap() {
    setMapReady(false);
    setMapFailed(false);
    setStatus("Retrying Nagpur street map…");
    setRetryCount((count) => count + 1);
  }

  function focusNagpur() {
    mapRef.current?.flyTo({ center: [79.0882, 21.1458], zoom: 11.4, essential: true } as Record<string, unknown>);
  }

  return (
    <div className="maplibre-shell">
      <Script
        key={retryCount}
        src="https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl.js"
        strategy="afterInteractive"
        onReady={() => setLibraryReady(true)}
        onError={() => {
          setMapFailed(true);
          setStatus("Map library could not be downloaded. Check the connection and retry.");
        }}
      />
      <div ref={containerRef} className="maplibre-canvas" role="region" aria-label="Interactive street map centred on Nagpur" />
      {!mapReady && !mapFailed && <div className="maplibre-loading" role="status"><span className="maplibre-spinner" />{status}</div>}
      {mapFailed && (
        <div className="maplibre-error" role="alert">
          <strong>Map unavailable</strong>
          <span>{status}</span>
          <button type="button" onClick={retryMap}>Retry map</button>
        </div>
      )}
      <div className="maplibre-status" aria-live="polite">
        <span className="maplibre-status-dot" />
        <span>{status}</span>
      </div>
      <button className="maplibre-reset" type="button" onClick={focusNagpur} aria-label="Reset map to Nagpur">⌖</button>
    </div>
  );
}
