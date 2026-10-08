import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid, loadRestaurantSummary } from "@/lib/permissions/access";
import { recordAccessEvent } from "@/lib/permissions/audit";
import { writePlatformEntry, writeSelection } from "@/lib/permissions/selection";

/**
 * POST /api/platform/impersonate   { restaurantId }
 * Enter a restaurant's admin from the platform area.
 *
 *  - Platform admin: full rights in that restaurant (billing read-only),
 *    for four hours. `mode: "admin"`.
 *  - Platform support: read-only, for four hours. `mode: "support"`.
 *  - Organisation owner: a restaurant of the own organisation, with owner
 *    rights and no time limit; this is their own business. `mode: "organisation"`.
 *
 * The restaurant must exist. For an organisation owner a restaurant outside
 * the organisation is answered like one that does not exist.
 */
export async function POST(request: Request) {
  const ctx = await authorize([
    "platform.impersonate",
    "platform.support.enter",
    "org.restaurants.enter",
  ]);
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
  const restaurantId =
    body && typeof body === "object" ? (body as { restaurantId?: unknown }).restaurantId : null;
  if (!isUuid(restaurantId)) {
    return Response.json({ error: "restaurantId fehlt oder ist ungültig" }, { status: 400 });
  }

  const restaurant = await loadRestaurantSummary(restaurantId);
  if (!restaurant) return notFound("Restaurant nicht gefunden");

  const platformMode = ctx.can("platform.impersonate")
    ? "admin"
    : ctx.can("platform.support.enter")
      ? "support"
      : null;

  if (!platformMode) {
    // Organisation owner: only inside the own organisation.
    if (!ctx.orgId || restaurant.orgId !== ctx.orgId) return notFound("Restaurant nicht gefunden");
    await writeSelection(ctx.user.id, restaurant.id);
    return Response.json({
      ok: true,
      mode: "organisation",
      restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
      expiresAt: null,
    });
  }

  const entry = await writePlatformEntry(ctx.user.id, restaurant.id, platformMode);
  if (!entry) {
    console.error("[impersonate] AUTH_SECRET is not set; cannot sign a platform entry");
    return Response.json(
      { error: "Der Zugang konnte nicht geöffnet werden." },
      { status: 500 },
    );
  }
  recordAccessEvent({
    action: "platform.enter",
    actorUserId: ctx.user.id,
    restaurantId: restaurant.id,
    detail: { mode: platformMode, expiresAt: entry.expiresAt.toISOString() },
  });

  return Response.json({
    ok: true,
    mode: platformMode,
    restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
    expiresAt: entry.expiresAt.toISOString(),
  });
}
