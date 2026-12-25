/** What a payment does to its reservation (lib/payments/subjects.ts): it goes ahead, or its table is free again. */
import { and, eq } from "drizzle-orm";
import { guests, waitlistEntries, type reservations } from "@/lib/db/schema";
import { recordReservationPaid } from "@/lib/events/reservations";
import type { Tx } from "@/lib/events";
import { queueReservationMail } from "@/lib/events/mail/guest-queue";
import { changeReservationIn } from "@/lib/reservation-change";
import { dispatchWebhook } from "@/lib/webhooks";
import type { AfterCommit } from "./announce";
import { termsOf, type Payment } from "./store";

type Reservation = typeof reservations.$inferSelect;

/**
 * Confirmed, or a request for the restaurant. From now on it exists for
 * everybody: the activity log, the devices, the mails and the webhooks. A
 * group the restaurant has said yes to was a request before.
 */
export async function reservationPaid(tx: Tx, reservation: Reservation, payment: Payment, after: AfterCommit, now: Date): Promise<void> {
  const accepted = await termsOf(tx, payment.id);
  const [guest = null] = await tx.select().from(guests).where(eq(guests.id, reservation.guestId)).limit(1);
  const change = await changeReservationIn(tx, {
    restaurantId: reservation.restaurantId,
    id: reservation.id,
    by: { guest },
    now,
    settlesPayment: true,
    // Taken from the waitlist: it is accepted with the payment.
    answersOffer: true,
    record: false,
    patch: () => (accepted?.terms.request ? { status: "pending", waitingFor: "request" } : { status: "confirmed" }),
    also: async (inner, { before, after: row }) => {
      const kind = payment.status === "skipped" ? "skipped" : payment.kind === "card" ? "card" : "deposit";
      await recordReservationPaid({ guest }, { before, after: row, guest, kind }, inner);
      await queueReservationMail(inner, row.status === "confirmed" ? "reservation.confirmed" : "reservation.received", row, { now });
    },
  });
  if (!change.ok) throw new Error(`reservation ${reservation.id} could not go ahead: ${change.reason}`);
  const row = change.after;
  const { restaurantId } = row;
  const [entry] = reservation.offeredUntil
    ? await tx.select().from(waitlistEntries).where(and(eq(waitlistEntries.reservationId, row.id), eq(waitlistEntries.status, "booked")))
    : [];
  after.push(() => {
    if (payment.invitedAt) {
      // Known as a request already.
      dispatchWebhook({ restaurantId, event: "reservation.updated", data: { reservation: row, guest } });
      dispatchWebhook({ restaurantId, event: "reservation.confirmed", data: { reservation: row, guest } });
      return;
    }
    if (entry) dispatchWebhook({ restaurantId, event: "waitlist.booked", data: { entry, reservation: row } });
    // The booking made both rows in one transaction, so their times are the same.
    else if (guest && guest.createdAt.getTime() === row.createdAt.getTime()) {
      dispatchWebhook({ restaurantId, event: "guest.created", data: { guest } });
    }
    dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation: row, guest } });
    if (!entry && row.status === "confirmed") {
      dispatchWebhook({ restaurantId, event: "reservation.confirmed", data: { reservation: row, guest } });
    }
  });
}

/**
 * Not paid in time. Of a booking nobody has heard, so nobody is told. A
 * group with a yes hears of it and so does the restaurant; an offer from the
 * waitlist ends and the guest is on the list again (lib/waitlist/follow.ts).
 */
export async function reservationLetsGo(tx: Tx, reservation: Reservation, payment: Payment, after: AfterCommit, now: Date): Promise<void> {
  const invited = payment.invitedAt !== null;
  const change = await changeReservationIn(tx, {
    restaurantId: reservation.restaurantId,
    id: reservation.id,
    by: { system: "system" },
    now,
    settlesPayment: true,
    record: { expired: invited ? "invited" : "payment" },
    patch: () => ({ status: "cancelled" }),
    also: async (inner, { after: row }) => {
      if (invited) await queueReservationMail(inner, "reservation.unpaid", row, { now });
    },
  });
  if (!change.ok || !invited) return;
  const row = change.after;
  after.push(() => {
    dispatchWebhook({ restaurantId: row.restaurantId, event: "reservation.updated", data: { reservation: row } });
    dispatchWebhook({ restaurantId: row.restaurantId, event: "reservation.cancelled", data: { reservation: row, source: "verification_expired" } });
  });
}
