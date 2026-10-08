/**
 * Which cancelled reservations are requests the restaurant declined.
 *
 * The status column has no value of its own for that: a declined request is
 * stored as `cancelled`. The activity log knows the difference. The entry
 * that last changed a reservation's status says from which status it was
 * cancelled and by whom. Declined means: cancelled out of `pending`, and not
 * by the guest (who withdraws a request, which is a cancellation) or by the
 * expiry of an unconfirmed booking.
 *
 * Entries about reservations are kept for twelve months (lib/events/
 * retention.ts), and a reservation cancelled before the log existed has no
 * entry. Both read as "cancelled", which is what the admin showed for every
 * declined request before.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

type Conn = Pick<typeof db, "select">;

const STATUS_ACTIONS = ["reservation.cancelled", "reservation.expired", "reservation.status"];

/** Of `reservationIds` (cancelled reservations of the restaurant): the declined ones. */
export async function declinedReservationIds(
  restaurantId: string,
  reservationIds: string[],
  conn: Conn = db,
): Promise<Set<string>> {
  const declined = new Set<string>();
  if (reservationIds.length === 0) return declined;

  // Newest first; the first entry seen per reservation is the one that set
  // its current status.
  const rows = await conn
    .select({
      entityId: auditLog.entityId,
      action: auditLog.action,
      actorKind: auditLog.actorKind,
      changes: auditLog.changes,
    })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.restaurantId, restaurantId),
        eq(auditLog.entityType, "reservation"),
        inArray(auditLog.entityId, reservationIds),
        inArray(auditLog.action, STATUS_ACTIONS),
      ),
    )
    .orderBy(sql`${auditLog.id} desc`);

  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.entityId || seen.has(row.entityId)) continue;
    const statusChange = (row.changes ?? []).find((c) => c.field === "status");
    // An entry without a status change (a moved table logged under the same
    // action) says nothing about the status: look at the next older one.
    if (!statusChange) continue;
    seen.add(row.entityId);
    if (
      row.action === "reservation.cancelled" &&
      row.actorKind !== "guest" &&
      statusChange.from === "pending" &&
      statusChange.to === "cancelled"
    ) {
      declined.add(row.entityId);
    }
  }
  return declined;
}

/** Whether this one cancelled reservation is a declined request. */
export async function isDeclinedReservation(
  restaurantId: string,
  reservationId: string,
  conn: Conn = db,
): Promise<boolean> {
  return (await declinedReservationIds(restaurantId, [reservationId], conn)).has(reservationId);
}
