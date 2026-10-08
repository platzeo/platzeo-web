import { type NextRequest } from "next/server";
import { restaurantInScope } from "@/lib/account";
import { apiError, readJson } from "@/lib/api-errors";
import { change, recordEvent } from "@/lib/events";
import { archiveImpact, archiveRestaurant } from "@/lib/organisation/archive";
import { authorize } from "@/lib/permissions/authorize";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const NOT_FOUND = "Restaurant nicht gefunden";

/** Who may archive and restore: the organisation's owner, and the platform. */
const PERMISSIONS = ["org.restaurants.create", "platform.restaurants.manage"] as const;

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/platform/restaurants/[id]/archive
 * What archiving this restaurant touches, for the question before it is done:
 * reservations, sign-ups and bookings that lie ahead, the staff who lose
 * their access and the paired devices.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await authorize(PERMISSIONS);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  // A restaurant of another organisation is "not there", like an unknown id.
  const restaurant = await restaurantInScope(ctx, id);
  if (!restaurant) return apiError("NOT_FOUND", { error: NOT_FOUND });

  const [row] = await db
    .select({ status: restaurants.status, archivedAt: restaurants.archivedAt })
    .from(restaurants)
    .where(eq(restaurants.id, restaurant.id))
    .limit(1);
  return Response.json({
    restaurant: { id: restaurant.id, name: restaurant.name },
    archived: row?.status === ARCHIVED_STATUS,
    archivedAt: row?.archivedAt ?? null,
    locked: row?.status === "suspended",
    impact: await archiveImpact(restaurant.id),
  });
}

/**
 * POST /api/platform/restaurants/[id]/archive   { confirm: true }
 * Take the restaurant out of service. Nothing is deleted: it frees its place
 * in the plan, takes no online booking, is read-only for its owners and
 * closed for staff and devices. Reservations that lie ahead stay valid.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await authorize(PERMISSIONS);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const inScope = await restaurantInScope(ctx, id);
  if (!inScope) return apiError("NOT_FOUND", { error: NOT_FOUND });

  const body = await readJson(request);
  if (body instanceof Response) return body;
  // Said out loud, so a stray request cannot take a restaurant offline.
  if (body.confirm !== true) {
    return apiError("MISSING_PARAMETER", {
      error: "Bitte bestätigen Sie, dass das Restaurant archiviert werden soll.",
      errors: { confirm: "Bestätigung fehlt" },
    });
  }

  const platformWide = ctx.orgId === null;
  const result = await archiveRestaurant(inScope.id, {
    // Only the platform may archive a restaurant it has locked itself.
    allowLocked: platformWide,
    inTransaction: async (tx, restaurant, previousStatus) => {
      await recordEvent(
        ctx,
        {
          action: "organisation.restaurant.archived",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: { type: "restaurant", id: restaurant.id, label: restaurant.name },
          changes: change("status", previousStatus, restaurant.status),
          // Staff and devices are closed out, owners become read-only.
          reauthorize: { everyone: true },
        },
        tx,
      );
    },
  });

  if (!result.ok) {
    if (result.reason === "not_found") return apiError("NOT_FOUND", { error: NOT_FOUND });
    if (result.reason === "locked") return apiError("RESTAURANT_LOCKED");
    return apiError("RESTAURANT_IS_ARCHIVED", { error: "Dieses Restaurant ist bereits archiviert." });
  }

  return Response.json({
    id: result.restaurant.id,
    name: result.restaurant.name,
    status: result.restaurant.status,
    archivedAt: result.restaurant.archivedAt,
    // Restaurants that were offline because the plan was full and are back.
    backOnline: result.backOnline,
  });
}
