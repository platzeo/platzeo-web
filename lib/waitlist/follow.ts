/**
 * An offer to somebody on the waitlist is a pending reservation with
 * `offeredUntil`, so it holds its table everywhere like any other. When it
 * is confirmed or cancelled, whoever does it, the entry follows here, in the
 * transaction of lib/reservation-change.ts.
 */
import { and, eq } from "drizzle-orm";
import { waitlistEntries, type reservations } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { queueWaitlistMail } from "@/lib/events/mail/guest-queue";

type Reservation = typeof reservations.$inferSelect;

export async function offerFollows(tx: Tx, before: Reservation, after: Reservation, now: Date): Promise<void> {
  if (!before.offeredUntil || before.status !== "pending" || after.status === "pending") return;
  const offered = and(eq(waitlistEntries.reservationId, after.id), eq(waitlistEntries.status, "offered"));
  if (after.status !== "cancelled") {
    await tx.update(waitlistEntries).set({ status: "booked", fitsAt: null, updatedAt: now }).where(offered);
    return;
  }
  const [entry] = await tx
    .update(waitlistEntries)
    .set({ status: "waiting", reservationId: null, fitsAt: null, lastOfferEndedAt: now, updatedAt: now })
    .where(offered)
    .returning();
  if (entry) await queueWaitlistMail(tx, "waitlist.offer_ended", entry, {
      moment: now,
      // Not paid in time it ran out, else the restaurant took it back.
      withdrawn: before.waitingFor !== "payment",
      now,
    });
}
