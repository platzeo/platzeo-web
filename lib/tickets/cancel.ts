/**
 * What becomes of the money when a sign-up or an activity is cancelled or
 * fewer people come. One rule: until the deadline it goes back by itself.
 * After it, it stays when the guest cancels, and the restaurant decides when
 * it does (`keep`). The deadline is in terms.ts (`moneyBackUntil`).
 *
 * Called in the transaction of the change, after its row was locked.
 */
import { BillingError } from "@/lib/billing/errors";
import { recordPayment } from "@/lib/payments/settle";
import { paymentAfterCancel } from "@/lib/payments/follow";
import { lockLivePayment, mostToReturn, paymentOf, requestRefund, termsOf, type Conn, type Payment } from "@/lib/payments/store";
import { lockSubject, type TicketSubject } from "@/lib/payments/subjects";
import type { EventBy, Tx } from "@/lib/events";
import { moneyBackUntil, type Accepted, type Dated } from "./terms";

export type TicketChange = { by: EventBy; keep?: boolean; now: Date };

export const ticketStart = (s: TicketSubject) => (s.type === "signup" ? s.event.startsAt : s.row.startsAt);
export const datedNow = (s: TicketSubject): Dated => ({
  start: ticketStart(s),
  refundHours: s.type === "signup" ? s.event.refundHours : s.resource.cancellationHours,
  movedAt: s.type === "signup" ? s.event.movedAt : null,
});

/** Until when a guest gets the money back. */
export const freeUntil = (accepted: Accepted, subject: TicketSubject): Date => moneyBackUntil(accepted, datedNow(subject));

/**
 * Until when a guest can cancel an activity that has to be paid: always
 * while it is not, then as long as the money comes back, whatever the
 * restaurant has set since. Null: nothing was paid, its own rule holds.
 */
export async function cancelUntilOf(conn: Conn, subject: TicketSubject): Promise<Date | null> {
  const payment = await paymentOf(subject.type, subject.row.id, conn);
  if (payment?.status === "open") return ticketStart(subject);
  const accepted = payment?.status === "paid" ? await termsOf(conn, payment.id) : null;
  return accepted && freeUntil(accepted, subject);
}

/** Nobody of ours who is inside a restaurant gives its money back. */
export function onlyTheRestaurant(by: EventBy): void {
  if ("via" in by && by.via === "impersonation") {
    throw new BillingError("NOT_FOR_PLATFORM", "Hier geht Geld an Gäste zurück. Das kann nur das Restaurant selbst.", 403);
  }
}

async function livePayment(tx: Tx, subject: TicketSubject, now: Date): Promise<{ payment: Payment; late: boolean; centsPerPerson: number } | null> {
  const payment = await lockLivePayment(tx, subject.type, subject.row.id);
  const accepted = payment && (await termsOf(tx, payment.id));
  if (!accepted) return null;
  return { payment, late: now > freeUntil(accepted, subject), centsPerPerson: accepted.terms.centsPerPerson };
}

/** `subject.row` as it was before it was cancelled. */
export async function ticketCancelled(tx: Tx, subject: TicketSubject, change: TicketChange): Promise<void> {
  const live = await livePayment(tx, subject, change.now);
  if (!live) return;
  if (!(live.late && change.keep) && (await mostToReturn(tx, live.payment.id)) > 0) onlyTheRestaurant(change.by);
  await paymentAfterCancel(tx, live.payment, {
    late: live.late,
    byGuest: "guest" in change.by,
    keep: change.keep,
    declined: subject.row.status === "pending",
    now: change.now,
  });
}

/** Fewer people than were paid for. `subject.row` as it was before. */
export async function ticketSmaller(tx: Tx, subject: TicketSubject, partySize: number, change: TicketChange): Promise<number> {
  const live = await livePayment(tx, subject, change.now);
  if (live?.payment.status !== "paid" || (live.late && ("guest" in change.by || change.keep))) return 0;
  const { payment, centsPerPerson } = live;
  // What staff gave back before counts towards it.
  const paidFor = centsPerPerson * partySize;
  const cents = Math.min(centsPerPerson * (subject.row.partySize - partySize), (await mostToReturn(tx, payment.id)) - paidFor);
  if (cents <= 0) return 0;
  onlyTheRestaurant(change.by);
  await requestRefund(tx, payment, { amount: cents, reason: "fewer" });
  await recordPayment(tx, change.by, "payment.refund_requested", payment, subject, cents);
  return cents;
}

/** Money of a guest is still there for it: it is cancelled, never deleted. */
export async function holdsMoney(tx: Tx, type: TicketSubject["type"], id: string): Promise<boolean> {
  // In the order of everybody else, or two of us wait for each other.
  await lockSubject(tx, type, id);
  const payment = await lockLivePayment(tx, type, id);
  return !!payment && (payment.status === "open" || payment.paid > payment.refunded);
}
