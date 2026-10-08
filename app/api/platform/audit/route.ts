import { authorize } from "@/lib/permissions/authorize";
import {
  isUuid,
  listPlatformAudit,
  listPlatformAuditTargets,
  parseAuditFilter,
} from "@/lib/events/audit-query";

/**
 * GET /api/platform/audit?restaurant=&organisation=&area=&person=&from=&to=&q=&cursor=&limit=&targets=1
 *
 * The audit log of every restaurant and organisation, for platform staff.
 * `targets=1` adds the restaurants and organisations for the filter.
 */
export async function GET(request: Request) {
  const ctx = await authorize("platform.audit.read");
  if (ctx instanceof Response) return ctx;

  const params = new URL(request.url).searchParams;
  const filter = parseAuditFilter(params);
  const restaurant = params.get("restaurant");
  const organisation = params.get("organisation");
  const [page, targets] = await Promise.all([
    listPlatformAudit(
      {
        restaurantId: isUuid(restaurant) ? restaurant : null,
        organisationId: isUuid(organisation) ? organisation : null,
      },
      filter,
    ),
    params.get("targets") === "1" ? listPlatformAuditTargets() : Promise.resolve(undefined),
  ]);
  return Response.json(
    { ...page, ...(targets ? { targets } : {}) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
