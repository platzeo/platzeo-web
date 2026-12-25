/**
 * What Stripe says about an intent becomes the state of the payment. The one
 * place where a payment is settled or runs out, for events, for our own
 * questions and for the cron alike.
 *
 *  - Everything happens under the locks of store.ts, on fresh rows.
 *  - An attempt that succeeded or was cancelled at Stripe stays that way,
 *    whatever arrives later. So the order of events does not matter.
 *  - A payment wins over an expiry: as long as nobody ended it, money that
 *    arrives confirms the reservation, also after the 15 minutes.
 *  - A cancellation by a person wins over a payment: the money goes back. So
 *    does what a collection brings in that was withdrawn or given up.
 *
 * What has to happen after the commit (webhooks) is handed to the caller.
 */
import { eq, or } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { guestPayments, guests, paymentAccounts, paymentAttempts, type reservations } from "@/lib/db/schema";
import { PermanentBillingError } from "@/lib/billing/errors";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { actionLabel } from "@/lib/events/catalogue";
import { recordReservationPaid, reservationLabel } from "@/lib/events/reservations";
import { queueReservationMail } from "@/lib/events/mail/guest-queue";
import type { MailRequest } from "@/lib/events/mail/kinds";
import { changeReservationIn } from "@/lib/reservation-change";
import { dispatchWebhook } from "@/lib/webhooks";
import { andThen, announce, type AfterCommit } from "./announce";
import { feeIsDue, guestHasUntil } from "./fee-due";
import { formatCents } from "./guarantee";
import { shareChanged } from "./our-share";
import { lockPayment, requestRefund, setPayment, termsOf, wakePaymentWork, type Attempt, type Payment } from "./store";

type Reservation = typeof reservations.$inferSelect;
type Intent = Stripe.PaymentIntent | Stripe.SetupIntent;

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  !ref ? null : typeof ref === "string" ? ref : ref.id;

const STATE: Partial<Record<Intent["status"], Attempt["state"]>> = {
  succeeded: "succeeded",
  canceled: "canceled",
  processing: "processing",
};

/** The attempt an intent belongs to: by its id, or by the name we gave it when the answer got lost. */
async function attemptOf(tx: Tx, stripeAccount: string, intent: Intent): Promise<Attempt | null> {
  const named = intent.metadata?.attempt;
  const [row] = await tx
    .select({ attempt: paymentAttempts, stripeAccount: paymentAccounts.stripeAccountId })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(
      named && /^[0-9a-f-]{36}$/.test(named)
        ? or(eq(paymentAttempts.stripeIntentId, intent.id), eq(paymentAttempts.id, named))
        : eq(paymentAttempts.stripeIntentId, intent.id),
    )
    .limit(1);
  if (!row) return null;
  if (row.stripeAccount !== stripeAccount || (row.attempt.stripeIntentId ?? intent.id) !== intent.id) {
    throw new PermanentBillingError(`intent ${intent.id} does not belong to attempt ${row.attempt.id}`);
  }
  return row.attempt;
}

