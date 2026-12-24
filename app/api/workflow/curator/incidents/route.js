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

export async function GET(request) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, ["curator"]);
    if (gate.response) return gate.response;
    const incidents = await getIncidentService().listReviewQueue(gate.actor);
    return incidentJson({ incidents }, 200, gate.headers);
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
