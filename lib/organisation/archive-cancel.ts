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
 * per booking under the person who archived, and after the commit the
 * webhooks fire and every guest with an address gets the usual mail in the
 * language of the booking (the one the guest booked in, else the
 * restaurant's): "Reservierung storniert" for a confirmed reservation, the
 * declined wording for a request that was never confirmed, and the
 * cancellation mails of sign-ups and activity bookings.
 *
 * Two steps on purpose: `cancelBookingsAhead` inside the transaction,
 * `announceCancelledAhead` after it committed, so no guest hears about a
 * cancellation that was rolled back.
 */
import { and, eq, gt, gte, inArray } from "drizzle-orm";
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
import { sendBookingCancelledEmail, sendBookingDeclinedEmail } from "@/lib/email";
import { sendEventSignupCancelledByRestaurantEmail } from "@/lib/email/event-notices";
import { change, recordEvent, shortGuestName, type EventBy, type Tx } from "@/lib/events";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { guestLangOf } from "@/lib/guest-language";
import { changeReservationIn } from "@/lib/reservation-change";
import { statusMoments } from "@/lib/reservation-moments";
import { bookingAuditLabel, sendBookingCancelledMail } from "@/lib/resource-admin";
import { dispatchWebhook } from "@/lib/webhooks";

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
  /** Mails that went out; a guest with two bookings gets one for each. */
  guestsMailed: number;
  /** Cancelled bookings whose guest has no address to write to. */
  withoutAddress: number;
  /**
   * The bookings whose guest heard nothing: no address, or the mail failed.
   * Somebody has to call them, so they are named (the first
   * `UNREACHED_LISTED`; `unreachedTotal` counts all of them).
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
  reason: "no_address" | "mail_failed";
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
    );
  const cancelledSignups: CancelledAhead["signups"] = [];
  if (signupRows.length > 0) {
    const eventOf = new Map(signupRows.map((row) => [row.signup.id, row]));
    const rows = await tx
      .update(eventSignups)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(inArray(eventSignups.id, [...eventOf.keys()]), inArray(eventSignups.status, [...OPEN])))
      .returning();
    for (const signup of rows) {
      const found = eventOf.get(signup.id);
      if (!found) continue;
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
      cancelledSignups.push({ signup, event: found.event });
    }
  }

  // ── Activity bookings ──
  const bookingRows = await tx
    .select({ booking: resourceBookings, guest: guests, resourceName: resources.name })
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
    );
  const cancelledBookings: CancelledAhead["bookings"] = [];
  if (bookingRows.length > 0) {
    const found = new Map(bookingRows.map((row) => [row.booking.id, row]));
    const rows = await tx
      .update(resourceBookings)
      .set({ status: "cancelled", updatedAt: now })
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
      cancelledBookings.push({ booking, guest: was.guest, resourceName, wasRequest: was.booking.status === "pending" });
    }
  }

  return { reservations: cancelledReservations, signups: cancelledSignups, bookings: cancelledBookings };
}

/** Runs the jobs a few at a time: a restaurant can have hundreds of bookings ahead. */
async function inTurn<T>(jobs: Array<() => Promise<T>>, width = 4): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, worker));
  return results;
}

const canMail = (email: string | null | undefined): email is string => {
  const address = (email ?? "").trim();
  return address.includes("@") && !isPlaceholderEmail(address);
};

/**
 * After the commit: webhooks, and one mail per cancelled booking. Never
 * throws; a mail that fails is logged and counted as not sent.
 */
