/**
 * The second answer to "archive this restaurant?": it will not open again,
 * so everything that lies ahead is cancelled and each guest is told.
 *
 * Without it the bookings stay valid and the team looks after them one by
 * one (lib/permissions/tenant.ts). With it, in the transaction that archives
 * the restaurant:
 *  - table reservations that are open or confirmed and have not begun,
 *  - sign-ups for events that have not ended,
 *  - activity bookings that have not ended
 * are set to cancelled, exactly as if staff had cancelled each of them: the
 * unit of the plan goes back (decision B4), the activity log gets one entry
 * per booking under the person who archived, and every guest with an address
 * gets the usual mail in the language of the booking (the one the guest
 * booked in, else the restaurant's): "Reservierung storniert" for a confirmed reservation, the
 * declined wording for a request that was never confirmed, and the
 * cancellation mails of sign-ups and activity bookings.
 *
 * The mails are queued in the same transaction (lib/events/mail/guest-queue.ts),
 * so no guest hears about a cancellation that was rolled back. The webhooks
 * and the report follow after the commit (`announceCancelledAhead`).
 */
import { and, eq, gt, gte, inArray } from "drizzle-orm";
import { wasInvited } from "@/lib/payments/store";
import { ticketCancelled } from "@/lib/tickets/cancel";
import {
  eventSignups,
  events,
  guests,
  reservations,
  resourceBookings,
  resources,
  restaurants,
} from "@/lib/db/schema";
import { dateStrInTz, todayStr, zonedDateTime } from "@/lib/dates";
import { change, recordEvent, shortGuestName, type EventBy, type Tx } from "@/lib/events";
import { queueActivityMail, queueMailForChange, queueSignupMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { changeReservationIn } from "@/lib/reservation-change";
import { statusMoments } from "@/lib/reservation-moments";
import { bookingAuditLabel } from "@/lib/resource-admin";
import { endAllSeries } from "@/lib/series";
import { dispatchActivityBooking, dispatchSignup, dispatchWebhook } from "@/lib/webhooks";

type Restaurant = typeof restaurants.$inferSelect;
type Reservation = typeof reservations.$inferSelect;
type Guest = typeof guests.$inferSelect;
type Signup = typeof eventSignups.$inferSelect;
type EventRow = typeof events.$inferSelect;
type Booking = typeof resourceBookings.$inferSelect;

export type CancelledAhead = {
  reservations: Array<{ before: Reservation; after: Reservation; guest: Guest | null }>;
  signups: Array<{ signup: Signup; event: EventRow }>;
  /** `wasRequest`: still open when it was cancelled, so the guest never had a booking. */
  bookings: Array<{ booking: Booking; guest: Guest | null; resourceName: string; wasRequest: boolean }>;
};

export type CancelAheadReport = {
  reservations: number;
  eventSignups: number;
  activityBookings: number;
  /** Mails on their way; a guest with two bookings gets one for each. */
  guestsMailed: number;
  /** Cancelled bookings whose guest has no address to write to. */
  withoutAddress: number;
  /**
   * The bookings whose guest has no address. Somebody has to call them, so
   * they are named (the first `UNREACHED_LISTED`; `unreachedTotal` counts
   * all of them).
   */
  unreached: UnreachedBooking[];
  unreachedTotal: number;
};

export type UnreachedBooking = {
  kind: "reservation" | "event_signup" | "activity_booking";
  id: string;
  /** The guest's name; empty when the booking has none. */
  name: string;
  phone: string;
  /** When the visit would have begun. */
  startsAt: string;
  /** Title of the event or name of the activity; null for a table. */
  what: string | null;
  partySize: number | null;
  reason: "no_address";
};

export const UNREACHED_LISTED = 100;

const OPEN = ["pending", "confirmed"] as const;

/**
 * Cancel what lies ahead. Runs inside the archiving transaction; `by` is the
 * person who archives and is named in every entry of the activity log.
 */
export async function cancelBookingsAhead(
  tx: Tx,
  by: EventBy,
  restaurant: Pick<Restaurant, "id" | "orgId">,
  now: Date = new Date(),
): Promise<CancelledAhead> {
  const restaurantId = restaurant.id;

  // ── Table reservations ──
  // First: this waits for a job that is making dates right now, and what it
  // made is then among the reservations read below.
  await endAllSeries(tx, restaurantId);
  const candidates = await tx
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        gte(reservations.date, todayStr()),
        inArray(reservations.status, [...OPEN]),
      ),
    );
  // A reservation of today that has begun is a party at its table, or one
  // that did not come: neither is "ahead".
  const ahead = candidates.filter(
    ({ reservation }) => zonedDateTime(reservation.date, reservation.time.slice(0, 5)).getTime() > now.getTime(),
  );
  const cancelledReservations: CancelledAhead["reservations"] = [];
  if (ahead.length > 0) {
    // All of them first, in one order: each cancellation below also takes
    // the counter of the plan, and must not wait for a row while it has it.
    await tx
      .select({ id: reservations.id })
      .from(reservations)
      .where(
        inArray(
          reservations.id,
          ahead.map(({ reservation }) => reservation.id),
        ),
      )
      .orderBy(reservations.id)
      .for("update");
    for (const { reservation, guest } of ahead) {
      const change = await changeReservationIn(tx, {
        restaurantId,
        id: reservation.id,
        by,
        now,
        record: { guest },
        // A request that is cancelled with the restaurant is declined: its
        // guest gets the declined wording (lib/reservation-moments.ts).
        patch: (current) =>
          current.status === "pending" || current.status === "confirmed"
            ? { status: "cancelled", ...statusMoments(current, "cancelled", now) }
            : null,
        also: async (tx, { before, after }) => {
          await queueMailForChange(tx, { before, after });
        },
      });
      if (change.ok) cancelledReservations.push({ before: change.before, after: change.after, guest });
    }
  }

  // ── Event sign-ups ──
  const signupRows = await tx
    .select({ signup: eventSignups, event: events })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(
      and(eq(events.restaurantId, restaurantId), gte(events.endsAt, now), inArray(eventSignups.status, [...OPEN])),
    )
    // Read under the lock: who pays in this second is known afterwards, and is told.
    .orderBy(eventSignups.id)
    .for("update", { of: eventSignups });
  const cancelledSignups: CancelledAhead["signups"] = [];
  if (signupRows.length > 0) {
    const eventOf = new Map(signupRows.map((row) => [row.signup.id, row]));
    const rows = await tx
      .update(eventSignups)
      .set({ status: "cancelled", waitingFor: null, updatedAt: now })
      .where(and(inArray(eventSignups.id, [...eventOf.keys()]), inArray(eventSignups.status, [...OPEN])))
      .returning();
    for (const signup of rows) {
      const found = eventOf.get(signup.id);
      if (!found) continue;
      await ticketCancelled(tx, { type: "signup", row: found.signup, event: found.event }, { by, now });
      // Whoever was still paying has heard of nothing.
      if (found.signup.waitingFor === "payment") continue;
      await recordEvent(
        by,
        {
          action: "event.signup.updated",
          restaurantId,
          organisationId: restaurant.orgId,
          entity: { type: "event_signup", id: signup.id, label: `${shortGuestName(signup)}, ${found.event.title}` },
          changes: change("status", found.signup.status, signup.status),
        },
        tx,
      );
      if (canMail(signup.email)) await queueSignupMail(tx, "signup.removed", restaurantId, found.event, signup);
      cancelledSignups.push({ signup, event: found.event });
    }
  }

  // ── Activity bookings ──
  const bookingRows = await tx
    .select({ booking: resourceBookings, guest: guests, resource: resources, resourceName: resources.name })
    .from(resourceBookings)
    .leftJoin(resources, eq(resourceBookings.resourceId, resources.id))
    .leftJoin(
      guests,
      and(eq(guests.id, resourceBookings.guestId), eq(guests.restaurantId, resourceBookings.restaurantId)),
    )
    .where(
      and(
        eq(resourceBookings.restaurantId, restaurantId),
        gt(resourceBookings.endsAt, now),
        inArray(resourceBookings.status, [...OPEN]),
      ),
    )
    .orderBy(resourceBookings.id)
    .for("update", { of: resourceBookings });
  const cancelledBookings: CancelledAhead["bookings"] = [];
  if (bookingRows.length > 0) {
    const found = new Map(bookingRows.map((row) => [row.booking.id, row]));
    const rows = await tx
      .update(resourceBookings)
      .set({ status: "cancelled", waitingFor: null, updatedAt: now })
      .where(
        and(
          eq(resourceBookings.restaurantId, restaurantId),
          inArray(resourceBookings.id, [...found.keys()]),
          inArray(resourceBookings.status, [...OPEN]),
        ),
      )
      .returning();
    for (const booking of rows) {
      const was = found.get(booking.id);
      if (!was) continue;
      const resourceName = was.resourceName ?? "Aktivität";
      if (was.resource) await ticketCancelled(tx, { type: "activity", row: was.booking, resource: was.resource }, { by, now });
      // Whoever was still paying has heard of nothing, unless the restaurant had said yes.
      if (was.booking.waitingFor === "payment" && !(await wasInvited(tx, "activity", booking.id))) continue;
      await recordEvent(
        by,
        {
          action: "resource.booking.cancelled",
          restaurantId,
          organisationId: restaurant.orgId,
          entity: {
            type: "resource_booking",
            id: booking.id,
            label: bookingAuditLabel(was.guest, was.resourceName, booking.startsAt),
          },
          changes: change("status", was.booking.status, booking.status),
          realtime: { date: dateStrInTz(booking.startsAt) },
        },
        tx,
      );
      const wasRequest = was.booking.status === "pending";
      if (was.guest && canMail(was.guest.email)) {
        await queueActivityMail(tx, "activity.removed", booking, { declined: wasRequest });
      }
      cancelledBookings.push({ booking, guest: was.guest, resourceName, wasRequest });
    }
  }

  return { reservations: cancelledReservations, signups: cancelledSignups, bookings: cancelledBookings };
}

