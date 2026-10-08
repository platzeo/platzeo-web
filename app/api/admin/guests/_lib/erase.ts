/**
 * Deleting a guest (DELETE /api/admin/guests/[id]): the answer to a request
 * for erasure under data protection law.
 *
 * The reservations have to stay, the statistics count them, and
 * `reservations.guest_id` cascades. So the person is taken out of them
 * instead: one transaction
 *  - points the guest's reservations and activity bookings at the shared
 *    row "Gelöschter Gast" of the restaurant and clears what staff or the
 *    guest wrote into them (notes, occasion, answers to custom fields),
 *  - deletes the links that let the guest manage them,
 *  - deletes the loyalty cards with their history,
 *  - blanks name, address, phone and notes on event signups (the head count
 *    of the event stays),
 *  - deletes what names the guest in the audit log and the push outbox and
 *    empties the webhook deliveries that carried the guest,
 *  - deletes the guest row.
 *
 * A guest account (/my) is the guest's own and may be used at other
 * restaurants: it is never deleted here, only no longer linked.
 *
 * Nothing is deleted while something is still ahead (a reservation today or
 * later, a party at the table, an activity booking or an event signup that
 * has not ended): staff cancel or complete those first, so the guest hears
 * about it and nobody stands at the door as "Gelöschter Gast".
 */
