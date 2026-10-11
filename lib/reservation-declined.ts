/**
 * Which cancelled reservations are requests that never became a
 * reservation: declined by the restaurant, or withdrawn (the guest cancelled
 * the request, or it ran out unconfirmed).
 *
 * The status column has no value of its own for that: a declined request is
 * stored as `cancelled`. The activity log knows the difference. The entry
 * that last changed a reservation's status says from which status it was
 * cancelled and by whom. Declined means: cancelled out of `pending`, and not
 * by the guest or by the expiry of an unconfirmed booking. Those two are
 * "withdrawn": the admin calls them "Storniert" like any cancellation, but
 * nobody ever said yes to them either, so their way back leads to an open
 * request and not to a confirmed reservation (finding V2A-404).
 *
 * Since migration 0067 a request the restaurant declines carries the moment
 * in `reservations.declined_at` (lib/reservation-moments.ts), which outlives
 * the log. A declined request with that column is declined, whatever the log
 * says. Older rows have it empty and are read from the log as before.
 *
 * Entries about reservations are kept for twelve months (lib/events/
 * retention.ts), and a reservation cancelled before the log existed has no
 * entry. Both read as "cancelled", which is what the admin showed for every
 * declined request before.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, reservations } from "@/lib/db/schema";

type Conn = Pick<typeof db, "select">;

const STATUS_ACTIONS = ["reservation.cancelled", "reservation.expired", "reservation.status"];

/** How a request ended that was cancelled before anybody confirmed it. */
export type CancelledRequestKind = "declined" | "withdrawn";

/**
 * The same, with the two ways a request is withdrawn told apart: the mail
 * about a reopened request says which of the three it was (S2CH-2).
 */
export type CancelledRequestEnding = "declined" | "guest" | "expired";

/**
 * Of `reservationIds` (cancelled reservations of the restaurant): those that
 * were cancelled out of `pending`, and how. A reservation that is not in the
 * map was a reservation when it was cancelled, or has no entry any more.
 */
export async function cancelledRequestKinds(
  restaurantId: string,
  reservationIds: string[],
  conn: Conn = db,
): Promise<Map<string, CancelledRequestKind>> {
  const endings = await cancelledRequestEndings(restaurantId, reservationIds, conn);
  return new Map([...endings].map(([id, ending]) => [id, ending === "declined" ? "declined" : "withdrawn"]));
}

async function cancelledRequestEndings(
  restaurantId: string,
  reservationIds: string[],
  conn: Conn = db,
): Promise<Map<string, CancelledRequestEnding>> {
  const kinds = new Map<string, CancelledRequestEnding>();
  if (reservationIds.length === 0) return kinds;

  // Declined since the column exists: no need to ask the log.
  const declined = await conn
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        inArray(reservations.id, reservationIds),
        eq(reservations.status, "cancelled"),
        isNotNull(reservations.declinedAt),
      ),
    );
  for (const row of declined) kinds.set(row.id, "declined");
  const fromLog = reservationIds.filter((id) => !kinds.has(id));
  if (fromLog.length === 0) return kinds;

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
        inArray(auditLog.entityId, fromLog),
        inArray(auditLog.action, STATUS_ACTIONS),
      ),
    )
    .orderBy(sql`${auditLog.id} desc`);

  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.entityId || seen.has(row.entityId) || kinds.has(row.entityId)) continue;
    const statusChange = (row.changes ?? []).find((c) => c.field === "status");
    // An entry without a status change (a moved table logged under the same
    // action) says nothing about the status: look at the next older one.
    if (!statusChange) continue;
    seen.add(row.entityId);
    if (statusChange.from !== "pending" || statusChange.to !== "cancelled") continue;
    if (row.action === "reservation.expired") {
      kinds.set(row.entityId, "expired");
    } else if (row.actorKind === "guest") {
      kinds.set(row.entityId, "guest");
    } else if (row.action === "reservation.cancelled") {
      kinds.set(row.entityId, "declined");
    }
  }
  return kinds;
}

/** Of `reservationIds` (cancelled reservations of the restaurant): the declined ones. */
export async function declinedReservationIds(
  restaurantId: string,
  reservationIds: string[],
  conn: Conn = db,
): Promise<Set<string>> {
  const kinds = await cancelledRequestKinds(restaurantId, reservationIds, conn);
  return new Set([...kinds].filter(([, kind]) => kind === "declined").map(([id]) => id));
}

/** How this one cancelled reservation ended as a request, in the finer terms of the reopening mail. */
export async function cancelledRequestEnding(
  restaurantId: string,
  reservationId: string,
  conn: Conn = db,
): Promise<CancelledRequestEnding | null> {
  return (await cancelledRequestEndings(restaurantId, [reservationId], conn)).get(reservationId) ?? null;
}

/** How this one cancelled reservation ended as a request, or null if it was a reservation. */
export async function cancelledRequestKind(
  restaurantId: string,
  reservationId: string,
  conn: Conn = db,
): Promise<CancelledRequestKind | null> {
  return (await cancelledRequestKinds(restaurantId, [reservationId], conn)).get(reservationId) ?? null;
}

/** Whether this one cancelled reservation is a declined request. */
export async function isDeclinedReservation(
  restaurantId: string,
  reservationId: string,
  conn: Conn = db,
): Promise<boolean> {
  return (await declinedReservationIds(restaurantId, [reservationId], conn)).has(reservationId);
}
