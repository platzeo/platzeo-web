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
import { eq, and, inArray, ne, sql } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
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
import { recordEvent, recordReservationChanged } from "@/lib/events";
import { releaseReservationQuota, restoreReservationQuota } from "@/lib/billing/quota";
import {
  BookingConflictError,
  adjacentDates,
  bookingLock,
  relativeToDate,
  timeToMinutes,
} from "@/lib/availability";
import {
  HOLDING_STATUSES,
  holdsTable,
  reservationTableIds,
  rightNow,
  tableBlock,
  tableBlockMessage,
} from "@/lib/table-state";
import { syncTablesForReservation } from "@/lib/table-sync";
import {
  blockingParty,
  partyAtTables,
  seatedParties,
  seatedPartyMessage,
  type SeatedParty,
} from "../_lib/seated-party";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { isDateStr } from "@/lib/dates";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import {
  RESERVATION_STATUSES,
  RESERVATION_STATUS_LABEL,
  canChangeStatus,
  reservationStatusLabel,
} from "@/lib/reservation-status";
import { cancelledRequestEnding, cancelledRequestKind } from "@/lib/reservation-declined";
import { sendReservationReopenedEmail } from "@/lib/email/reservation-reopened";
import { sendNotConfirmedEmail } from "@/lib/email/not-confirmed";

