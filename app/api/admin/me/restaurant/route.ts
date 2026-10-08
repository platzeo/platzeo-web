import { authorize, notFound } from "@/lib/permissions/authorize";
import { validationError } from "@/lib/api-errors";
import { isUuid, listReachableRestaurants } from "@/lib/permissions/access";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { writeSelection } from "@/lib/permissions/selection";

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
  if (!reachable.some((r) => r.id === restaurantId)) {
    // Same answer for "does not exist" and "not yours".
    return notFound("Restaurant nicht gefunden");
  }

  await writeSelection(ctx.user.id, restaurantId);

  // The cookie written above is not visible to this request, so build the
  // answer for the new restaurant explicitly.
  const overview = await loadAccessOverview({ selectedRestaurantId: restaurantId });
  return Response.json(overview, { headers: { "Cache-Control": "no-store" } });
}