export async function announceCancelledAhead(restaurant: Restaurant, cancelled: CancelledAhead): Promise<CancelAheadReport> {
  const address = `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, "");
  const forMail = {
    id: restaurant.id,
    name: restaurant.name,
    slug: restaurant.slug,
    phone: restaurant.phone,
    email: restaurant.email,
    bookingLanguage: restaurant.bookingLanguage,
  };

  for (const { after } of cancelled.reservations) {
    try {
      dispatchWebhook({ restaurantId: restaurant.id, event: "reservation.updated", data: { reservation: after } });
      dispatchWebhook({ restaurantId: restaurant.id, event: "reservation.cancelled", data: { reservation: after } });
    } catch (err) {
      console.error("[archive] webhook dispatch failed", { reservationId: after.id, err });
    }
  }

  const jobs: Array<() => Promise<boolean>> = [];
  // What each job is about, by position, for the mails that fail.
  const about: Array<Omit<UnreachedBooking, "reason">> = [];
  const unreached: UnreachedBooking[] = [];
  let withoutAddress = 0;
  const fullName = (person: { firstName?: string | null; lastName?: string | null } | null) =>
    `${person?.firstName ?? ""} ${person?.lastName ?? ""}`.trim();

  for (const { before, after, guest } of cancelled.reservations) {
    const who = {
      kind: "reservation" as const,
      id: after.id,
      name: fullName(guest),
      phone: (guest?.phone ?? "").trim(),
      startsAt: zonedDateTime(after.date, after.time.slice(0, 5)).toISOString(),
      what: null,
      partySize: after.partySize,
    };
    if (after.source === "walkin" || !guest || !canMail(guest.email)) {
      withoutAddress++;
      unreached.push({ ...who, reason: "no_address" });
      continue;
    }
    about.push(who);
    const params = {
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurant.name,
      restaurantAddress: address,
      restaurantPhone: restaurant.phone || "",
      restaurantId: restaurant.id,
      restaurantEmail: restaurant.email,
      date: after.date,
      time: after.time,
      partySize: after.partySize,
      lang: guestLangOf(after, restaurant.bookingLanguage),
      occasion: after.occasion,
      notes: after.notes,
      customFields: after.customFields,
    };
    // A request nobody confirmed was never a reservation: the same wording
    // staff cause when they decline it.
    jobs.push(() =>
      (before.status === "pending" ? sendBookingDeclinedEmail(params) : sendBookingCancelledEmail(params)).then(
        () => true,
        (err) => {
          console.error("[archive] cancellation mail failed", { reservationId: after.id, err });
          return false;
        },
      ),
    );
  }

  for (const { signup, event } of cancelled.signups) {
    const who = {
      kind: "event_signup" as const,
      id: signup.id,
      name: fullName(signup),
      phone: (signup.phone ?? "").trim(),
      startsAt: event.startsAt.toISOString(),
      what: event.title,
      partySize: signup.partySize,
    };
    if (!canMail(signup.email)) {
      withoutAddress++;
      unreached.push({ ...who, reason: "no_address" });
      continue;
    }
    about.push(who);
    jobs.push(() =>
      sendEventSignupCancelledByRestaurantEmail({
        to: signup.email.trim(),
        guestName: `${signup.firstName} ${signup.lastName}`.trim(),
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantId: restaurant.id,
        restaurantEmail: restaurant.email,
        eventTitle: event.title,
        eventStartsAt: event.startsAt,
        eventEndsAt: event.endsAt,
        partySize: signup.partySize,
        lang: guestLangOf(signup, restaurant.bookingLanguage),
      }).catch((err) => {
        console.error("[archive] sign-up cancellation mail failed", { signupId: signup.id, err });
        return false;
      }),
    );
  }

  for (const { booking, guest, resourceName, wasRequest } of cancelled.bookings) {
    const who = {
      kind: "activity_booking" as const,
      id: booking.id,
      name: fullName(guest),
      phone: (guest?.phone ?? "").trim(),
      startsAt: booking.startsAt.toISOString(),
      what: resourceName,
      partySize: booking.partySize ?? null,
    };
    if (!guest || !canMail(guest.email)) {
      withoutAddress++;
      unreached.push({ ...who, reason: "no_address" });
      continue;
    }
    about.push(who);
    jobs.push(() =>
      // `booking` is the row after the update, so its status no longer tells
      // a request from a booking: a request gets the declined wording.
      sendBookingCancelledMail(forMail, resourceName, booking, guest, { declined: wasRequest }).catch((err) => {
        console.error("[archive] activity cancellation mail failed", { bookingId: booking.id, err });
        return false;
      }),
    );
  }

  const sent = await inTurn(jobs);
  sent.forEach((ok, i) => {
    if (!ok) unreached.push({ ...about[i], reason: "mail_failed" });
  });
  unreached.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return {
    reservations: cancelled.reservations.length,
    eventSignups: cancelled.signups.length,
    activityBookings: cancelled.bookings.length,
    guestsMailed: sent.filter(Boolean).length,
    withoutAddress,
    unreached: unreached.slice(0, UNREACHED_LISTED),
    unreachedTotal: unreached.length,
  };
}
