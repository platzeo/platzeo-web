/** What lies ahead for a guest at one restaurant, for the mail with their links. */
import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { events, eventSignups, guests, reservations, resourceBookings, resources } from "@/lib/db/schema";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { reservationStart, type ManageKind } from "@/lib/manage-links";

/** `title`: the event or activity; null for a table. */
export type BookingAhead = { kind: ManageKind; id: string; title: string | null; date: string; time: string; partySize: number };

const OPEN = ["pending", "confirmed"] as const;
/** More than anybody has at one restaurant. */
const MOST = 20;

/** `email` in small letters, as the forms store it; older sign-ups may differ. */
export async function bookingsAhead(restaurantId: string, email: string, now: Date = new Date()): Promise<BookingAhead[]> {
  const mine = sql`lower(${guests.email}) = ${email}`;
  const [tables, signups, activities] = await Promise.all([
    db
      .select({ id: reservations.id, date: reservations.date, time: reservations.time, partySize: reservations.partySize })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          mine,
          gte(reservations.date, dateStrInTz(now)),
          inArray(reservations.status, [...OPEN]),
        ),
      )
      .orderBy(reservations.date, reservations.time)
      .limit(MOST),
    db
      .select({ id: eventSignups.id, title: events.title, startsAt: events.startsAt, partySize: eventSignups.partySize })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(
        and(
          eq(events.restaurantId, restaurantId),
          sql`lower(${eventSignups.email}) = ${email}`,
          gt(events.startsAt, now),
          inArray(eventSignups.status, [...OPEN]),
        ),
      )
      .orderBy(events.startsAt)
      .limit(MOST),
    db
      .select({ id: resourceBookings.id, title: resources.name, startsAt: resourceBookings.startsAt, partySize: resourceBookings.partySize })
      .from(resourceBookings)
      .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
      .innerJoin(guests, eq(guests.id, resourceBookings.guestId))
      .where(
        and(
          eq(resourceBookings.restaurantId, restaurantId),
          mine,
          gt(resourceBookings.startsAt, now),
          inArray(resourceBookings.status, [...OPEN]),
        ),
      )
      .orderBy(resourceBookings.startsAt)
      .limit(MOST),
  ]);
  const at = (startsAt: Date) => ({ date: dateStrInTz(startsAt), time: timeStrInTz(startsAt) });
  return [
    ...tables
      .filter((r) => reservationStart(r) > now)
      .map((r) => ({ ...r, kind: "reservation" as const, title: null, time: r.time.slice(0, 5) })),
    ...signups.map(({ startsAt, ...s }) => ({ ...s, kind: "event" as const, ...at(startsAt) })),
    ...activities.map(({ startsAt, ...b }) => ({ ...b, kind: "resource" as const, ...at(startsAt) })),
  ].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
}