import { and, eq, gt, gte, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  auditLog,
  bookingVerifications,
  eventSignups,
  events,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  pushOutbox,
  reservationManageTokens,
  reservations,
  resourceBookingManageTokens,
  resourceBookings,
  webhookDeliveries,
  webhooks,
} from "@/lib/db/schema";
import { todayStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import {
  DELETED_GUEST_EMAIL,
  DELETED_GUEST_FIRST_NAME,
  DELETED_GUEST_LAST_NAME,
  isPlaceholderEmail,
  isSharedGuestEmail,
} from "@/lib/guest-placeholder";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import type { OpenBookings } from "./erase-text";
import { isUuid, signupsOfGuest } from "./export-data";

export type EraseResult =
  | {
      outcome: "deleted";
      counts: { reservations: number; loyaltyCards: number; resourceBookings: number; eventSignups: number; auditEntries: number };
    }
  | { outcome: "not_found" }
  | { outcome: "open"; open: OpenBookings };

export async function eraseGuest(ctx: RestaurantContext, guestId: string): Promise<EraseResult> {
  if (!isUuid(guestId)) return { outcome: "not_found" };
  const restaurantId = ctx.restaurantId;

  return db.transaction(async (tx): Promise<EraseResult> => {
    // Locked, so a booking that comes in for this guest right now waits for
    // the outcome instead of slipping in between the check and the delete.
    const [guest] = await tx
      .select()
      .from(guests)
      .where(and(eq(guests.id, guestId), eq(guests.restaurantId, restaurantId)))
      .limit(1)
      .for("update");
    if (!guest || isSharedGuestEmail(guest.email)) return { outcome: "not_found" };

    // ── What is still ahead ────────────────────────────────────────
    const now = new Date();
    const openReservations = await tx
      .select({ id: reservations.id, date: reservations.date, time: reservations.time, status: reservations.status })
      .from(reservations)
      .where(
        and(
          eq(reservations.guestId, guest.id),
          eq(reservations.restaurantId, restaurantId),
          or(
            eq(reservations.status, "seated"),
            and(inArray(reservations.status, ["pending", "confirmed"]), gte(reservations.date, todayStr())),
          ),
        ),
      )
      .orderBy(reservations.date, reservations.time);

    const [openBookings] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(resourceBookings)
      .where(
        and(
          eq(resourceBookings.guestId, guest.id),
          eq(resourceBookings.restaurantId, restaurantId),
          inArray(resourceBookings.status, ["pending", "confirmed"]),
          gt(resourceBookings.endsAt, now),
        ),
      );

    const signupFilter = signupsOfGuest(guest);
    const restaurantEvents = tx.select({ id: events.id }).from(events).where(eq(events.restaurantId, restaurantId));
    const [openSignups] = signupFilter
      ? await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(eventSignups)
          .innerJoin(events, eq(eventSignups.eventId, events.id))
          .where(
            and(
              eq(events.restaurantId, restaurantId),
              signupFilter,
              inArray(eventSignups.status, ["pending", "confirmed"]),
              gt(events.endsAt, now),
            ),
          )
      : [{ n: 0 }];

    if (openReservations.length > 0 || openBookings.n > 0 || openSignups.n > 0) {
      return {
        outcome: "open",
        open: { reservations: openReservations, resourceBookings: openBookings.n, eventSignups: openSignups.n },
      };
    }

    // ── The stand-in row ───────────────────────────────────────────
    await tx
      .insert(guests)
      .values({
        restaurantId,
        firstName: DELETED_GUEST_FIRST_NAME,
        lastName: DELETED_GUEST_LAST_NAME,
        email: DELETED_GUEST_EMAIL,
        phone: "",
      })
      .onConflictDoNothing({ target: [guests.restaurantId, guests.email] });
    const [standIn] = await tx
      .select({ id: guests.id })
      .from(guests)
      .where(and(eq(guests.restaurantId, restaurantId), eq(guests.email, DELETED_GUEST_EMAIL)))
      .limit(1);

    // ── Reservations ───────────────────────────────────────────────
    const moved = await tx
      .update(reservations)
      .set({ guestId: standIn.id, notes: null, occasion: null, customFields: null, updatedAt: now })
      .where(and(eq(reservations.guestId, guest.id), eq(reservations.restaurantId, restaurantId)))
      .returning({ id: reservations.id });
    const reservationIds = moved.map((r) => r.id);
    if (reservationIds.length > 0) {
      await tx.delete(reservationManageTokens).where(inArray(reservationManageTokens.reservationId, reservationIds));
      await tx.delete(bookingVerifications).where(inArray(bookingVerifications.reservationId, reservationIds));
      // Queued and sent notifications carry the guest's name.
      await tx
        .delete(pushOutbox)
        .where(and(eq(pushOutbox.restaurantId, restaurantId), inArray(pushOutbox.reservationId, reservationIds)));
    }

    // ── Loyalty cards (history, wallet registrations and idempotency
    //    keys go with them) ─────────────────────────────────────────
    const cards = await tx
      .select({ id: loyaltyCards.id })
      .from(loyaltyCards)
      .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
      .where(and(eq(loyaltyCards.guestId, guest.id), eq(loyaltyPrograms.restaurantId, restaurantId)));
    const cardIds = cards.map((c) => c.id);
    if (cardIds.length > 0) await tx.delete(loyaltyCards).where(inArray(loyaltyCards.id, cardIds));

    // ── Activity bookings ──────────────────────────────────────────
    const movedBookings = await tx
      .update(resourceBookings)
      .set({ guestId: standIn.id, notes: null, updatedAt: now })
      .where(and(eq(resourceBookings.guestId, guest.id), eq(resourceBookings.restaurantId, restaurantId)))
      .returning({ id: resourceBookings.id });
    const bookingIds = movedBookings.map((b) => b.id);
    if (bookingIds.length > 0) {
      await tx.delete(resourceBookingManageTokens).where(inArray(resourceBookingManageTokens.bookingId, bookingIds));
    }

    // ── Event signups ──────────────────────────────────────────────
    const blanked = signupFilter
      ? await tx
          .update(eventSignups)
          .set({
            firstName: DELETED_GUEST_FIRST_NAME,
            lastName: DELETED_GUEST_LAST_NAME,
            email: DELETED_GUEST_EMAIL,
            phone: "",
            notes: null,
            guestAccountId: null,
            updatedAt: now,
          })
          .where(and(inArray(eventSignups.eventId, restaurantEvents), signupFilter))
          .returning({ id: eventSignups.id })
      : [];
    const signupIds = blanked.map((s) => s.id);

    // ── Audit log ──────────────────────────────────────────────────
    // Entries about this guest name them ("A. Müller, 12.10. 19:00 Uhr").
    // The log is append-only, the database refuses to rewrite an entry, so
    // they are deleted, as the nightly job would do after twelve months. The
    // entry written below says how many went.
    const named = (type: string, ids: string[]) =>
      ids.length > 0 ? and(eq(auditLog.entityType, type), inArray(auditLog.entityId, ids)) : undefined;
    const removedEntries = await tx
      .delete(auditLog)
      .where(
        and(
          eq(auditLog.restaurantId, restaurantId),
          or(
            named("guest", [guest.id]),
            named("reservation", reservationIds),
            named("loyalty_card", cardIds),
            named("resource_booking", bookingIds),
            named("event_signup", signupIds),
            and(eq(auditLog.actorKind, "guest"), eq(auditLog.actorId, guest.id)),
          ),
        ),
      )
      .returning({ id: auditLog.id });

    // ── Webhook delivery log: payloads that name the guest ─────────
    const mentions = [sql`strpos(${webhookDeliveries.requestBody}, ${guest.id}) > 0`];
    if (!isPlaceholderEmail(guest.email)) {
      mentions.push(sql`strpos(lower(${webhookDeliveries.requestBody}), ${guest.email.toLowerCase()}) > 0`);
    }
    await tx
      .update(webhookDeliveries)
      .set({ requestBody: null, responseBody: null })
      .where(
        and(
          inArray(
            webhookDeliveries.webhookId,
            tx.select({ id: webhooks.id }).from(webhooks).where(eq(webhooks.restaurantId, restaurantId)),
          ),
          or(...mentions),
        ),
      );

    // ── The guest ──────────────────────────────────────────────────
    await tx.delete(guests).where(and(eq(guests.id, guest.id), eq(guests.restaurantId, restaurantId)));

    const counts = {
      reservations: reservationIds.length,
      loyaltyCards: cardIds.length,
      resourceBookings: bookingIds.length,
      eventSignups: signupIds.length,
      auditEntries: removedEntries.length,
    };
    // Who deleted, and how much went with it. No name: that is the point.
    await recordEvent(
      ctx,
      { action: "guest.deleted", entity: { type: "guest", id: guest.id }, meta: counts },
      tx,
    );
    // Open reservation lists still show the name; make them load again.
    if (reservationIds.length > 0) {
      await recordEvent(ctx, { action: "reservation.updated", audit: false, realtime: { date: null } }, tx);
    }
    return { outcome: "deleted", counts };
  });
}
