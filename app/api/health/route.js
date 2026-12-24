import { getPublicStore, getWorkflowHealth } from "../_lib/workflow.js";
import basemapRaw from "../../../backend/data/nagpur.basemap.json" with { type: "json" };
import {
  getOperationalMetrics,
  isCandidatesEndpointEnabled,
  isDemoAccessAllowed,
  recordMetric,
  SECURITY_HEADERS,
} from "../../../backend/src/security.js";
import { getRequiredSigningSecret } from "../../../backend/src/auth.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const allowDemo = isDemoAccessAllowed(process.env);
  const basePayload = {
    service: "parkenexeus-api",
    version: "0.3.0",
    timestamp: new Date().toISOString(),
    candidatesEnabled: isCandidatesEndpointEnabled(),
    demoUiAllowed: allowDemo,
    demoDisabled: !allowDemo,
    signingConfigured: getRequiredSigningSecret(process.env) !== null,
    basemap: {
      license: basemapRaw.metadata?.license ?? "unknown",
      bounds: basemapRaw.metadata?.bounds ?? null,
      featureCount: Array.isArray(basemapRaw.features) ? basemapRaw.features.length : 0,
    },
  };

  try {
    const workflowStore = await getWorkflowHealth();
    if (workflowStore.configured && !workflowStore.reachable) {
      recordMetric(503);
      return Response.json(
        {
          status: "unavailable",
          ...basePayload,
          dataMode: "unavailable",
          workflowStore,
          metrics: getOperationalMetrics(),
        },
        { status: 503, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS } },
      );
    }

    const store = await getPublicStore();
    recordMetric(200);
    return Response.json(
      {
        status: "ok",
        ...basePayload,
        dataMode: store.dataMode(),
        workflowStore,
        metrics: getOperationalMetrics(),
      },
      { headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS } },
    );
  } catch (err) {
    const status = Number.isInteger(err?.status) && err.status === 503 ? 503 : 500;
    recordMetric(status);
    return Response.json(
      {
        error: {
          code: err?.code || (status === 503 ? "DATABASE_UNAVAILABLE" : "INTERNAL"),
          message: status === 503 ? err.message || "Production database is unreachable" : "Internal server error",
        },
      },
      { status, headers: { "Cache-Control": "no-store", ...SECURITY_HEADERS } },
    );
  }
}
