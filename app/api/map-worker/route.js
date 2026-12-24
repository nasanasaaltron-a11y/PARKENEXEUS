import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SECURITY_HEADERS } from "../../../backend/src/security.js";

export const runtime = "nodejs";
export const dynamic = "force-static";

const workerPath = join(
  process.cwd(),
  "node_modules",
  "maplibre-gl",
  "dist",
  "maplibre-gl-worker.mjs",
);
const workerSource = readFileSync(workerPath, "utf8");

export async function GET() {
  return new Response(workerSource, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
      ...SECURITY_HEADERS,
    },
  });
}