const RESERVATION_NOT_FOUND = "Reservierung nicht gefunden";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(RESERVATION_NOT_FOUND);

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

  // Outside the day plan a reservation is answered like a missing one. A
  // party that is still seated is part of the present, whatever its date.
  if (!row || !(row.reservation.status === "seated" || canSeeReservationDate(ctx, row.reservation.date))) {
    return notFound(RESERVATION_NOT_FOUND);
  }

  // A cancelled reservation that never was more than a request: declined by
  // the restaurant, or withdrawn by the guest or by expiry.
  const requestKind =
    row.reservation.status === "cancelled" ? await cancelledRequestKind(restaurantId, row.reservation.id) : null;
  return Response.json({
    ...row.reservation,
    declined: requestKind === "declined",
    withdrawn: requestKind === "withdrawn",
    guest: withMailFlag(guestOnReservation(ctx, row.guest), row.guest),
    table: row.table,
  });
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
    durationMinutes: z.number().int().min(15).max(24 * 60).optional(),
    occasion: z.string().max(100).nullable().optional(),
    /** false: no mail to the guest about a changed date or time. */
    notifyGuest: z.boolean().optional(),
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

  const [existing] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId)))
    .limit(1);
  // Outside the day plan a reservation is answered like a missing one. A
  // party that is still seated can be completed by whoever works the floor,
  // also the morning after (lib/seated-now.ts).
  if (!existing || !(existing.status === "seated" || canSeeReservationDate(ctx, existing.date))) {
    return notFound(RESERVATION_NOT_FOUND);
  }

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

  // A status may only follow one it can follow (lib/reservation-status.ts).
  // A request the restaurant declined has one way back only: to an open
  // request again, about which the guest is told. It is not turned straight
  // into a confirmed reservation. The same holds for a request the guest
  // cancelled or that ran out unconfirmed (V2A-404): nobody said yes to it,
  // and it has no table.
  const requestEnding = existing.status === "cancelled" ? await cancelledRequestEnding(restaurantId, id) : null;
  const requestKind = requestEnding === null ? null : requestEnding === "declined" ? "declined" : "withdrawn";
  const wasDeclined = requestKind === "declined";
  const wasWithdrawn = requestKind === "withdrawn";
  if (data.status !== undefined && !canChangeStatus(existing.status, data.status, requestKind !== null)) {
    return Response.json(
      {
        error: wasDeclined
          ? `Diese Anfrage wurde abgelehnt und kann nicht direkt auf „${RESERVATION_STATUS_LABEL[data.status]}“ gesetzt werden. Bitte nehmen Sie zuerst die Ablehnung zurück; die Anfrage ist dann wieder offen und kann bestätigt werden.`
          : wasWithdrawn
            ? `Diese Anfrage wurde storniert, bevor sie bestätigt war, und kann nicht direkt auf „${RESERVATION_STATUS_LABEL[data.status]}“ gesetzt werden. Bitte nehmen Sie zuerst die Stornierung zurück; die Anfrage ist dann wieder offen und kann bestätigt werden.`
            : `Der Status kann nicht von „${reservationStatusLabel(existing.status)}“ auf „${RESERVATION_STATUS_LABEL[data.status]}“ geändert werden`,
        code: "INVALID_STATUS_CHANGE",
      },
      { status: 409 },
    );
  }

  const updates: Partial<typeof reservations.$inferInsert> = { updatedAt: new Date() };
  if (data.status !== undefined) updates.status = data.status;
  // When the party sat down, when the visit ended, when a request was declined (lib/reservation-moments.ts).
  if (data.status !== undefined) Object.assign(updates, statusMoments(existing, data.status));
  if (data.tableId !== undefined) {
    updates.tableId = data.tableId;
    // A new table replaces the whole combination; the old partner tables
    // would otherwise stay blocked for nobody.
    const combined = data.tableId ? [...new Set(data.combinedTableIds ?? [])] : [];
    updates.combinedTableIds =
      combined.length > 1 && combined.includes(data.tableId as string) ? combined : [];
  }
  if (data.notes !== undefined) updates.notes = data.notes;
  if (data.time !== undefined) updates.time = data.time.slice(0, 5);
  if (data.date !== undefined) updates.date = data.date;
  if (data.partySize !== undefined) updates.partySize = data.partySize;
  if (data.durationMinutes !== undefined) updates.durationMinutes = data.durationMinutes;
  if (data.occasion !== undefined) updates.occasion = data.occasion;

  // The resulting slot after this update.
  const nextDate = updates.date ?? existing.date;
  const nextTime = (updates.time ?? existing.time).slice(0, 5);
  const nextDuration = updates.durationMinutes ?? existing.durationMinutes;
  const nextStatus = updates.status ?? existing.status;
  const existingTableIds = reservationTableIds(existing);
  const nextTableIds =
    updates.tableId !== undefined
      ? reservationTableIds({
          tableId: updates.tableId ?? null,
          combinedTableIds: updates.combinedTableIds,
        })
      : existingTableIds;

  // Cross-tenant write guard: a malicious caller must not be able to
  // assign a reservation to a table that belongs to another restaurant.
  const restaurantTables = await db
    .select({ id: tables.id, name: tables.name, status: tables.status })
    .from(tables)
    .where(eq(tables.restaurantId, restaurantId));
  const tableById = new Map(restaurantTables.map((t) => [t.id, t]));
  if (updates.tableId !== undefined && nextTableIds.some((tableId) => !tableById.has(tableId))) {
    return apiError("INVALID_TABLE");
  }

  const sameTables =
    nextTableIds.length === existingTableIds.length &&
    nextTableIds.every((tableId) => existingTableIds.includes(tableId));
  const slotChanged =
    nextDate !== existing.date ||
    nextTime !== existing.time.slice(0, 5) ||
    nextDuration !== existing.durationMinutes ||
    !sameTables;
  // Back from a status that held nothing (cancelled, no-show, completed):
  // the slot may have been given to somebody else in the meantime.
  const becameHolding = !holdsTable(existing.status) && holdsTable(nextStatus);
  const needsConflictCheck =
    (slotChanged || becameHolding) && holdsTable(nextStatus) && nextTableIds.length > 0;
  const becomesSeated = nextStatus === "seated" && existing.status !== "seated";
  // A party that sits already and is moved to other tables takes them now,
  // whatever the time of its reservation: the same check as seating it.
  const takesTablesNow = becomesSeated || (nextStatus === "seated" && !sameTables);

  let updated: typeof reservations.$inferSelect | undefined;
  let tablesChanged = false;
  try {
    updated = await db.transaction(async (tx) => {
      // Seated parties of any date, read once when a check needs them.
      let parties: SeatedParty[] | null = null;
      if (needsConflictCheck || takesTablesNow) {
        // The day and its neighbours: the conflict check reads all three, and
        // the online route locks them in the same order.
        for (const day of adjacentDates(nextDate)) await tx.execute(bookingLock(restaurantId, day));
      }

      if (needsConflictCheck) {
        const [restaurantRow] = await tx
          .select({
            bufferMinutes: restaurants.bufferMinutes,
            defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
          })
          .from(restaurants)
          .where(eq(restaurants.id, restaurantId))
          .limit(1);
        const bufferMinutes = restaurantRow?.bufferMinutes ?? 15;

        // Reservations that still hold a table (lib/table-state.ts), also
        // those of the evening before and the next morning.
        const dayReservations = relativeToDate(
          await tx
            .select({
              id: reservations.id,
              date: reservations.date,
              tableId: reservations.tableId,
              combinedTableIds: reservations.combinedTableIds,
              time: reservations.time,
              durationMinutes: reservations.durationMinutes,
            })
            .from(reservations)
            .where(
              and(
                eq(reservations.restaurantId, restaurantId),
                inArray(reservations.date, adjacentDates(nextDate)),
                ne(reservations.id, id),
                inArray(reservations.status, [...HOLDING_STATUSES]),
              ),
            ),
          nextDate,
        );

        const start = timeToMinutes(nextTime);
        const slot = { start, end: start + nextDuration + bufferMinutes };
        const now = rightNow();
        // A party that is seated already is the reason its own tables are
        // not free right now.
        const ownTableIds = existing.status === "seated" ? existingTableIds : [];
        for (const checkId of nextTableIds) {
          const table = tableById.get(checkId);
          if (!table) continue;
          const block = tableBlock({
            table,
            date: nextDate,
            slot,
            dayReservations,
            bufferMinutes,
            turnoverMinutes: restaurantRow?.defaultTurnoverMinutes || 90,
            now,
            excludeReservationId: id,
            ownTableIds,
          });
          if (!block) continue;
          // A party moved onto a table where somebody sits is told who sits
          // there, not that the time is taken (S2CK-05).
          parties ??= await seatedParties(tx, restaurantId, id);
          const party = blockingParty(block, parties, table.id);
          throw new BookingConflictError(
            party ? seatedPartyMessage(party, table.name) : tableBlockMessage(block, table.name),
          );
        }
      }

      // Two parties cannot sit at one table: whoever is seated there has to
      // be completed (or the guest seated elsewhere) first. Whoever is
      // seated counts, on whatever day that visit began: a walk-in of the
      // evening before still sits there after midnight (S2VP-10).
      if (takesTablesNow && nextTableIds.length > 0) {
        parties ??= await seatedParties(tx, restaurantId, id);
        const hit = partyAtTables(parties, nextTableIds);
        if (hit) {
          throw new BookingConflictError(seatedPartyMessage(hit.party, tableById.get(hit.tableId)?.name));
        }
        // Nobody sits at a table it takes, but staff may have marked it by
        // hand ("Besetzt", "Reserviert") or blocked it: a table taken now
        // has to be free now, whatever the reserved time of the party
        // (S3CD-03). Its own tables are not in the way.
        for (const tableId of nextTableIds) {
          if (existingTableIds.includes(tableId)) continue;
          const table = tableById.get(tableId);
          if (!table || table.status === "free") continue;
          const reason =
            table.status === "maintenance" ? "maintenance" : table.status === "reserved" ? "reserved_now" : "occupied_now";
          throw new BookingConflictError(tableBlockMessage({ reason }, table.name));
        }
      }

      const [row] = await tx
        .update(reservations)
        .set(updates)
        .where(
          and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId))
        )
        .returning();

      // Billing (decision B4): a reservation that was counted against the
      // plan gives its unit back when the restaurant cancels or declines it
      // before it starts, and is counted again when it is restored. Both
      // calls do nothing for reservations that were never counted (phone,
      // walk-in) and are safe to repeat.
      if (row && row.status === "cancelled" && existing.status !== "cancelled") {
        await releaseReservationQuota(tx, row.id);
      } else if (row && existing.status === "cancelled" && row.status !== "cancelled") {
        await restoreReservationQuota(tx, row.id);
      }

      if (row) await recordReservationChanged(ctx, { before: existing, after: row }, tx);

      // The no-show count follows the status: up when a reservation becomes
      // a no-show, down again when that is taken back.
      if (row && row.status === "no_show" && existing.status !== "no_show") {
        await tx
          .update(guests)
          .set({ noShowCount: sql`${guests.noShowCount} + 1`, updatedAt: new Date() })
          .where(and(eq(guests.id, row.guestId), eq(guests.restaurantId, restaurantId)));
      } else if (row && existing.status === "no_show" && row.status !== "no_show") {
        await tx
          .update(guests)
          .set({ noShowCount: sql`greatest(${guests.noShowCount} - 1, 0)`, updatedAt: new Date() })
          .where(and(eq(guests.id, row.guestId), eq(guests.restaurantId, restaurantId)));
      }

      // Table status follows the seated party (lib/table-state.ts): seating
      // occupies its tables, ending or moving it frees the ones it left.
      if (row) tablesChanged = await syncTablesForReservation(tx, restaurantId, existing, row);

      return row;
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return apiError(err.status === 400 ? "INVALID_TABLE" : "TABLE_NOT_AVAILABLE", {
        ...(err.status === 400 ? {} : { error: err.message }),
        status: err.status,
      });
    }
    throw err;
  }

  if (!updated) {
    return notFound(RESERVATION_NOT_FOUND);
  }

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

  dispatchWebhook({
    restaurantId,
    event: "reservation.updated",
    data: { reservation: updated },
  });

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
