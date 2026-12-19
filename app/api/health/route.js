import { store } from "../_lib/store.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    status: "ok",
    service: "parkenexeus-api",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
    dataMode: store.dataMode(),
  }, { headers: { "Cache-Control": "no-store" } });
}
