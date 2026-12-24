import { getPublicStore } from "../_lib/workflow.js";
import { rankParkingOptions } from "../../../backend/src/recommendations.js";
import {
  createRateLimiter,
  isDemoAccessAllowed,
  recordMetric,
  SECURITY_HEADERS,
} from "../../../backend/src/security.js";
import { parseBbox, parseIncludeDemo, parseLimit, parseLocality, parseRefPoint } from "../../../backend/src/validate.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 180 });

function jsonResponse(body, status = 200, extraHeaders = {}) {
  recordMetric(status);
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extraHeaders },
  });
}

function errorResponse(status, code, message, extraHeaders = {}) {
  return jsonResponse({ error: { code, message } }, status, extraHeaders);
}

export async function GET(request) {
  try {
    const rate = rateLimiter.check(request);
    if (!rate.allowed) {
      return errorResponse(429, "RATE_LIMITED", "Too many requests; please slow down", rate.headers);
    }

    const params = new URL(request.url).searchParams;
    const bbox = parseBbox(params.get("bbox"));
    if (!bbox.ok) return errorResponse(400, bbox.code, bbox.message, rate.headers);
    const limit = parseLimit(params.get("limit"));
    if (!limit.ok) return errorResponse(400, limit.code, limit.message, rate.headers);
    const locality = parseLocality(params.get("locality"));
    if (!locality.ok) return errorResponse(400, locality.code, locality.message, rate.headers);
    const includeDemo = parseIncludeDemo(params.get("includeDemo"));
    const refPoint = parseRefPoint(params.get("refLat"), params.get("refLon"));
    if (!refPoint.ok) return errorResponse(400, refPoint.code, refPoint.message, rate.headers);

    const allowDemo = isDemoAccessAllowed(process.env);
    const store = await getPublicStore();
    const result = store.queryFacilities({
      bbox: bbox.value,
      locality: locality.value,
      limit: limit.value,
      includeDemo: allowDemo ? includeDemo.value : false,
      refPoint: refPoint.value,
    });

    if (params.get("recommend") === "true") {
      const recommendations = rankParkingOptions(result.items, { refPoint: refPoint.value }).map(
        (r) => ({
          facilityId: r.facilityId,
          displayName: r.displayName,
          distanceMeters: r.distanceMeters,
          score: r.score,
          observed: r.observed,
          forecast: r.forecast,
          reasons: r.reasons,
        }),
      );
      return jsonResponse({ ...result, recommendations }, 200, rate.headers);
    }

    return jsonResponse(result, 200, rate.headers);
  } catch (err) {
    if (err?.status === 503) {
      return errorResponse(503, err.code || "DATABASE_UNAVAILABLE", err.message || "Production database is unreachable");
    }
    return errorResponse(500, "INTERNAL", "Internal server error");
  }
}
