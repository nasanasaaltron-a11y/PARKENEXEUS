import { createRateLimiter } from "../../../../backend/src/security.js";
import {
  beginIncidentRequest,
  getIncidentService,
  incidentErrorResponse,
  incidentJson,
  nonceFromRequest,
  readJsonBody,
} from "../../_lib/incidents.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

export async function GET(request) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, [
      "operator",
      "admin",
      "curator",
    ]);
    if (gate.response) return gate.response;
    const status = new URL(request.url).searchParams.get("status");
    const incidents = await getIncidentService().listIncidents(gate.actor, { status });
    return incidentJson({ actor: gate.actor, incidents }, 200, gate.headers);
  } catch (err) {
    return incidentErrorResponse(err);
  }
}

export async function POST(request) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, ["operator", "admin"]);
    if (gate.response) return gate.response;
    const body = await readJsonBody(request);
    if (!body.ok) {
      return incidentJson(
        { error: { code: "INVALID_REQUEST", message: "Invalid JSON body" } },
        400,
        gate.headers,
      );
    }
    const incident = await getIncidentService().submitIncident(
      gate.actor,
      body.value,
      nonceFromRequest(request),
    );
    return incidentJson({ incident }, 201, gate.headers);
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
