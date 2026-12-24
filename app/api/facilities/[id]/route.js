import { getPublicStore } from "../../_lib/workflow.js";
import { createRateLimiter, recordMetric, SECURITY_HEADERS } from "../../../../backend/src/security.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 180 });

export async function GET(request, context) {
  try {
    const rate = rateLimiter.check(request);
    if (!rate.allowed) {
      recordMetric(429);
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests; please slow down" } },
        { status: 429, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
      );
    }

    const { id: rawId } = await context.params;
    let id = rawId;
    if (typeof rawId === "string" && rawId.includes("%")) {
      try {
        id = decodeURIComponent(rawId);
      } catch {
        recordMetric(404);
        return Response.json(
          { error: { code: "NOT_FOUND", message: "Facility not found" } },
          { status: 404, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
        );
      }
    }

    const store = await getPublicStore();
    const facility = store.getFacility(id);
    if (!facility) {
      recordMetric(404);
      return Response.json(
        { error: { code: "NOT_FOUND", message: "Facility not found" } },
        { status: 404, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
      );
    }
    recordMetric(200);
    return Response.json(facility, {
      headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers },
    });
  } catch (err) {
    const status = err?.status === 503 ? 503 : 500;
    recordMetric(status);
    return Response.json(
      {
        error: {
          code: status === 503 ? err.code || "DATABASE_UNAVAILABLE" : "INTERNAL",
          message: status === 503 ? err.message || "Production database is unreachable" : "Internal server error",
        },
      },
      { status, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS } },
    );
  }
}
