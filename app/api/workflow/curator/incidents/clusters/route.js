import { createRateLimiter } from "../../../../../../backend/src/security.js";
import {
  beginIncidentRequest,
  getIncidentService,
  incidentErrorResponse,
  incidentJson,
} from "../../../../_lib/incidents.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

export async function GET(request) {
  try {
    const gate = await beginIncidentRequest(request, rateLimiter, ["curator"]);
    if (gate.response) return gate.response;
    const rawMin = new URL(request.url).searchParams.get("minReports");
    const clusters = await getIncidentService().listClusters(gate.actor, {
      minReports: rawMin === null ? undefined : Number(rawMin),
    });
    return incidentJson(
      {
        clusters,
        minimumReports: getIncidentService().clusterMinReports,
        freshnessWindowMinutes: getIncidentService().freshnessWindowMinutes,
      },
      200,
      gate.headers,
    );
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
