/**
 * Guests who did not come.
 *
 * `noShowRule`: what an online booking becomes when the guest stayed away
 * too often. The restaurant sets from how many no-shows on and what follows.
 * The guest is told nothing about it: a request looks like any request, and
 * a refusal asks to call.
 *
 * `markNoShows`: a reservation nobody touched becomes a no-show some minutes
 * after its time, where the restaurant switched that on. Part of the job that
 * runs every minute.
 */
import { and, eq, gte, isNotNull, ne, notExists, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, reservationChangeRequests, reservations, restaurants } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { bookingErrorResponse } from "@/lib/booking-errors";
import { recordEvent } from "@/lib/events";
import { phoneKey } from "@/lib/import/values";
import { changeReservation, type Reservation } from "@/lib/reservation-change";
import { dispatchReservationChange } from "@/lib/webhooks";

type Rules = Pick<typeof restaurants.$inferSelect, "id" | "noShowAction" | "noShowWarnAfter">;

/** For the person who books, asks for a group or waits for a table with this address or number. */
export async function noShowRule(
  restaurant: Rules,
  person: { email: string; phone: string | null },
): Promise<Rules["noShowAction"]> {
  if (restaurant.noShowAction === "none") return "none";
  const known = await db
    .select({ email: guests.email, phone: guests.phone })
    .from(guests)
    .where(and(eq(guests.restaurantId, restaurant.id), gte(guests.noShowCount, restaurant.noShowWarnAfter)));
  const email = person.email.trim().toLowerCase();
  const phone = phoneKey(person.phone);
  const often = known.some((g) => g.email.toLowerCase() === email || (phone !== "" && phoneKey(g.phone) === phone));
  return often ? restaurant.noShowAction : "none";
}

/** The answer to somebody the restaurant wants to speak to first. The reason is not in it. */
export const callUs = (restaurant: { phone: string | null }, lang: string, headers?: Record<string, string>): Response =>
  bookingErrorResponse(
    "CALL_US",
    409,
    lang,
    restaurant.phone?.trim() ? { phone: restaurant.phone.trim() } : undefined,
    headers,
  );

const visitAt = (r: Pick<Reservation, "date" | "time">) => zonedDateTime(r.date, r.time.slice(0, 5));

/**
 * Still confirmed, its time is `minutes` past, and nobody changed anything
 * about it since the guest was due. The last rule also covers a no-show that
 * was taken back, a party that was sat down and got up again, and a guest who
 * called to say they are late.
 */
export function isDueNoShow(r: Pick<Reservation, "status" | "date" | "time" | "updatedAt">, minutes: number, since: Date, now: Date) {
  const visit = visitAt(r);
  return (
    r.status === "confirmed" &&
    visit >= since &&
    r.updatedAt < visit &&
    now.getTime() >= visit.getTime() + minutes * 60_000
  );
}

export async function markNoShows(now: Date = new Date()): Promise<{ marked: number }> {
  const today = dateStrInTz(now);
  const rows = await db
    .select({ reservation: reservations, minutes: restaurants.autoNoShowMinutes, since: restaurants.autoNoShowSince })
    .from(reservations)
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .where(
      and(
        isNotNull(restaurants.autoNoShowMinutes),
        // Nobody of a locked restaurant can seat a guest.
        ne(restaurants.status, "suspended"),
        eq(reservations.status, "confirmed"),
        // The guest asked for another time and nobody has answered.
        notExists(
          db
            .select({ id: reservationChangeRequests.id })
            .from(reservationChangeRequests)
            .where(and(eq(reservationChangeRequests.reservationId, reservations.id), eq(reservationChangeRequests.status, "open"))),
        ),
        // Yesterday for the visit shortly before midnight.
        sql`${reservations.date} BETWEEN ${addDaysStr(today, -1)}::date AND ${today}::date`,
      ),
    )
    .orderBy(reservations.id);

  let marked = 0;
  for (const { reservation, minutes, since } of rows) {
    const due = (r: Reservation) => isDueNoShow(r, minutes ?? 30, since ?? now, now);
    if (!due(reservation)) continue;
    try {
      const change = await changeReservation({
        restaurantId: reservation.restaurantId,
        id: reservation.id,
        by: { system: "platzeo" },
        now,
        // Asked again on the locked row: somebody may seat the party right now.
        patch: (current) => (due(current) ? { status: "no_show" } : null),
      });
      if (!change.ok || !change.changed) continue;
      marked++;
      if (change.tablesChanged) {
        await recordEvent(
          { system: "platzeo" },
          { action: "table.status", restaurantId: reservation.restaurantId, audit: false },
        );
      }
      dispatchReservationChange(change.before, change.after);
    } catch (err) {
      console.error("[no-shows] could not mark a reservation", { reservationId: reservation.id, err });
    }
  }
  return { marked };
}