/** Take over the state of `intent`. False: it is none of ours. */
export async function applyIntentIn(
  tx: Tx,
  stripeAccount: string,
  intent: Intent,
  after: AfterCommit,
  now: Date = new Date(),
): Promise<boolean> {
  const known = await attemptOf(tx, stripeAccount, intent);
  if (!known) return false;
  const locked = await lockPayment(tx, known.paymentId);
  const [attempt] = await tx.select().from(paymentAttempts).where(eq(paymentAttempts.id, known.id)).for("update");
  if (!locked || !attempt) return false;
  if (attempt.state === "succeeded" || attempt.state === "canceled") return true;

  if (intent.object === "payment_intent" && (intent.amount !== attempt.amount || intent.currency !== locked.payment.currency)) {
    throw new PermanentBillingError(
      `intent ${intent.id}: ${intent.amount} ${intent.currency}, expected ${attempt.amount} ${locked.payment.currency}`,
    );
  }

  const said = STATE[intent.status] ?? "open";
  // Given up here: only its end counts, and another collection may be running.
  const givenUp = attempt.state === "failed";
  const state = givenUp && said !== "succeeded" && said !== "canceled" ? "failed" : said;
  const over = state === "succeeded" || state === "canceled";
  const withdrawnAt = attempt.withdrawnAt ?? (givenUp && attempt.purpose === "collect" ? now : null);
  // The bank declined or wants to hear from the guest, at once or after a
  // while. One mail per collection.
  const asksGuest =
    attempt.purpose === "collect" &&
    state === "open" &&
    !attempt.guestAskedAt &&
    !withdrawnAt &&
    feeIsDue(locked.payment, locked.reservation);
  const problem = intent.object === "payment_intent" ? intent.last_payment_error : intent.last_setup_error;
  await tx
    .update(paymentAttempts)
    .set({
      stripeIntentId: intent.id,
      state,
      errorCode: state === "succeeded" ? null : (problem?.decline_code ?? problem?.code ?? attempt.errorCode),
      endedAt: over ? now : givenUp ? attempt.endedAt : null,
      withdrawnAt,
      // The guest has seven days, counted again when the mail has left.
      ...(asksGuest ? { expiresAt: guestHasUntil(now), guestAskedAt: now } : {}),
      updatedAt: now,
    })
    .where(eq(paymentAttempts.id, attempt.id));
  if (asksGuest && locked.reservation) {
    await recordPayment(tx, { system: "stripe" }, "payment.waits_for_guest", locked.payment, locked.reservation, attempt.amount);
    await queueReservationMail(tx, "reservation.fee", locked.reservation, { moment: attempt.id, now });
    // The card is of no use any more, the guest enters one on the page.
    await wakePaymentWork(tx);
  }
  // Declined after it was withdrawn: the worker ends it.
  if (withdrawnAt && state === "open" && attempt.state !== "open") await wakePaymentWork(tx);
  if (!over) return true;
  // The fees of the money that came in are read next.
  if (state === "succeeded" && attempt.purpose !== "setup") await shareChanged(tx, attempt.id);

  if (attempt.purpose === "collect") {
    await collectionOver(tx, locked.payment, locked.reservation, { ...attempt, withdrawnAt }, state === "succeeded", after, now);
  } else if (state === "succeeded") {
    await setPayment(tx, locked.payment.id, {
      settledAt: now,
      stripeCustomerId: idOf(intent.customer) ?? locked.payment.stripeCustomerId,
      stripePaymentMethodId: idOf(intent.payment_method),
    });
    await guestHasPaid(tx, locked.payment, locked.reservation, after, now);
  } else if (locked.payment.status === "open") {
    await endHold(tx, locked.payment, locked.reservation, "expired", now);
  }
  return true;
}

export async function applyIntent(stripeAccount: string, intent: Intent): Promise<void> {
  await andThen((tx, after) => applyIntentIn(tx, stripeAccount, intent, after));
}

const waitsForPayment = (r: Reservation | null): r is Reservation =>
  r?.status === "pending" && r.waitingFor === "payment";

async function guestOf(tx: Tx, reservation: Reservation) {
  const [guest] = await tx.select().from(guests).where(eq(guests.id, reservation.guestId)).limit(1);
  return guest ?? null;
}

/** The card is saved or the deposit is there. */
async function guestHasPaid(
  tx: Tx,
  payment: Payment,
  reservation: Reservation | null,
  after: AfterCommit,
  now: Date,
): Promise<void> {
  if (payment.status === "open" && waitsForPayment(reservation)) {
    await setPayment(tx, payment.id, { status: payment.kind === "card" ? "secured" : "paid", holdUntil: null, giveUpAt: null });
    await goAhead(tx, payment, reservation, after, now);
    announce(after, payment.kind === "card" ? "payment.card_saved" : "payment.paid", payment.id, payment.amount);
    return;
  }
  // The table went to somebody else, or a person cancelled meanwhile.
  if (payment.status === "open") await setPayment(tx, payment.id, { status: "expired", endedAt: now });
  if (payment.kind === "deposit") {
    const [fresh] = await tx.select().from(guestPayments).where(eq(guestPayments.id, payment.id));
    await requestRefund(tx, fresh, { amount: fresh.paid - fresh.refunded, reason: "late" });
  } else {
    await wakePaymentWork(tx);
  }
}

/**
 * The reservation no longer waits for the guest: confirmed, or a request for
 * the restaurant. From now on it exists for everybody: the activity log, the
 * devices, the mails and the webhooks.
 */
