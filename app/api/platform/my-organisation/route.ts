import { authorize, forbidden, notFound } from "@/lib/permissions/authorize";
import { loadOrganisationOverview } from "@/lib/organisation/overview";

/**
 * GET /api/platform/my-organisation
 * The caller's own organisation: its locations with today's numbers, plan
 * and quota, and (with org.users.read) who works where. There is no id in
 * the request on purpose: the organisation is always the caller's.
 */
export async function GET() {
  const ctx = await authorize("org.read");
  if (ctx instanceof Response) return ctx;
  // An organisation permission always comes with the caller's organisation.
  if (!ctx.orgId) return forbidden("org.read");

  const overview = await loadOrganisationOverview(ctx.orgId, {
    staff: ctx.can("org.users.read"),
  });
  if (!overview) return notFound("Organisation nicht gefunden");

  return Response.json(overview, { headers: { "Cache-Control": "no-store" } });
}
