import { authorize } from "@/lib/permissions/authorize";
import {
  listRestaurantAudit,
  listRestaurantAuditPeople,
  parseAuditFilter,
} from "@/lib/events/audit-query";

/**
 * GET /api/admin/audit?area=&person=&from=&to=&q=&cursor=&limit=&people=1
 *
 * The audit log of the active restaurant, newest first. Read-only: entries
 * are written by the event pipeline (lib/events) and nothing changes or
 * deletes them except the retention job.
 *
 * `people=1` adds the list for the "person" filter (asked once per page load).
 */
export async function GET(request: Request) {
  const ctx = await authorize("audit.read");
  if (ctx instanceof Response) return ctx;

  const params = new URL(request.url).searchParams;
  const filter = parseAuditFilter(params);
  const [page, people] = await Promise.all([
    listRestaurantAudit({ restaurantId: ctx.restaurantId, organisationId: ctx.organisationId }, filter),
    params.get("people") === "1" ? listRestaurantAuditPeople(ctx.restaurantId) : Promise.resolve(undefined),
  ]);
  return Response.json(
    { ...page, ...(people ? { people } : {}) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
