import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import {
  LOCK_REASON_MAX,
  LOCK_REASON_MIN,
  loadLockInfo,
  lockRestaurant,
  unlockRestaurant,
} from "@/lib/platform/lock";

const NOT_FOUND = "Restaurant nicht gefunden";

/**
 * PATCH /api/platform/restaurants/[id]/status
 * The platform's lock on a restaurant.
 *
 *   { status: "suspended", reason }   lock it; the reason is shown to the owner
 *   { status: "active", reason? }     lift the lock
 *
 * Nothing else is set here. Lifting a lock gives the restaurant back the
 * status it had before: one that was still being set up returns to setup
 * and goes live through the first-steps guide (lib/organisation/setup.ts),
 * like every other restaurant. Into and out of the archive lead the archive
 * and restore routes.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.restaurants.suspend");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: NOT_FOUND });
  const body = await readJson(request);
  if (body instanceof Response) return body;

  if (body.status !== "suspended" && body.status !== "active") {
    return validationError({
      status:
        "Hier lässt sich ein Restaurant nur sperren oder wieder freigeben. In Betrieb geht es über die ersten Schritte im Restaurant, ins Archiv über „Archivieren“.",
    });
  }
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== "string") {
    return validationError({ reason: "Bitte geben Sie den Grund als Text an." });
  }
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length > LOCK_REASON_MAX) {
    return validationError({ reason: `Der Grund darf höchstens ${LOCK_REASON_MAX} Zeichen lang sein.` });
  }
  // The owner reads the reason on the page that replaces the admin.
  if (body.status === "suspended" && reason.length < LOCK_REASON_MIN) {
    return validationError({
      reason: "Bitte geben Sie einen Grund an. Die Inhaberin oder der Inhaber liest ihn auf der Sperrseite.",
    });
  }

  // Both record the activity entry themselves (lib/platform/lock.ts).
  const result =
    body.status === "suspended"
      ? await lockRestaurant({ by: ctx, restaurantId: id, reason })
      : await unlockRestaurant({ by: ctx, restaurantId: id, note: reason || null });

  if (!result.ok) {
    // Leaving the archive takes a place in the plan again; that is what
    // POST /api/platform/restaurants/[id]/restore checks.
    if (result.reason === "archived") return apiError("RESTAURANT_IS_ARCHIVED");
    return apiError("NOT_FOUND", { error: NOT_FOUND });
  }

  const lock = result.restaurant.status === "suspended" ? await loadLockInfo(result.restaurant.id) : null;
  return Response.json({
    ...result.restaurant,
    lockReason: lock?.reason ?? null,
    lockedAt: lock?.lockedAt.toISOString() ?? null,
  });
}