async function goAhead(tx: Tx, payment: Payment, reservation: Reservation, after: AfterCommit, now: Date): Promise<void> {
  const accepted = await termsOf(tx, payment.id);
  const guest = await guestOf(tx, reservation);
  const change = await changeReservationIn(tx, {
    restaurantId: reservation.restaurantId,
    id: reservation.id,
    by: { guest },
    now,
    settlesPayment: true,
    record: false,
    patch: () => (accepted?.terms.request ? { status: "pending", waitingFor: "request" } : { status: "confirmed" }),
    also: async (inner, { before, after: row }) => {
      await recordReservationPaid({ guest }, { before, after: row, guest, kind: payment.status === "skipped" ? "skipped" : payment.kind }, inner);
      await queueReservationMail(inner, row.status === "confirmed" ? "reservation.confirmed" : "reservation.received", row, { now });
    },
  });
  if (!change.ok) throw new Error(`reservation ${reservation.id} could not go ahead: ${change.reason}`);
  const row = change.after;
  const { restaurantId } = row;
  after.push(() => {
    // The booking made both rows in one transaction, so their times are the same.
    if (guest && guest.createdAt.getTime() === row.createdAt.getTime()) {
      dispatchWebhook({ restaurantId, event: "guest.created", data: { guest } });
    }
    dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation: row, guest } });
    if (row.status === "confirmed") {
      dispatchWebhook({ restaurantId, event: "reservation.confirmed", data: { reservation: row, guest } });
    }
  });
}

/** The payment will not come: the table is free again. Nobody has heard of the booking, so nobody is told. */
async function endHold(
  tx: Tx,
  payment: Payment,
  reservation: Reservation | null,
  status: "expired" | "cancelled",
  now: Date,
): Promise<void> {
  // First, or the change below would find a payment to end.
  await setPayment(tx, payment.id, { status, endedAt: now });
  if (!waitsForPayment(reservation)) return;
  await changeReservationIn(tx, {
    restaurantId: reservation.restaurantId,
    id: reservation.id,
    by: { system: "system" },
    now,
    settlesPayment: true,
    record: { expired: "payment" },
    patch: () => ({ status: "cancelled" }),
  });
}

/** The payment is given up although Stripe has not ended it. What comes later goes back. */
export async function giveUpHold(paymentId: string, now: Date = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    const locked = await lockPayment(tx, paymentId);
    if (locked?.payment.status !== "open") return false;
    await endHold(tx, locked.payment, locked.reservation, "expired", now);
    return true;
  });
}

/**
 * The restaurant's account cannot take payments: the reservation goes
 * through without a guarantee, and says so (`skipped`).
 */
export async function goWithoutGuarantee(paymentId: string, now: Date = new Date()): Promise<boolean> {
  return andThen(async (tx, after) => {
    const locked = await lockPayment(tx, paymentId);
    if (locked?.payment.status !== "open" || !waitsForPayment(locked.reservation)) return false;
    await setPayment(tx, paymentId, { status: "skipped", endedAt: now });
    await goAhead(tx, { ...locked.payment, status: "skipped" }, locked.reservation, after, now);
    return true;
  });
}

async function collectionOver(
  tx: Tx,
  payment: Payment,
  reservation: Reservation | null,
  attempt: Attempt,
  paid: boolean,
  after: AfterCommit,
  now: Date,
): Promise<void> {
  await recordPayment(tx, { system: "stripe" }, paid ? "payment.collected" : "payment.not_collected", payment, reservation, attempt.amount);
  if (!paid) return;
  // Staff may have taken the no-show back, or the restaurant has cancelled,
  // while Stripe was charging the card.
  if (!attempt.withdrawnAt && feeIsDue(payment, reservation)) {
    await setPayment(tx, payment.id, { status: "paid", settledAt: payment.settledAt ?? now });
    announce(after, "payment.collected", payment.id, attempt.amount);
    if (reservation) await queueReservationMail(tx, "reservation.charged", reservation, { moment: attempt.id, attemptId: attempt.id, now });
  } else await requestRefund(tx, payment, { amount: attempt.amount, reason: "corrected", attemptId: attempt.id });
}

/** One line in the activity log about money, named after the reservation. */
export async function recordPayment(
  tx: Tx,
  by: EventBy,
  action: "payment.collect_started" | "payment.waits_for_guest" | "payment.collected" | "payment.not_collected" | "payment.refund_requested" | "payment.refunded" | "payment.refund_failed" | "payment.disputed" | "payment.deducted" | "payment.not_deducted",
  payment: Payment,
  reservation: Reservation | null,
  cents: number,
  mail?: MailRequest,
): Promise<void> {
  if (!payment.restaurantId) return;
  const label = reservation ? reservationLabel(reservation, await guestOf(tx, reservation)) : null;
  await recordEvent(
    by,
    {
      action,
      restaurantId: payment.restaurantId,
      entity: { type: "reservation", id: payment.subjectId, label },
      summary: `${actionLabel(action)}, ${formatCents(cents, "de")}${label ? `: ${label}` : ""}`,
      meta: { cents },
      realtime: reservation ? { date: reservation.date } : {},
      mail,
    },
    tx,
  );
}
