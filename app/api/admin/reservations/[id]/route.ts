import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables,
  waitlistEntries,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize, forbidden, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";
import { reservationAnswer, reservationFields } from "@/lib/reservation-answer";
import { statusMoments } from "@/lib/reservation-moments";
import { queueMailForChange, type GuestNotified } from "@/lib/events/mail/guest-queue";
import { dispatchReservationChange } from "@/lib/webhooks";
import { recordEvent } from "@/lib/events";
import { changeReservation, type Reservation, type ReservationPatch } from "@/lib/reservation-change";
import { MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { isDateStr } from "@/lib/dates";
import {
  RESERVATION_STATUSES,
  RESERVATION_STATUS_LABEL,
  reservationStatusLabel,
} from "@/lib/reservation-status";
import { cancelledRequestKind } from "@/lib/reservation-declined";
import { openChangeRequests } from "@/lib/guest-change";
import { endOffer } from "@/lib/waitlist";
import { mayMoveMoney } from "@/lib/payments/staff";
import { withPayments } from "@/lib/payments/summary";

const RESERVATION_NOT_FOUND = "Reservierung nicht gefunden";

/**
 * Outside the day plan a reservation is answered like a missing one. A party
 * that is still seated is part of the present, whatever its date: whoever
 * works the floor can complete it, also the morning after (lib/seated-now.ts).
 */
const isVisible = (ctx: RestaurantContext, row: Pick<Reservation, "status" | "date">) =>
  row.status === "seated" || canSeeReservationDate(ctx, row.date);

/** The reservation as GET sends it; null when it is not there for this person. */
async function loadForAnswer(ctx: RestaurantContext, id: string) {
  const { restaurantId } = ctx;
  const [row] = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tables,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tables, eq(reservations.tableId, tables.id))
    .where(
      and(
        eq(reservations.id, id),
        eq(reservations.restaurantId, restaurantId),
      ),
    )
    .limit(1);

  if (!row || !isVisible(ctx, row.reservation)) return null;

  // A cancelled reservation that never was more than a request: declined by
  // the restaurant, or withdrawn by the guest or by expiry.
  const requestKind =
    row.reservation.status === "cancelled" ? await cancelledRequestKind(restaurantId, row.reservation.id) : null;
  const [{ payment }] = await withPayments([{ id }]);
  return {
    ...(await reservationAnswer(ctx, row.reservation, row.guest)),
    declined: requestKind === "declined",
    withdrawn: requestKind === "withdrawn",
    changeRequest: (await openChangeRequests([row.reservation.id])).get(row.reservation.id) ?? null,
    payment,
    table: row.table,
  };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(RESERVATION_NOT_FOUND);

  const answer = await loadForAnswer(ctx, id);
  return answer ? Response.json(answer) : notFound(RESERVATION_NOT_FOUND);
}

// The statuses and which may follow which: lib/reservation-status.ts, the
// one list the admin's drawer follows as well.

