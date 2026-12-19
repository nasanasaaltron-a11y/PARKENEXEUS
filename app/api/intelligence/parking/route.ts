import { NextResponse } from "next/server";

export const revalidate = 21600;
export const maxDuration = 10;

const NAGPUR_BBOX = { south: 21.02, west: 78.98, north: 21.27, east: 79.22 };

type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

export async function GET() {
  const query = `[out:json][timeout:20];(node["amenity"="parking"](${NAGPUR_BBOX.south},${NAGPUR_BBOX.west},${NAGPUR_BBOX.north},${NAGPUR_BBOX.east});way["amenity"="parking"](${NAGPUR_BBOX.south},${NAGPUR_BBOX.west},${NAGPUR_BBOX.north},${NAGPUR_BBOX.east});relation["amenity"="parking"](${NAGPUR_BBOX.south},${NAGPUR_BBOX.west},${NAGPUR_BBOX.north},${NAGPUR_BBOX.east}););out center tags;`;
  try {
    const endpoints = [
      "https://overpass.private.coffee/api/interpreter",
      "https://overpass-api.de/api/interpreter",
    ];
    let payload: { elements?: OverpassElement[] } | null = null;
    for (const endpoint of endpoints) {
      try {
        const upstream = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "PARKENEXEUS/0.1 (Nagpur urban parking research)" },
          body: new URLSearchParams({ data: query }),
          cache: "no-store",
          signal: AbortSignal.timeout(4000),
        });
        if (!upstream.ok) continue;
        payload = await upstream.json() as { elements?: OverpassElement[] };
        break;
      } catch {
        continue;
      }
    }
    if (!payload) {
      return NextResponse.json({ error: "OpenStreetMap parking source is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
    }
    const features = (payload.elements ?? []).flatMap((element) => {
      const latitude = element.lat ?? element.center?.lat;
      const longitude = element.lon ?? element.center?.lon;
      if (typeof latitude !== "number" || typeof longitude !== "number") return [];
      const tags = element.tags ?? {};
      return [{
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [longitude, latitude] as [number, number] },
        properties: {
          id: `${element.type}/${element.id}`,
          name: tags.name ?? "Unnamed mapped parking",
          access: tags.access ?? "Not specified",
          fee: tags.fee ?? "Not specified",
          capacity: tags.capacity ?? "Not specified",
          source: "OpenStreetMap",
        },
      }];
    });
    return NextResponse.json({
      data: { type: "FeatureCollection", features },
      meta: {
        source: "OpenStreetMap via Overpass API",
        attribution: "© OpenStreetMap contributors",
        count: features.length,
        fetchedAt: new Date().toISOString(),
        verification: "Community-mapped records. Not field-verified, not operator-authorized, and not confirmation of legal parking availability.",
        boundingBox: NAGPUR_BBOX,
      },
    }, { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400" } });
  } catch {
    return NextResponse.json({ error: "Unable to retrieve OpenStreetMap parking records right now." }, { status: 503, headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
  }
}