const canMail = (email: string | null | undefined): email is string => {
  const address = (email ?? "").trim();
  return address.includes("@") && !isPlaceholderEmail(address);
};

/**
 * After the commit: the webhooks, and who has to be called because there is
 * no address to write to. Never throws. A mail that cannot be delivered
 * later has its entry in the activity log.
 */
export function announceCancelledAhead(restaurant: Restaurant, cancelled: CancelledAhead): CancelAheadReport {
  for (const { before, after } of cancelled.reservations) {
    // A booking nobody has paid for was never announced.
    if (before.waitingFor === "payment") continue;
    try {
      dispatchWebhook({ restaurantId: restaurant.id, event: "reservation.updated", data: { reservation: after } });
      dispatchWebhook({ restaurantId: restaurant.id, event: "reservation.cancelled", data: { reservation: after } });
    } catch (err) {
      console.error("[archive] webhook dispatch failed", { reservationId: after.id, err });
    }
  }

  for (const { signup, event } of cancelled.signups) {
    dispatchSignup(restaurant.id, event, { ...signup, status: "confirmed" }, signup);
  }
  for (const { booking, guest, resourceName } of cancelled.bookings) {
    const resource = { id: booking.resourceId, name: resourceName };
    dispatchActivityBooking(restaurant.id, { resource, guest }, { ...booking, status: "confirmed" }, booking);
  }

  const unreached: UnreachedBooking[] = [];
  const fullName = (person: { firstName?: string | null; lastName?: string | null } | null) =>
    `${person?.firstName ?? ""} ${person?.lastName ?? ""}`.trim();

  for (const { after, guest } of cancelled.reservations) {
    if (after.source !== "walkin" && guest && canMail(guest.email)) continue;
    unreached.push({
      kind: "reservation",
      id: after.id,
      name: fullName(guest),
      phone: (guest?.phone ?? "").trim(),
      startsAt: zonedDateTime(after.date, after.time.slice(0, 5)).toISOString(),
      what: null,
      partySize: after.partySize,
      reason: "no_address",
    });
  }
  for (const { signup, event } of cancelled.signups) {
    if (canMail(signup.email)) continue;
    unreached.push({
      kind: "event_signup",
      id: signup.id,
      name: fullName(signup),
      phone: (signup.phone ?? "").trim(),
      startsAt: event.startsAt.toISOString(),
      what: event.title,
      partySize: signup.partySize,
      reason: "no_address",
    });
  }
  for (const { booking, guest, resourceName } of cancelled.bookings) {
    if (guest && canMail(guest.email)) continue;
    unreached.push({
      kind: "activity_booking",
      id: booking.id,
      name: fullName(guest),
      phone: (guest?.phone ?? "").trim(),
      startsAt: booking.startsAt.toISOString(),
      what: resourceName,
      partySize: booking.partySize ?? null,
      reason: "no_address",
    });
  }

  unreached.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const total = cancelled.reservations.length + cancelled.signups.length + cancelled.bookings.length;
  return {
    reservations: cancelled.reservations.length,
    eventSignups: cancelled.signups.length,
    activityBookings: cancelled.bookings.length,
    guestsMailed: total - unreached.length,
    withoutAddress: unreached.length,
    unreached: unreached.slice(0, UNREACHED_LISTED),
    unreachedTotal: unreached.length,
  };
}
