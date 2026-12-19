"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

type Facility = {
  id: string;
  displayName: string;
  latitude: number;
  longitude: number;
  isDemo: boolean;
};

type MapMarker = {
  setLngLat: (coordinates: [number, number]) => MapMarker;
  addTo: (map: MapLibreMapInstance) => MapMarker;
  remove: () => void;
};

type MapLibreMapInstance = {
  on: (event: string, callback: (event?: { error?: Error }) => void) => void;
  addControl: (control: unknown, position?: string) => void;
  addLayer: (layer: Record<string, unknown>) => void;
  getSource: (id: string) => unknown;
  flyTo: (options: Record<string, unknown>) => void;
  remove: () => void;
};

type MapLibreMapConstructor = new (options: Record<string, unknown>) => MapLibreMapInstance;
type MapLibreNavigationControl = new () => unknown;
type MapLibreMarkerConstructor = new (options: { element: HTMLElement; anchor?: string }) => MapMarker;

interface MapLibreGlobal {
  Map?: MapLibreMapConstructor;
  NavigationControl?: MapLibreNavigationControl;
  Marker?: MapLibreMarkerConstructor;
}

type WindowWithMapLibre = Window & { maplibregl?: MapLibreGlobal };

const NAGPUR: [number, number] = [79.0882, 21.1458];

export default function DiscoveryMap({
  items,
  selectedId,
  focusSelected,
  onSelect,
}: {
  items: Facility[];
  selectedId: string | null;
  focusSelected: boolean;
  onSelect: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMapInstance | null>(null);
  const markersRef = useRef<MapMarker[]>([]);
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
      center: NAGPUR,
      zoom: 11.4,
      minZoom: 9,
      maxZoom: 19,
      attributionControl: true,
    });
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
            id: "discover-osm-parking-areas",
            type: "fill",
            source: "openmaptiles",
            "source-layer": "landuse",
            filter: ["==", ["get", "class"], "parking"],
            paint: {
              "fill-color": "#d4a45f",
              "fill-opacity": 0.24,
              "fill-outline-color": "#a9793d",
            },
          });
          map.addLayer({
            id: "discover-osm-parking-pois",
            type: "circle",
            source: "openmaptiles",
            "source-layer": "poi",
            filter: ["==", ["get", "class"], "parking"],
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3, 15, 7],
              "circle-color": "#a9793d",
              "circle-stroke-color": "#fffaf0",
              "circle-stroke-width": 1.5,
            },
          });
        }
        loaded = true;
        window.clearTimeout(failureTimer);
        setMapFailed(false);
        setMapReady(true);
        setStatus(
          map.getSource("openmaptiles")
            ? "OpenStreetMap parking features · community mapped, not field verified"
            : "Basemap loaded · OSM parking overlay unavailable in this style",
        );
      } catch {
        window.clearTimeout(failureTimer);
        setMapFailed(true);
        setStatus("The basemap loaded, but the OSM parking overlay could not be added.");
      }
    });

    map.on("error", (event) => {
      if (!loaded && event?.error) {
        window.clearTimeout(failureTimer);
        setMapFailed(true);
        setStatus("Map tiles could not be loaded. Check the connection and retry.");
      }
    });

    return () => {
      window.clearTimeout(failureTimer);
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [libraryReady, retryCount]);

  useEffect(() => {
    const map = mapRef.current;
    const Marker = (window as WindowWithMapLibre).maplibregl?.Marker;
    if (!mapReady || !map || !Marker) return;

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    for (const facility of items) {
      if (
        !Number.isFinite(facility.latitude) ||
        !Number.isFinite(facility.longitude) ||
        facility.latitude < -90 ||
        facility.latitude > 90 ||
        facility.longitude < -180 ||
        facility.longitude > 180
      ) continue;

      const element = document.createElement("button");
      element.type = "button";
      element.className = `discovery-map-marker ${facility.isDemo ? "is-demo" : "is-verified"}${selectedId === facility.id ? " is-selected" : ""}`;
      element.setAttribute("aria-label", `Select ${facility.displayName}`);
      element.title = facility.displayName;
      element.addEventListener("click", () => onSelect(facility.id));

      const marker = new Marker({ element, anchor: "bottom" })
        .setLngLat([facility.longitude, facility.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [items, mapReady, onSelect, selectedId]);

  useEffect(() => {
    if (!mapReady || !selectedId || !focusSelected) return;
    const selected = items.find((item) => item.id === selectedId);
    if (!selected || !Number.isFinite(selected.latitude) || !Number.isFinite(selected.longitude)) return;
    mapRef.current?.flyTo({
      center: [selected.longitude, selected.latitude],
      zoom: 14.5,
      essential: true,
    });
  }, [items, mapReady, selectedId, focusSelected]);

  function retryMap() {
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];
    mapRef.current?.remove();
    mapRef.current = null;
    setMapReady(false);
    setMapFailed(false);
    setStatus("Retrying Nagpur street map…");
    setRetryCount((count) => count + 1);
  }

  function focusNagpur() {
    mapRef.current?.flyTo({ center: NAGPUR, zoom: 11.4, essential: true });
  }

  return (
    <div className="discovery-map-shell">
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
      <div ref={containerRef} className="discovery-map-canvas" role="region" aria-label="Interactive OpenStreetMap-based map centred on Nagpur" />
      {!mapReady && !mapFailed && <div className="discovery-map-loading" role="status"><span className="maplibre-spinner" />{status}</div>}
      {mapFailed && (
        <div className="discovery-map-error" role="alert">
          <strong>Map unavailable</strong>
          <span>{status}</span>
          <button type="button" onClick={retryMap}>Retry map</button>
        </div>
      )}
      <div className="discovery-map-status" aria-live="polite"><span />{status}</div>
      <button className="discovery-map-reset" type="button" onClick={focusNagpur} aria-label="Reset map to Nagpur">⌖</button>
    </div>
  );
}
