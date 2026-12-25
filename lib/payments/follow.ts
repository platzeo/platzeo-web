/**
 * What a change of a reservation means for its payment. Called by
 * changeReservationIn in the transaction of the change, with the reservation
 * locked; the payment is locked after it.
 *
 *  - Cancelled while the payment is still open: the payment ends. Money that
 *    arrives all the same goes back (settle.ts).
 *  - Cancelled by the guest until the deadline, or by the restaurant at any
 *    time: the card is removed, a deposit goes back.
 *    A fee that was collected goes back only if somebody who may give money
 *    back does it (`refundFee`), here as below.
 *  - Cancelled by the guest after the deadline: nothing. The card can be
 *    charged, the deposit stays. The restaurant can keep it for a
 *    cancellation of its own as well (`keep`), for a guest who phoned.
 *  - No no-show any more, no longer cancelled, moved, or with fewer guests: a
 *    collection that is still open is withdrawn for good. What it brings in
 *    all the same goes back (settle.ts), also when the guest is marked as a
 *    no-show again. That starts a new one.
 *    What was collected already goes back only if staff say so (`refundFee`).
 *  - A smaller party lowers what a card can be charged at most. A deposit
 *    that was paid stays as it is.
 *  - A new time moves how long a fee can be collected. The deadline stays the
 *    one the guest accepted.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { guestPayments, paymentAttempts, type reservations } from "@/lib/db/schema";
import { zonedDateTime } from "@/lib/dates";
import type { EventBy, Tx } from "@/lib/events";
import { chargeableUntil } from "./guarantee";
import {
  OPEN_ATTEMPTS,
  lockLivePayment,
  mostToReturn,
  requestRefund,
  setPayment,
  termsOf,
  wakePaymentWork,
  type Payment,
} from "./store";
import { recordPayment } from "./settle";

type Reservation = typeof reservations.$inferSelect;

/** A fee can be collected for it: nobody came, or the guest cancelled too late (in time, the payment has ended). */
const allowsFee = (status: Reservation["status"]) => status === "no_show" || status === "cancelled";

export async function paymentFollows(
  tx: Tx,
  change: { before: Reservation; after: Reservation; by: EventBy; keep?: boolean; refundFee?: boolean; now: Date },
): Promise<void> {
  const { before, after, now } = change;
  const cancelled = after.status === "cancelled" && before.status !== "cancelled";
  const moved = after.date !== before.date || after.time !== before.time;
  const feeEnds = allowsFee(before.status) && !allowsFee(after.status);
  if (!cancelled && !moved && !feeEnds && after.partySize >= before.partySize) return;

  const payment = await lockLivePayment(tx, "reservation", after.id);
  if (!payment) return;

  if (!cancelled) {
    if (payment.kind !== "card") return;
    await withdrawCollection(tx, payment.id, now);
    if (feeEnds && change.refundFee) await refundFee(tx, payment, change);
    // Its time is over and the card is being removed: it cannot be prolonged.
    if (payment.endedAt) return;
    const accepted = await termsOf(tx, payment.id);
    const most = Math.min(payment.amount, (accepted?.terms.centsPerPerson ?? payment.amount) * after.partySize);
    // Without what was withdrawn just now.
    const [{ taken }] = await tx.select({ taken: guestPayments.taken }).from(guestPayments).where(eq(guestPayments.id, payment.id));
    await setPayment(tx, payment.id, {
      amount: Math.max(most, taken, 1),
      chargeableUntil: chargeableUntil(zonedDateTime(after.date, after.time.slice(0, 5))),
    });
    return;
  }

  const accepted = await termsOf(tx, payment.id);
  await paymentAfterCancel(tx, payment, {
    late: !!accepted && now.getTime() > Date.parse(accepted.terms.deadline),
    byGuest: "guest" in change.by,
    keep: change.keep,
    refundFee: change.refundFee,
    declined: before.status === "pending",
    now,
  });
}

/**
 * What was booked is cancelled, whatever it was: an open payment ends, a card
 * is removed and money goes back, unless it is `late` and the guest cancels
 * or the restaurant keeps it.
 */
export async function paymentAfterCancel(
  tx: Tx,
  payment: Payment,
  { late, byGuest, keep, refundFee, declined, now }: { late: boolean; byGuest: boolean; keep?: boolean; refundFee?: boolean; declined: boolean; now: Date },
): Promise<void> {
  if (payment.status === "open") {
    await setPayment(tx, payment.id, { status: "cancelled", endedAt: now });
    await wakePaymentWork(tx);
    return;
  }

  if (late && (byGuest || keep)) return;

  const rest = await mostToReturn(tx, payment.id);
  if (rest > 0 && (payment.kind !== "card" || refundFee)) {
    await requestRefund(tx, payment, { amount: rest, reason: declined ? "declined" : "cancelled" });
  }
  if (payment.kind === "card") {
    await withdrawCollection(tx, payment.id, now);
    await setPayment(tx, payment.id, { status: "released", endedAt: now });
    await wakePaymentWork(tx);
  }
}

/** The no-show was a mistake: what was collected for it goes back in full, and does not count against a later one. */
async function refundFee(tx: Tx, payment: Payment, { after, by, now }: { after: Reservation; by: EventBy; now: Date }): Promise<void> {
  const rest = await mostToReturn(tx, payment.id);
  if (rest === 0) return;
  await requestRefund(tx, payment, { amount: rest, reason: "corrected" });
  await tx
    .update(paymentAttempts)
    .set({ withdrawnAt: now, updatedAt: now })
    .where(and(eq(paymentAttempts.paymentId, payment.id), eq(paymentAttempts.purpose, "collect"), eq(paymentAttempts.state, "succeeded")));
  if (!payment.endedAt && !payment.cardRemovedAt) await setPayment(tx, payment.id, { status: "secured" });
  await recordPayment(tx, by, "payment.refund_requested", payment, { type: "reservation", row: after }, rest);
}

/** The worker cancels it at Stripe. */
async function withdrawCollection(tx: Tx, paymentId: string, now: Date): Promise<void> {
  const withdrawn = await tx
    .update(paymentAttempts)
    .set({ withdrawnAt: now, updatedAt: now })
    .where(
      and(
        eq(paymentAttempts.paymentId, paymentId),
        eq(paymentAttempts.purpose, "collect"),
        inArray(paymentAttempts.state, [...OPEN_ATTEMPTS]),
        isNull(paymentAttempts.withdrawnAt),
      ),
    )
    .returning({ id: paymentAttempts.id });
  if (withdrawn.length > 0) await wakePaymentWork(tx);
}
