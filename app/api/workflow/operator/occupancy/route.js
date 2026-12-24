import { authenticateRequest } from "../../../../../backend/src/auth.js";
import {
  buildOccupancyForecast,
  resolveOccupancyModelMetadata,
} from "../../../../../backend/src/occupancy-ml.js";
import { createRateLimiter, recordMetric, SECURITY_HEADERS } from "../../../../../backend/src/security.js";
import { getRepository, getWorkflowService, getWorkflowStatus } from "../../../_lib/workflow.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 120 });

function json(body, status = 200, extraHeaders = {}) {
  recordMetric(status);
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extraHeaders },
  });
}

export async function GET(request) {
  try {
    const rate = rateLimiter.check(request);
    if (!rate.allowed) return json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429, rate.headers);

    const repo = getRepository();
    if (!repo) {
      const wf = getWorkflowStatus();
      return json(
        { error: { code: "PRODUCTION_DB_NOT_CONFIGURED", message: wf.reason || "Production database is not configured" } },
        503,
        rate.headers,
      );
    }

    const auth = await authenticateRequest(request, repo, ["operator", "admin"]);
    if (!auth.ok) return json({ error: { code: auth.code, message: auth.message } }, auth.status, rate.headers);

    const facilityId = new URL(request.url).searchParams.get("facilityId");
    const orgData = await getWorkflowService().listOrgSubmissions(auth.actor);
    const observations = (orgData.occupancy ?? []).filter(
      (row) => !facilityId || row.facilityId === facilityId,
    );
    const forecast = buildOccupancyForecast({
      observations,
      nowMs: Date.now(),
      modelMetadata: resolveOccupancyModelMetadata(process.env),
    });
    return json({ forecast }, 200, rate.headers);
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    const code = err?.code || "INTERNAL";
    const message = status >= 500 && status !== 503 ? "Internal server error" : err.message;
    return json({ error: { code, message } }, status);
  }
}

export async function POST(request) {  try {
    const rate = rateLimiter.check(request);
    if (!rate.allowed) return json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429, rate.headers);

    const repo = getRepository();
    if (!repo) {
      const wf = getWorkflowStatus();
      return json(
        {
          error: {
            code: "PRODUCTION_DB_NOT_CONFIGURED",
            message: wf.reason || "Production database is not configured",
          },
        },
        503,
        rate.headers,
      );
    }

    const auth = await authenticateRequest(request, repo, ["operator", "admin"]);
    if (!auth.ok) return json({ error: { code: auth.code, message: auth.message } }, auth.status, rate.headers);

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: { code: "INVALID_REQUEST", message: "Invalid JSON body" } }, 400, rate.headers);
    }

    const nonce = request.headers.get("idempotency-key") || request.headers.get("x-request-nonce");
    const observation = await getWorkflowService().recordAggregateOccupancy(auth.actor, payload, nonce);
    return json({ observation }, 201, rate.headers);
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    const code = err?.code || "INTERNAL";
    const message = status >= 500 && status !== 503 ? "Internal server error" : err.message;
    return json({ error: { code, message } }, status);
  }
}
