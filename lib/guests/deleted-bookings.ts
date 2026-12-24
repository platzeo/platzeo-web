/**
 * Bookings, sign-ups and cards that are deleted, and the entries the activity
 * log has about them. Those name the guest ("A. Müller, Bowling, 12.10."),
 * and erasing the guest has to reach them (lib/guests/anonymise.ts).
 *
 * While a booking exists it leads to its entries. When it is deleted, the
 * entry about that says in `meta.deletedOf` which guest had which bookings:
 * `{ "<guest id>": ["<booking id>", …] }`. Ids only.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { events, eventSignups, guests } from "@/lib/db/schema";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { shortGuestName } from "@/lib/events/diff";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The `meta` of an entry about something deleted with these bookings. */
export function deletedOf(bookings: readonly { id: string; guestId: string | null }[]): {
  deletedOf?: Record<string, string[]>;
} {
  const byGuest: Record<string, string[]> = {};
  for (const { id, guestId } of bookings) if (guestId) (byGuest[guestId] ??= []).push(id);
  return Object.keys(byGuest).length > 0 ? { deletedOf: byGuest } : {};
}

/**
 * The guests behind event sign-ups, found as in signups.ts: by address or by
 * account. A sign-up of somebody who is no guest of the restaurant has none.
 */
export async function guestsOfSignups(
  tx: Tx,
  restaurantId: string,
  which: SQL | undefined,
): Promise<{ id: string; guestId: string }[]> {
  return tx
    .select({ id: eventSignups.id, guestId: guests.id })
    .from(eventSignups)
    .innerJoin(
      guests,
      and(
        eq(guests.restaurantId, restaurantId),
        sql`(lower(${guests.email}) = lower(${eventSignups.email}) OR ${guests.accountId} = ${eventSignups.guestAccountId})`,
      ),
    )
    .where(which);
}

/**
 * The ids of the entries about bookings of this guest that no longer exist.
 *
 * Certain: `deletedOf` names the guest, or the guest did something with the
 * booking themselves. For entries from before `deletedOf` there is only the
 * name in the label. It counts when nobody else in the restaurant is called
 * the same, so no entry about another person goes.
 *
 * `ids`: the guest's own and those of the records merged into it.
 */
export async function entriesOfDeletedBookings(
  tx: Tx,
  guest: { id: string; restaurantId: string; firstName: string; lastName: string },
  ids: readonly string[],
): Promise<number[]> {
  const name = shortGuestName(guest);
  const names = await tx
    .select({ id: guests.id, email: guests.email, firstName: guests.firstName, lastName: guests.lastName })
    .from(guests)
    .where(and(eq(guests.restaurantId, guest.restaurantId), sql`lower(${guests.lastName}) = lower(${guest.lastName})`));
  // Somebody who signed up for an event need not be a guest of the restaurant.
  const signedUp = await tx
    .selectDistinct({ email: eventSignups.email, firstName: eventSignups.firstName, lastName: eventSignups.lastName })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(
      and(eq(events.restaurantId, guest.restaurantId), sql`lower(${eventSignups.lastName}) = lower(${guest.lastName})`),
    );
  const onlyOne =
    !!guest.lastName.trim() &&
    ![...names.filter((g) => g.id !== guest.id && !isSharedGuestEmail(g.email)), ...signedUp].some(
      // This guest's own sign-ups are blanked by now (anonymise.ts).
      (other) => shortGuestName(other) === name,
    );

  const own = sql`(VALUES ${sql.join(ids.map((id) => sql`(${id}::text)`), sql`, `)}) AS own(id)`;
  const rows = await tx.execute(sql`
    WITH entries AS MATERIALIZED (
      SELECT id, entity_type, entity_id, entity_label, actor_kind, actor_id, meta FROM audit_log
      WHERE restaurant_id = ${guest.restaurantId}
    ),
    named AS (
      SELECT jsonb_array_elements_text(meta -> 'deletedOf' -> own.id) AS id FROM entries, ${own}
      WHERE meta -> 'deletedOf' ? own.id
      UNION
      SELECT entity_id FROM entries
      WHERE (actor_kind = 'guest' AND actor_id::text IN (SELECT own.id FROM ${own}))
         OR (${onlyOne} AND (entity_label = ${name} OR starts_with(entity_label, ${`${name}, `})))
    )
    SELECT e.id FROM entries e
    WHERE e.entity_id IN (SELECT id FROM named)
      AND CASE e.entity_type
        WHEN 'reservation' THEN NOT EXISTS (SELECT 1 FROM reservations x WHERE x.id::text = e.entity_id)
        WHEN 'resource_booking' THEN NOT EXISTS (SELECT 1 FROM resource_bookings x WHERE x.id::text = e.entity_id)
        WHEN 'event_signup' THEN NOT EXISTS (SELECT 1 FROM event_signups x WHERE x.id::text = e.entity_id)
        WHEN 'loyalty_card' THEN NOT EXISTS (SELECT 1 FROM loyalty_cards x WHERE x.id::text = e.entity_id)
        ELSE false
      END
  `);
  return (rows as unknown as { id: number | string }[]).map((row) => Number(row.id));
}
