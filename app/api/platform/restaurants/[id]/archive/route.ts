import { type NextRequest } from "next/server";
import { restaurantInScope } from "@/lib/account";
import { apiError, readJson } from "@/lib/api-errors";
import { change, recordEvent } from "@/lib/events";
import { archiveImpact, archiveRestaurant } from "@/lib/organisation/archive";
import { causeOf } from "@/lib/billing/status-log";
import {
  announceCancelledAhead,
  cancelBookingsAhead,
  type CancelAheadReport,
  type CancelledAhead,
} from "@/lib/organisation/archive-cancel";
import { authorize } from "@/lib/permissions/authorize";
import { announceClosed, closeWaitlists, type WaitlistEntry } from "@/lib/waitlist";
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
 * POST /api/platform/restaurants/[id]/archive   { confirm: true, cancelAhead?: boolean }
 * Take the restaurant out of service. Nothing is deleted: it frees its place
 * in the plan, takes no online booking and can only be looked at, except
 * that its team can still confirm, change and cancel the bookings it has.
 *
 * The waitlists close: an offer nobody has accepted ends, and the guests are
 * told.
 *
 * What lies ahead (reservations, event sign-ups, activity bookings):
 *  - without `cancelAhead` it stays valid; the guests are reminded as usual
 *    and the team looks after the bookings;
 *  - with `cancelAhead: true` all of it is cancelled in the same step and
 *    every guest with an address gets the usual cancellation mail
 *    (lib/organisation/archive-cancel.ts). The answer says how many in
 *    `cancelled`.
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

  if (body.cancelAhead !== undefined && typeof body.cancelAhead !== "boolean") {
    return apiError("VALIDATION_FAILED", {
      error: "Bitte geben Sie an, ob die Buchungen, die noch vor dem Restaurant liegen, abgesagt werden sollen.",
      errors: { cancelAhead: "Ja oder nein" },
    });
  }
  const cancelAhead = body.cancelAhead === true;

  const platformWide = ctx.orgId === null;
  // Filled inside the transaction, announced after it.
  const ahead: { cancelled: CancelledAhead | null; waited: WaitlistEntry[] } = { cancelled: null, waited: [] };
  const result = await archiveRestaurant(inScope.id, {
    cause: causeOf(ctx),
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
          ...(cancelAhead ? { meta: { cancelAhead: true } } : {}),
          // Everybody's permissions shrink to reading and looking after
          // the bookings that exist.
          reauthorize: { everyone: true },
        },
        tx,
      );
      ahead.waited = await closeWaitlists(tx, restaurant.id, ctx);
      if (cancelAhead) ahead.cancelled = await cancelBookingsAhead(tx, ctx, restaurant);
    },
  });

  if (!result.ok) {
    if (result.reason === "not_found") return apiError("NOT_FOUND", { error: NOT_FOUND });
    if (result.reason === "locked") return apiError("RESTAURANT_LOCKED");
    return apiError("RESTAURANT_IS_ARCHIVED", { error: "Dieses Restaurant ist bereits archiviert." });
  }

  // After the commit: nobody is told about a cancellation that did not happen.
  announceClosed(ahead.waited);
  const cancelled: CancelAheadReport | null = ahead.cancelled
    ? announceCancelledAhead(result.restaurant, ahead.cancelled)
    : null;

  return Response.json({
    id: result.restaurant.id,
    name: result.restaurant.name,
    status: result.restaurant.status,
    archivedAt: result.restaurant.archivedAt,
    // Restaurants that were offline because the plan was full and are back.
    backOnline: result.backOnline,
    // null: the bookings that lie ahead were kept.
    cancelled,
  });
}
