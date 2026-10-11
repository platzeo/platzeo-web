/**
 * Keeps the status of the tables in step with the seated reservations.
 * The rule itself is written down in lib/table-state.ts; this file is the
 * database side of it. Call it from every place that seats, ends or moves a
 * reservation, inside the same transaction.
 */
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations, tables } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { reservationTableIds } from "@/lib/table-state";

type Reservation = typeof reservations.$inferSelect;
type Conn = Tx | typeof db;

/**
 * After a reservation was created, changed or ended: occupy the tables a
 * seated reservation uses, free the ones it left. A table stays occupied
 * while another seated party is still at it, on whatever day that visit
 * began (a walk-in of the evening before still sits there after midnight),
 * and a table in maintenance or marked `reserved` by hand is left alone.
 *
 * Returns true when a table status changed (the floor plan should refresh).
 */
export async function syncTablesForReservation(
  conn: Conn,
  restaurantId: string,
  before: Reservation | null,
  after: Reservation | null,
): Promise<boolean> {
  const was = before?.status === "seated" ? reservationTableIds(before) : [];
  const is = after?.status === "seated" ? reservationTableIds(after) : [];
  const left = was.filter((id) => !is.includes(id));
  let changed = false;

  if (is.length > 0) {
    const rows = await conn
      .update(tables)
      .set({ status: "occupied" })
      .where(
        and(
          eq(tables.restaurantId, restaurantId),
          inArray(tables.id, is),
          ne(tables.status, "maintenance"),
          ne(tables.status, "occupied"),
        ),
      )
      .returning({ id: tables.id });
    if (rows.length > 0) changed = true;
  }

  if (left.length > 0 && before) {
    const others = await conn
      .select({
        id: reservations.id,
        tableId: reservations.tableId,
        combinedTableIds: reservations.combinedTableIds,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          eq(reservations.status, "seated"),
          ne(reservations.id, before.id),
        ),
      );
    const stillSeated = new Set(others.flatMap((r) => reservationTableIds(r)));
    const toFree = left.filter((id) => !stillSeated.has(id));
    if (toFree.length > 0) {
      const rows = await conn
        .update(tables)
        .set({ status: "free" })
        .where(
          and(
            eq(tables.restaurantId, restaurantId),
            inArray(tables.id, toFree),
            eq(tables.status, "occupied"),
          ),
        )
        .returning({ id: tables.id });
      if (rows.length > 0) changed = true;
    }
  }

  return changed;
}

/** Reservations that are seated at `tableId`, alone or as part of a combination. */
export async function seatedAtTable(
  conn: Conn,
  restaurantId: string,
  tableId: string,
): Promise<Reservation[]> {
  return conn
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        eq(reservations.status, "seated"),
        or(
          eq(reservations.tableId, tableId),
          sql`${reservations.combinedTableIds} @> ${JSON.stringify([tableId])}::jsonb`,
        ),
      ),
    );
}

/**
 * Staff set a table free by hand: whoever was seated there has left. The
 * seated reservations at the table are completed and the other tables of a
 * combination are freed with it. Returns each reservation before and after,
 * for the audit entry and the webhooks.
 */
export async function completeSeatedAtTable(
  conn: Conn,
  restaurantId: string,
  tableId: string,
): Promise<Array<{ before: Reservation; after: Reservation }>> {
  const seated = await seatedAtTable(conn, restaurantId, tableId);
  const done: Array<{ before: Reservation; after: Reservation }> = [];
  for (const before of seated) {
    const [after] = await conn
      .update(reservations)
      .set({ status: "completed", completedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(reservations.id, before.id),
          eq(reservations.restaurantId, restaurantId),
          eq(reservations.status, "seated"),
        ),
      )
      .returning();
    if (!after) continue;
    await syncTablesForReservation(conn, restaurantId, before, after);
    done.push({ before, after });
  }
  return done;
}
