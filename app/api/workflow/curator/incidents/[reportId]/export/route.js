import { createRateLimiter } from "../../../../../../../backend/src/security.js";
import {
  beginIncidentRequest,
  getIncidentService,
  incidentErrorResponse,
  incidentJson,
  nonceFromRequest,
  readJsonBody,
} from "../../../../../_lib/incidents.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });

export async function POST(request, { params }) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, ["curator"]);
    if (gate.response) return gate.response;
    const body = await readJsonBody(request);
    if (!body.ok) {
      return incidentJson(
        { error: { code: "INVALID_REQUEST", message: "Invalid JSON body" } },
        400,
        gate.headers,
      );
    }
    const { reportId } = await params;
    const draft = await getIncidentService().exportDraft(gate.actor, reportId, {
      includeExternalMapLink: body.value?.includeExternalMapLink === true,
      nonce: nonceFromRequest(request),
    });
    return incidentJson({ draft }, 200, gate.headers);
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
