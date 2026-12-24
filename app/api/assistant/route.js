import { getPublicStore } from "../_lib/workflow.js";
import { answerGroundedQuery } from "../../../backend/src/assistant.js";
import { createRateLimiter, recordMetric, SECURITY_HEADERS } from "../../../backend/src/security.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

export async function POST(request) {
  try {
    const rate = rateLimiter.check(request);
    if (!rate.allowed) {
      recordMetric(429);
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests; please slow down" } },
        { status: 429, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
      );
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      recordMetric(400);
      return Response.json(
        { error: { code: "INVALID_REQUEST", message: "Request body must be valid JSON" } },
        { status: 400, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
      );
    }

    const store = await getPublicStore();
    const result = answerGroundedQuery(payload?.question, store, { includeDemo: false });
    if (!result.ok) {
      recordMetric(400);
      return Response.json(
        { error: { code: result.code, message: result.message } },
        { status: 400, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...rate.headers } },
      );
    }

    recordMetric(200);
    return Response.json(result, {
      status: 200,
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
