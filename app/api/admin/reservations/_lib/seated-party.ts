/**
 * Who sits at a table right now, for the sentence staff get when a table is
 * refused because of it (S2CK-05). Seating a reservation, entering a walk-in
 * as seated and moving a party onto a table all end in the same sentence,
 * which names the party and since when it sits there, on whatever day that
 * visit began (a party of the evening before is still there after midnight).
 */
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, reservations } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { seatedSinceLabel } from "@/lib/seated-now";
import { reservationTableIds, type TableBlock } from "@/lib/table-state";

type Conn = Tx | typeof db;

export type SeatedParty = {
  id: string;
  date: string;
  time: string;
  seatedAt: Date | null;
  tableId: string | null;
  combinedTableIds: unknown;
  firstName: string | null;
  lastName: string | null;
};

/** Every seated party of the restaurant, on any date, except `excludeId`. */
export async function seatedParties(
  conn: Conn,
  restaurantId: string,
  excludeId?: string | null,
): Promise<SeatedParty[]> {
  return conn
    .select({
      id: reservations.id,
      date: reservations.date,
      time: reservations.time,
      seatedAt: reservations.seatedAt,
      tableId: reservations.tableId,
      combinedTableIds: reservations.combinedTableIds,
      firstName: guests.firstName,
      lastName: guests.lastName,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        eq(reservations.status, "seated"),
        ...(excludeId ? [ne(reservations.id, excludeId)] : []),
      ),
    )
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id);
}

/** The first of `parties` that sits at one of `tableIds`, with that table. */
export function partyAtTables(
  parties: SeatedParty[],
  tableIds: readonly string[],
): { party: SeatedParty; tableId: string } | null {
  for (const party of parties) {
    const shared = reservationTableIds(party).find((id) => tableIds.includes(id));
    if (shared) return { party, tableId: shared };
  }
  return null;
}

/** "An Tisch K1 sitzt noch Greta Gestern (seit gestern 22:30 Uhr). …" */
export function seatedPartyMessage(party: SeatedParty, tableName: string | null | undefined): string {
  const who = [party.firstName, party.lastName].filter(Boolean).join(" ") || "eine andere Gruppe";
  const table = tableName ? `Tisch ${tableName}` : "diesem Tisch";
  return `An ${table} sitzt noch ${who} (seit ${seatedSinceLabel(party)}). Bitte zuerst abschließen oder einen anderen Tisch wählen.`;
}

/**
 * The party behind a refusal, when there is one: the table is not free right
 * now because somebody sits there, or the slot collides with the reservation
 * of a party that is seated. A collision with a later booking keeps the
 * general sentence, since nobody sits there yet.
 */
export function blockingParty(
  block: TableBlock<{ id: string }>,
  parties: SeatedParty[],
  tableId: string,
): SeatedParty | null {
  if (block.reason === "occupied_now") return partyAtTables(parties, [tableId])?.party ?? null;
  if (block.reason === "booked") {
    return parties.find((p) => p.id === block.reservation.id) ?? null;
  }
  return null;
}