const patchSchema = z
  .object({
    status: z.enum(RESERVATION_STATUSES).optional(),
    tableId: z.string().uuid().nullable().optional(),
    /** With `tableId`: every table of a combination, `tableId` included. */
    combinedTableIds: z.array(z.string().uuid()).max(8).optional(),
    notes: z.string().max(2000).nullable().optional(),
    time: z
      .string()
      .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Ungültiges Zeitformat (HH:MM)")
      .refine((v) => {
        const [h, m] = v.split(":").map(Number);
        return h >= 0 && h <= 23 && m >= 0 && m <= 59;
      }, "Stunden 00–23, Minuten 00–59")
      .optional(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datumsformat")
      .refine((v) => isDateStr(v), "Dieses Datum gibt es nicht")
      .optional(),
    partySize: z.number().int().min(1).max(200).optional(),
    durationMinutes: z.number().int().min(15).max(MAX_VISIT_MINUTES).optional(),
    occasion: z.string().max(100).nullable().optional(),
    /** The number of this booking; texts go there. Needs `guests.read` as well. */
    phone: z.string().trim().max(50).nullable().optional(),
    /** false: no mail to the guest about a changed date or time. */
    notifyGuest: z.boolean().optional(),
    /**
     * With `status: "cancelled"` after the free period, for a guest who
     * phoned: true keeps the deposit, or the right to a fee. Otherwise the
     * money goes back and the card is removed.
     */
    keepPayment: z.boolean().optional(),
    /**
     * With the end of a no-show: true gives back the fee that was collected
     * for it. A cancellation gives it back unless this is false, if the
     * person may: for everybody else the fee stays.
     */
    refundFee: z.boolean().optional(),
    /**
     * The `revision` of the reservation the person had on the screen. When
     * somebody else has changed the same thing or the slot since, the answer
     * is 409 RESERVATION_CHANGED with `changed` (what is different) and
     * `reservation` (as it is now). Without it the change is checked against
     * the reservation as it is now.
     */
    revision: z.number().int().min(1).optional(),
  })
  .strip();

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize([
    "reservations.status",
    "reservations.update",
    "reservations.cancel",
  ]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(RESERVATION_NOT_FOUND);

  const [found] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId)))
    .limit(1);
  if (!found || !isVisible(ctx, found)) return notFound(RESERVATION_NOT_FOUND);

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return validationError(parsed.error);
  }
  const data = parsed.data;

  // Which permissions this body needs, decided from the validated keys.
  const needed = new Set<RestaurantPermission>();
  if (data.status === "cancelled") {
    needed.add("reservations.cancel");
  } else if (data.status !== undefined) {
    needed.add("reservations.status");
  }
  if (
    data.notes !== undefined ||
    data.time !== undefined ||
    data.date !== undefined ||
    data.partySize !== undefined ||
    data.durationMinutes !== undefined ||
    data.occasion !== undefined ||
    data.phone !== undefined
  ) {
    needed.add("reservations.update");
  }
  // Nobody overwrites a number they cannot see.
  if (data.phone !== undefined) needed.add("guests.read");
  // Seating a guest at a table is part of the status flow, so a table change
  // is covered by either reservations.status or reservations.update.
  if (
    data.tableId !== undefined &&
    !needed.has("reservations.status") &&
    !needed.has("reservations.update")
  ) {
    needed.add(ctx.can("reservations.status") ? "reservations.status" : "reservations.update");
  }
  if (data.refundFee && !mayMoveMoney(ctx)) return forbidden("payments.manage");
  for (const permission of needed) {
    const denied = await ctx.require(permission);
    if (denied) return denied;
  }

  const patch = (current: Reservation): ReservationPatch => {
    const next: ReservationPatch = {};
    if (data.status !== undefined) {
      next.status = data.status;
      // When the party sat down, when the visit ended, when a request was
      // declined (lib/reservation-moments.ts).
      Object.assign(next, statusMoments(current, data.status));
    }
    if (data.tableId !== undefined) {
      next.tableId = data.tableId;
      // A new table replaces the whole combination; the old partner tables
      // would otherwise stay blocked for nobody.
      const combined = data.tableId ? [...new Set(data.combinedTableIds ?? [])] : [];
      next.combinedTableIds = combined.length > 1 && combined.includes(data.tableId as string) ? combined : [];
    }
    if (data.notes !== undefined) next.notes = data.notes;
    if (data.time !== undefined) next.time = data.time.slice(0, 5);
    if (data.date !== undefined) next.date = data.date;
    if (data.partySize !== undefined) next.partySize = data.partySize;
    if (data.durationMinutes !== undefined) next.durationMinutes = data.durationMinutes;
    if (data.occasion !== undefined) next.occasion = data.occasion;
    if (data.phone !== undefined) next.phone = data.phone || null;
    return next;
  };

  // A table offered to the waitlist: cancelling the offer, or moving the
  // visit away from what the guest was told, ends it. The guest waits again.
  if (found.offeredUntil && found.status === "pending") {
    const moves =
      (data.date !== undefined && data.date !== found.date) ||
      (data.time !== undefined && data.time.slice(0, 5) !== found.time.slice(0, 5)) ||
      (data.partySize !== undefined && data.partySize !== found.partySize) ||
      (data.durationMinutes !== undefined && data.durationMinutes !== found.durationMinutes);
    if (data.status === "cancelled" || (moves && data.status === undefined)) {
      const [entry] = await db.select({ id: waitlistEntries.id }).from(waitlistEntries).where(eq(waitlistEntries.reservationId, id)).limit(1);
      const row = await loadForAnswer(ctx, id);
      if (entry && row && (await endOffer(restaurantId, entry.id, ctx))) {
        return Response.json({ ...row, status: "cancelled", guestNotified: null, offerEnded: true });
      }
    }
  }

  let guestNotified: GuestNotified | null = null;
  const result = await changeReservation({
    restaurantId,
    id,
    by: ctx,
    revision: data.revision,
    keepPayment: data.keepPayment,
    refundFee: data.refundFee ?? (data.status === "cancelled" && mayMoveMoney(ctx)),
    visible: (current) => isVisible(ctx, current),
    patch,
    // The mail to the guest, if the change causes one. `notifyGuest: false`
    // switches it off: the caller (the staff app, an integration) tells the
    // guest itself or has a reason not to. The web admin sends the flag only
    // for a new date or time.
    also: async (tx, { before, after, requestEnding }) => {
      if (data.notifyGuest !== false) guestNotified = await queueMailForChange(tx, { before, after, ending: requestEnding });
    },
  });

  if (!result.ok) {
    switch (result.reason) {
      case "stale": {
        const reservation = await loadForAnswer(ctx, id);
        if (!reservation) return notFound(RESERVATION_NOT_FOUND);
        return apiError("RESERVATION_CHANGED", { changed: result.changed, reservation });
      }
      case "status": {
        const next = RESERVATION_STATUS_LABEL[result.next];
        return Response.json(
          {
            error:
              result.requestEnding === "declined"
                ? `Diese Anfrage wurde abgelehnt und kann nicht direkt auf „${next}“ gesetzt werden. Bitte nehmen Sie zuerst die Ablehnung zurück; die Anfrage ist dann wieder offen und kann bestätigt werden.`
                : result.requestEnding
                  ? `Diese Anfrage wurde storniert, bevor sie bestätigt war, und kann nicht direkt auf „${next}“ gesetzt werden. Bitte nehmen Sie zuerst die Stornierung zurück; die Anfrage ist dann wieder offen und kann bestätigt werden.`
                  : `Der Status kann nicht von „${reservationStatusLabel(result.current.status)}“ auf „${next}“ geändert werden`,
            code: "INVALID_STATUS_CHANGE",
          },
          { status: 409 },
        );
      }
      case "offered":
        return apiError("OFFER_WAITS_FOR_GUEST");
      case "awaits_payment":
        return apiError("RESERVATION_AWAITS_PAYMENT");
      case "invalid_table":
        return apiError("INVALID_TABLE");
      case "table_taken":
        return apiError("TABLE_NOT_AVAILABLE", { error: result.message });
      default:
        return notFound(RESERVATION_NOT_FOUND);
    }
  }
  const { before: existing, after: updated, tablesChanged, requestEnding } = result;
  const wasDeclined = requestEnding === "declined";
  const wasWithdrawn = requestEnding !== null && !wasDeclined;

  const statusChanged = data.status !== undefined && data.status !== existing.status;

  if (tablesChanged) {
    // The tables changed with it: the floor plan of every open client follows.
    await recordEvent(ctx, { action: "table.status", audit: false });
  }

  if (result.changed) dispatchReservationChange(existing, updated);

  return Response.json({
    ...reservationFields(ctx, updated),
    // Cancelled out of a request by the restaurant: a declined request.
    declined: updated.status === "cancelled" && (statusChanged ? existing.status === "pending" : wasDeclined),
    withdrawn: updated.status === "cancelled" && !statusChanged && wasWithdrawn,
    guestNotified,
  });
}
