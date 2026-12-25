/**
 * Guests who did not come.
 *
 * `asksFirst`: an online booking becomes a request when the guest stayed
 * away too often and the restaurant wants to decide. The guest gets the
 * answer of every request; why it is one only staff see (lib/guests/shown.ts).
 *
 * `markNoShows`: a reservation nobody touched becomes a no-show some minutes
 * after its time, where the restaurant switched that on. Part of the job that
 * runs every minute.
 */
import { and, eq, gte, isNotNull, notExists, notInArray, sql } from "drizzle-orm";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { db } from "@/lib/db";
import { guests, reservationChangeRequests, reservations, restaurants } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { phoneKey } from "@/lib/import/values";
import { changeReservation, type Reservation } from "@/lib/reservation-change";
import { dispatchReservationChange } from "@/lib/webhooks";

type Rules = Pick<typeof restaurants.$inferSelect, "id" | "noShowAsksFirst" | "noShowWarnAfter">;

/** Everybody of a restaurant with so many no-shows. */
export const oftenAbsent = (restaurantId: string, warnAfter: number) =>
  db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      noShowCount: guests.noShowCount,
    })
    .from(guests)
    .where(and(eq(guests.restaurantId, restaurantId), gte(guests.noShowCount, warnAfter)));

/** Does the restaurant want to confirm a booking with this address or number by hand? */
export async function asksFirst(restaurant: Rules, person: { email: string; phone: string | null }): Promise<boolean> {
  if (!restaurant.noShowAsksFirst) return false;
  const email = person.email.trim().toLowerCase();
  const phone = phoneKey(person.phone);
  return (await oftenAbsent(restaurant.id, restaurant.noShowWarnAfter)).some(
    (g) => g.email.toLowerCase() === email || (phone !== "" && phoneKey(g.phone) === phone),
  );
}

const visitAt = (r: Pick<Reservation, "date" | "time">) => zonedDateTime(r.date, r.time.slice(0, 5));

/**
 * Still confirmed, its time is `minutes` past, and nobody changed anything
 * about it since the guest was due (they called to say they are late).
 * `autoNoShowOff`: imported, sat down before, or a no-show a person took back.
 */
function isDue(r: Pick<Reservation, "status" | "date" | "time" | "updatedAt" | "autoNoShowOff">, minutes: number, since: Date, now: Date) {
  const visit = visitAt(r);
  return (
    r.status === "confirmed" &&
    !r.autoNoShowOff &&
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
        // Nobody of a locked or an archived restaurant seats a guest any more.
        notInArray(restaurants.status, ["suspended", ARCHIVED_STATUS]),
        eq(reservations.status, "confirmed"),
        eq(reservations.autoNoShowOff, false),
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
    const due = (r: Reservation) => isDue(r, minutes ?? 30, since ?? now, now);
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
