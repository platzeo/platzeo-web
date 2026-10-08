import { authorize } from "@/lib/permissions/authorize";
import { loadRestaurantSummary } from "@/lib/permissions/access";
import { recordEvent } from "@/lib/events";
import { clearPlatformEntry, readSelection } from "@/lib/permissions/selection";

/**
 * POST /api/platform/impersonate/clear
 * Leave the restaurant that was entered from the platform area. The active
 * restaurant falls back to the caller's own default.
 */
export async function POST() {
  const ctx = await authorize([
    "platform.impersonate",
    "platform.support.enter",
    "org.restaurants.enter",
  ]);
  if (ctx instanceof Response) return ctx;

  const { entry, selectedRestaurantId } = await readSelection(ctx.user.id);
  await clearPlatformEntry();
  // The restaurant that was left: the one entered from the platform, or for an
  // organisation owner the one that was selected.
  const leftId = entry?.restaurantId ?? selectedRestaurantId;
  const restaurant = leftId ? await loadRestaurantSummary(leftId).catch(() => null) : null;
  // The selection cookie is not signed: an organisation owner's entry is only
  // written for a restaurant of the own organisation.
  if (restaurant && (ctx.orgId === null || restaurant.orgId === ctx.orgId)) {
    await recordEvent(ctx, {
      action: "access.left",
      restaurantId: restaurant.id,
      organisationId: restaurant.orgId,
      entity: { type: "restaurant", id: restaurant.id, label: restaurant.name },
      ...(entry ? { meta: { mode: entry.mode } } : ctx.orgId ? { meta: { mode: "organisation" } } : {}),
    });
  }
  return Response.json({ ok: true });
}
