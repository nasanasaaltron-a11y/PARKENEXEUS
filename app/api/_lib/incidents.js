import { authenticateRequest } from "../../../backend/src/auth.js";
import { createIncidentService } from "../../../backend/src/incident-service.js";
import { createEvidenceStorage } from "../../../backend/src/private-storage.js";
import { recordMetric, SECURITY_HEADERS } from "../../../backend/src/security.js";
import { getRepository } from "./workflow.js";

const storage = createEvidenceStorage({ env: process.env });

const incidentService = createIncidentService({
  repo: getRepository(),
  storage,
  freshnessWindowMinutes: process.env.PARKENEXEUS_FRESHNESS_WINDOW_MINUTES,
  clusterMinReports: process.env.PARKENEXEUS_CLUSTER_MIN_REPORTS,
});

export function getIncidentService() {
  return incidentService;
}

export function getIncidentStorage() {
  return storage;
}

export function incidentJson(body, status = 200, extraHeaders = {}) {
  recordMetric(status);
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extraHeaders },
  });
}

export function incidentErrorResponse(err, extraHeaders = {}) {
  const status = Number.isInteger(err?.status) ? err.status : 500;
  const code = err?.code || "INTERNAL";
  const message = status >= 500 && status !== 503 ? "Internal server error" : err?.message;
  return incidentJson({ error: { code, message } }, status, extraHeaders);
}

/**
 * Rate limit + repository + bearer auth in one place, mirroring the existing
 * workflow route structure. Returns either { response } or { actor, headers }.
 */
export async function beginIncidentRequest(request, rateLimiter, allowedRoles) {
  const rate = rateLimiter.check(request);
  if (!rate.allowed) {
    return {
      response: incidentJson(
        { error: { code: "RATE_LIMITED", message: "Too many requests" } },
        429,
        rate.headers,
      ),
    };
  }
  const repo = getRepository();
  if (!repo) {
    return {
      response: incidentJson(
        {
          error: {
            code: "PRODUCTION_DB_NOT_CONFIGURED",
            message: "Production database is not configured",
          },
        },
        503,
        rate.headers,
      ),
    };
  }
  const auth = await authenticateRequest(request, repo, allowedRoles);
  if (!auth.ok) {
    return {
      response: incidentJson(
        { error: { code: auth.code, message: auth.message } },
        auth.status,
        rate.headers,
      ),
    };
  }
  return { actor: auth.actor, headers: rate.headers };
}

export function nonceFromRequest(request) {
  return request.headers.get("idempotency-key") || request.headers.get("x-request-nonce");
}

export async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false };
  }
}
