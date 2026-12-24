import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  restaurants,
  tables,
  reservationManageTokens,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { canSeeReservationDate, guestOnReservation } from "@/lib/permissions/day-plan";
import { withMailFlag } from "@/lib/reservation-guest-mail";
import { statusMoments } from "@/lib/reservation-moments";
import {
  sendBookingConfirmedEmail,
  sendBookingCancelledEmail,
  sendBookingDeclinedEmail,
  sendBookingChangedEmail,
} from "@/lib/email";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";
import { recordEvent } from "@/lib/events";
import { changeReservation, type Reservation, type ReservationPatch } from "@/lib/reservation-change";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { isDateStr } from "@/lib/dates";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import {
  RESERVATION_STATUSES,
  RESERVATION_STATUS_LABEL,
  reservationStatusLabel,
} from "@/lib/reservation-status";
import { cancelledRequestKind } from "@/lib/reservation-declined";
import { sendReservationReopenedEmail } from "@/lib/email/reservation-reopened";
import { sendNotConfirmedEmail } from "@/lib/email/not-confirmed";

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
  return {
    ...row.reservation,
    declined: requestKind === "declined",
    withdrawn: requestKind === "withdrawn",
    guest: withMailFlag(guestOnReservation(ctx, row.guest), row.guest),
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
    /** false: no mail to the guest about a changed date or time. */
    notifyGuest: z.boolean().optional(),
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
    .select({ status: reservations.status, date: reservations.date })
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
    data.occasion !== undefined
  ) {
    needed.add("reservations.update");
  }
  // Seating a guest at a table is part of the status flow, so a table change
  // is covered by either reservations.status or reservations.update.
  if (
    data.tableId !== undefined &&
    !needed.has("reservations.status") &&
    !needed.has("reservations.update")
  ) {
    needed.add(ctx.can("reservations.status") ? "reservations.status" : "reservations.update");
  }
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
    return next;
  };

  const result = await changeReservation({
    restaurantId,
    id,
    by: ctx,
    revision: data.revision,
    visible: (current) => isVisible(ctx, current),
    patch,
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
  const whenChanged =
    updated.date !== existing.date || updated.time.slice(0, 5) !== existing.time.slice(0, 5);

  // Mail to the guest. Never for walk-ins or guests without an address.
  //  - confirmed (from a request, or a cancellation taken back): confirmation
  //  - a request declined: its own wording, it was never a reservation
  //  - cancelled: cancellation
  //  - date or time changed by staff on a reservation that is still ahead:
  //    the guest is told the new time (decision: they should know)
  // `notifyGuest: false` switches every one of them off: the caller (the
  // staff app, an integration) tells the guest itself or has a reason not
  // to. The web admin never sends the flag for a status change.
  const statusMail =
    statusChanged && updated.status === "confirmed" &&
    (existing.status === "pending" || existing.status === "cancelled")
      ? "confirmed"
      : statusChanged && updated.status === "cancelled"
        ? existing.status === "pending"
          ? "declined"
          : "cancelled"
        : null;
  const changeMail =
    !statusMail &&
    whenChanged &&
    data.notifyGuest !== false &&
    (updated.status === "pending" || updated.status === "confirmed");

  let guestNotified: "confirmed" | "declined" | "cancelled" | "changed" | null = null;
  if ((statusMail || changeMail) && data.notifyGuest !== false && updated.source !== "walkin") {
    const [guest] = await db
      .select()
      .from(guests)
      .where(eq(guests.id, updated.guestId))
      .limit(1);
    const [restaurant] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, updated.restaurantId))
      .limit(1);

    if (guest && restaurant && !isPlaceholderEmail(guest.email)) {
      // Manage tokens are stored hashed at rest, so the link of the first
      // mail cannot be rebuilt. A mail that confirms or changes a
      // reservation gets a fresh one, so the guest can still cancel.
      let manageUrl: string | undefined;
      if (statusMail === "confirmed" || changeMail) {
        const manageToken = generateSecureToken(32);
        await db.insert(reservationManageTokens).values({
          reservationId: updated.id,
          token: hashToken(manageToken),
        });
        manageUrl = withGuestLang(
          `${appBaseUrl()}/${restaurant.slug}/manage?token=${encodeURIComponent(manageToken)}`,
          updated,
        );
      }
      const emailParams = {
        guestEmail: guest.email,
        guestFirstName: guest.firstName,
        guestLastName: guest.lastName,
        restaurantName: restaurant.name,
        restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
        restaurantPhone: restaurant.phone || "",
        restaurantId: updated.restaurantId,
        restaurantEmail: restaurant.email,
        date: updated.date,
        time: updated.time,
        partySize: updated.partySize,
        manageUrl,
        // The language the guest booked in; the restaurant's when staff entered it.
        lang: guestLangOf(updated, restaurant.bookingLanguage),
        occasion: updated.occasion,
        notes: updated.notes,
        customFields: updated.customFields,
      };

      guestNotified = statusMail ?? "changed";
      if (statusMail === "confirmed") {
        sendBookingConfirmedEmail(emailParams);
      } else if (statusMail === "declined") {
        sendBookingDeclinedEmail(emailParams);
      } else if (statusMail === "cancelled") {
        sendBookingCancelledEmail(emailParams);
      } else {
        sendBookingChangedEmail({
          ...emailParams,
          previousDate: existing.date,
          previousTime: existing.time,
        });
      }
    }
  }

  // A "no" taken back: the request is open again. The guest holds a mail
  // that says it was declined (or cancelled), so the guest is told that this
  // no longer applies and that the confirmation is still to come.
  let reopened = false;
  if (
    statusChanged &&
    existing.status === "cancelled" &&
    updated.status === "pending" &&
    data.notifyGuest !== false &&
    updated.source !== "walkin"
  ) {
    const [guest] = await db.select().from(guests).where(eq(guests.id, updated.guestId)).limit(1);
    const [restaurant] = await db
      .select({
        name: restaurants.name,
        phone: restaurants.phone,
        email: restaurants.email,
        bookingLanguage: restaurants.bookingLanguage,
      })
      .from(restaurants)
      .where(eq(restaurants.id, updated.restaurantId))
      .limit(1);
    if (guest && restaurant && !isPlaceholderEmail(guest.email)) {
      reopened = true;
      sendReservationReopenedEmail({
        guestEmail: guest.email,
        guestFirstName: guest.firstName,
        guestLastName: guest.lastName,
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantId: updated.restaurantId,
        restaurantEmail: restaurant.email,
        date: updated.date,
        time: updated.time,
        partySize: updated.partySize,
        lang: guestLangOf(updated, restaurant.bookingLanguage),
        // What the guest holds: a refusal, the own cancellation, or the
        // notice that the request ran out. The mail takes back that one.
        ending: requestEnding ?? "declined",
      }).catch((err) => console.error("reservation reopened mail failed", err));
    }
  }

  // A "yes" taken back: "Rückgängig" after "Bestätigen" in the admin, the
  // way back to a request in the staff app, an integration (S2CE-1). The
  // confirmation mail left when the reservation was confirmed (it is sent
  // at once, nothing holds it back to be withdrawn), so the guest is told
  // that it does not hold yet. The rule is here, not in a page, so that
  // every client follows it.
  let unconfirmed = false;
  if (
    statusChanged &&
    existing.status === "confirmed" &&
    updated.status === "pending" &&
    data.notifyGuest !== false &&
    updated.source !== "walkin"
  ) {
    const [guest] = await db.select().from(guests).where(eq(guests.id, updated.guestId)).limit(1);
    const [restaurant] = await db
      .select({
        name: restaurants.name,
        phone: restaurants.phone,
        email: restaurants.email,
        bookingLanguage: restaurants.bookingLanguage,
      })
      .from(restaurants)
      .where(eq(restaurants.id, updated.restaurantId))
      .limit(1);
    if (guest && restaurant && !isPlaceholderEmail(guest.email)) {
      unconfirmed = await sendNotConfirmedEmail({
        kind: "reservation",
        restaurantId: updated.restaurantId,
        to: guest.email,
        guestName: `${guest.firstName} ${guest.lastName}`.trim(),
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantEmail: restaurant.email,
        date: updated.date,
        time: updated.time.slice(0, 5),
        partySize: updated.partySize,
        lang: guestLangOf(updated, restaurant.bookingLanguage),
      });
    }
  }

  if (tablesChanged) {
    // The tables changed with it: the floor plan of every open client follows.
    await recordEvent(ctx, { action: "table.status", audit: false });
  }

  if (result.changed) {
    dispatchWebhook({
      restaurantId,
      event: "reservation.updated",
      data: { reservation: updated },
    });
  }

  if (statusChanged) {
    const statusEventMap: Record<string, WebhookEvent> = {
      confirmed: "reservation.confirmed",
      cancelled: "reservation.cancelled",
      seated: "reservation.seated",
      completed: "reservation.completed",
      no_show: "reservation.no_show",
    };
    const specific = statusEventMap[updated.status];
    if (specific) {
      dispatchWebhook({
        restaurantId,
        event: specific,
        data: { reservation: updated },
      });
    }
  }

  return Response.json({
    ...updated,
    // Cancelled out of a request by the restaurant: a declined request.
    declined: updated.status === "cancelled" && (statusChanged ? existing.status === "pending" : wasDeclined),
    withdrawn: updated.status === "cancelled" && !statusChanged && wasWithdrawn,
    guestNotified: reopened ? "reopened" : unconfirmed ? "unconfirmed" : guestNotified,
  });
}
