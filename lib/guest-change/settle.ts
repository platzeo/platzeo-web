/**
 * What becomes of the change a guest asked for when the reservation itself
 * changes. Called by lib/reservation-change.ts in the same transaction.
 */
import { and, eq } from "drizzle-orm";
import { reservationChangeRequests, type reservations } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";

type Reservation = typeof reservations.$inferSelect;

export async function settleChangeRequest(tx: Tx, after: Reservation, now: Date): Promise<void> {
  const [open] = await tx
    .select()
    .from(reservationChangeRequests)
    .where(and(eq(reservationChangeRequests.reservationId, after.id), eq(reservationChangeRequests.status, "open")))
    .limit(1);
  if (!open) return;
  const over = after.status !== "pending" && after.status !== "confirmed";
  const asAsked = open.date === after.date && open.time === after.time && open.partySize === after.partySize;
  if (!over && !asAsked) return;
  await tx
    .update(reservationChangeRequests)
    .set({ status: over ? "outdated" : "accepted", answeredAt: now })
    .where(and(eq(reservationChangeRequests.id, open.id), eq(reservationChangeRequests.status, "open")));
}
