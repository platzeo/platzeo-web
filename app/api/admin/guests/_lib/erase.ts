/**
 * Deleting a guest (DELETE /api/admin/guests/[id]): the answer to a request
 * for erasure under data protection law.
 *
 * The anonymisation itself is `anonymiseGuest` in lib/guests/anonymise.ts,
 * which the nightly retention job uses as well; this file decides whether
 * the guest may go and writes the audit entry.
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
import { eventSignups, events, guests, reservations, resourceBookings } from "@/lib/db/schema";
import { todayStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { anonymiseGuest } from "@/lib/guests/anonymise";
import { retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";
import { signupsOfGuest } from "@/lib/guests/signups";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import type { OpenBookings } from "./erase-text";
import { isUuid } from "./export-data";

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

    // The loyalty cards go with the guest. A pass in Google Wallet lives at
    // Google and has to be told while the card rows still exist. Without
    // wallet credentials this does nothing; it never throws and gives up
    // after ten seconds (lib/loyalty/wallet-retire.ts).
    await retireWalletPassesOfGuest(guest.id);

    // ── Take the person out of everything (shared with the nightly
    //    retention job, lib/guests/retention.ts) ───────────────────
    const counts = await anonymiseGuest(tx, guest, now);
    // Who deleted, and how much went with it. No name: that is the point.
    await recordEvent(
      ctx,
      { action: "guest.deleted", entity: { type: "guest", id: guest.id }, meta: counts },
      tx,
    );
    // Open reservation lists still show the name; make them load again.
    if (counts.reservations > 0) {
      await recordEvent(ctx, { action: "reservation.updated", audit: false, realtime: { date: null } }, tx);
    }
    return { outcome: "deleted", counts };
  });
}
