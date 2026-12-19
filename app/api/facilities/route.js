import { store } from "../_lib/store.js";
import { parseBbox, parseIncludeDemo, parseLimit, parseLocality } from "../../../backend/src/validate.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(status, code, message) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const bbox = parseBbox(params.get("bbox"));
  if (!bbox.ok) return errorResponse(400, bbox.code, bbox.message);
  const limit = parseLimit(params.get("limit"));
  if (!limit.ok) return errorResponse(400, limit.code, limit.message);
  const locality = parseLocality(params.get("locality"));
  if (!locality.ok) return errorResponse(400, locality.code, locality.message);
  const includeDemo = parseIncludeDemo(params.get("includeDemo"));
  const result = store.queryFacilities({ bbox: bbox.value, locality: locality.value, limit: limit.value, includeDemo: includeDemo.value });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
