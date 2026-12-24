import { createRateLimiter } from "../../../../../backend/src/security.js";
import {
  beginIncidentRequest,
  getIncidentService,
  incidentErrorResponse,
  incidentJson,
} from "../../../_lib/incidents.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

export async function GET(request, { params }) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, [
      "operator",
      "admin",
      "curator",
    ]);
    if (gate.response) return gate.response;
    const { reportId } = await params;
    const incident = await getIncidentService().getIncident(gate.actor, reportId);
    return incidentJson({ incident }, 200, gate.headers);
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
