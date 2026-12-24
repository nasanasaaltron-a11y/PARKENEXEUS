import { createRateLimiter, SECURITY_HEADERS } from "../../../../../../../backend/src/security.js";
import {
  beginIncidentRequest,
  getIncidentService,
  incidentErrorResponse,
} from "../../../../../_lib/incidents.js";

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

    const { reportId, photoId } = await params;
    const variant = new URL(request.url).searchParams.get("variant") ?? "original";
    const photo = await getIncidentService().readPhoto(
      gate.actor,
      reportId,
      photoId,
      variant,
    );

    return new Response(photo.bytes, {
      status: 200,
      headers: {
        "Content-Type": photo.contentType,
        "Cache-Control": "no-store, private",
        "Content-Disposition": "inline",
        ...SECURITY_HEADERS,
        ...gate.headers,
      },
    });
  } catch (err) {
    return incidentErrorResponse(err);
  }
}
