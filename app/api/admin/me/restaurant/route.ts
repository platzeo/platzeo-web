import { authorize, notFound } from "@/lib/permissions/authorize";
import { validationError } from "@/lib/api-errors";
import { accountPermissions, isUuid, listReachableRestaurants } from "@/lib/permissions/access";
import { recordEvent } from "@/lib/events";
import { loadMember } from "@/lib/permissions/team";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { readSelection, writeSelection } from "@/lib/permissions/selection";

/**
 * POST /api/admin/me/restaurant   { restaurantId }
 * Switch the active restaurant (decision R3). Allowed targets: restaurants
 * the caller is a member of, and for organisation owners the restaurants of
 * their organisation. Platform accounts enter a restaurant through
 * POST /api/platform/impersonate instead, which is time-limited.
 */
export async function POST(request: Request) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
  const restaurantId =
    body && typeof body === "object" ? (body as { restaurantId?: unknown }).restaurantId : null;
  if (!isUuid(restaurantId)) {
    return validationError({ restaurantId: "Bitte wählen Sie ein Restaurant." });
  }

  const reachable = await listReachableRestaurants(ctx.user);
  const target = reachable.find((r) => r.id === restaurantId);
  if (!target) {
    // Same answer for "does not exist" and "not yours".
    return notFound("Restaurant nicht gefunden");
  }

  // Read before the selection is written: was the restaurant open already?
  const { selectedRestaurantId: before } = await readSelection(ctx.user.id);
  await writeSelection(ctx.user.id, restaurantId);

  // An organisation owner who opens a restaurant through the organisation
  // (not as a member of its team) leaves the same entry as platform staff
  // entering it: the team sees in its activity log who came in from above.
  // Recorded when the restaurant changes, not when the open one is chosen again.
  if (
    target.via === "organisation" &&
    before !== restaurantId &&
    accountPermissions(ctx.user).has("org.restaurants.enter") &&
    // A member of the team is no visitor: switching between one's own
    // restaurants is not an entry.
    !(await loadMember(restaurantId, ctx.user.id))
  ) {
    await recordEvent({ user: ctx.user, via: "organisation" }, {
      action: "access.entered",
      restaurantId: target.id,
      organisationId: ctx.user.orgId,
      entity: { type: "restaurant", id: target.id, label: target.name },
      summary: `Restaurant geöffnet als Organisationsinhaber: ${target.name}`,
      meta: { mode: "organisation" },
    });
  }

  // The cookie written above is not visible to this request, so build the
  // answer for the new restaurant explicitly.
  const overview = await loadAccessOverview({ selectedRestaurantId: restaurantId });
  return Response.json(overview, { headers: { "Cache-Control": "no-store" } });
}
