import candidateCatalog from "../../../backend/data/candidates.nagpur.json" with { type: "json" };
import { createCandidateStore } from "../../../backend/src/candidates.js";
import {
  createRateLimiter,
  isCandidatesEndpointEnabled,
  recordMetric,
  SECURITY_HEADERS,
} from "../../../backend/src/security.js";
import { parseBbox, parseLimit, parseLocality, parseRefPoint } from "../../../backend/src/validate.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const candidateStore = createCandidateStore(candidateCatalog);
const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 120 });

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
    if (!isCandidatesEndpointEnabled()) {
      return errorResponse(
        403,
        "CANDIDATES_DISABLED",
        "Research candidate catalog is disabled in production",
      );
    }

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
    const refPoint = parseRefPoint(params.get("refLat"), params.get("refLon"));
    if (!refPoint.ok) return errorResponse(400, refPoint.code, refPoint.message, rate.headers);

    const result = candidateStore.queryCandidates({
      bbox: bbox.value,
      locality: locality.value,
      limit: limit.value,
      refPoint: refPoint.value,
    });
    return jsonResponse(result, 200, rate.headers);
  } catch {
    return errorResponse(500, "INTERNAL", "Internal server error");
  }
}
