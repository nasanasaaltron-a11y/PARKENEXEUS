import { store } from "../../_lib/store.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request, context) {
  const { id } = await context.params;
  const facility = store.getFacility(id);
  if (!facility) return Response.json({ error: { code: "NOT_FOUND", message: "Facility not found" } }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json(facility, { headers: { "Cache-Control": "no-store" } });
}
