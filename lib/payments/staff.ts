/**
 * What staff do with money: collect a fee from the card on file, and give
 * money back.
 *
 * Both say how much was collected or given back when the person looked
 * (`seen`). Two people who press at the same moment saw the same amount, so
 * the second one waits for the attempt of the first or is told that it is
 * done: one charge, one refund.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, paymentAttempts } from "@/lib/db/schema";
import { BillingError } from "@/lib/billing/errors";
import { zonedDateTime } from "@/lib/dates";
import type { EventBy } from "@/lib/events";
import { KEY_LIFETIME_MS, PATIENCE_MS, StripeAway, cancelAttempt, readAttempt, startAttempt } from "./attempts";
import { feeOf, formatCents, formatMoment } from "./guarantee";
import { guestHasUntil } from "./fee-due";
import { recordPayment } from "./settle";
import { bankDecides, correctedFeeIsOut, lockPayment, mostToReturn, newKey, openAttempt, paymentOfReservation, requestRefund, setPayment, type Payment } from "./store";
import { sendRefund } from "./refunds";
import { mostOfSubject } from "./subjects";

/** Who may collect a fee and give money back. Nobody who is inside a restaurant for the platform. */
export const mayMoveMoney = (ctx: { can(permission: "payments.manage"): boolean; via: string }): boolean =>
  ctx.can("payments.manage") && ctx.via !== "impersonation";

type Action = { restaurantId: string; paymentId: string; by: EventBy; userId: string | null; amount: number; seen: number };

/** Locked, and the restaurant's own: another one's is answered like a missing one. */
async function own(tx: Parameters<typeof lockPayment>[0], action: Action) {
  const locked = await lockPayment(tx, action.paymentId);
  if (!locked || locked.payment.restaurantId !== action.restaurantId) {
    throw new BillingError("PAYMENT_NOT_FOUND", "Zahlung nicht gefunden", 404);
  }
  if (!Number.isInteger(action.amount) || action.amount < 1) {
    throw new BillingError("INVALID_AMOUNT", "Bitte geben Sie einen Betrag ein.", 400);
  }
  return locked;
}

/** Before anything is asked of Stripe or said about the payment. */
async function checkFirst(action: Action): Promise<void> {
  const [payment] = await db.select({ restaurantId: guestPayments.restaurantId }).from(guestPayments).where(eq(guestPayments.id, action.paymentId));
  if (!payment || payment.restaurantId !== action.restaurantId) throw new BillingError("PAYMENT_NOT_FOUND", "Zahlung nicht gefunden", 404);
  if ("via" in action.by && action.by.via === "impersonation") {
    throw new BillingError("NOT_FOR_PLATFORM", "Gebühren einziehen und erstatten kann nur das Restaurant selbst.", 403);
  }
}

/** Collect a fee for a no-show or a late cancellation. */
export async function collectFee(action: Action & { now?: Date }): Promise<{ payment: Payment; waitsForGuestUntil: Date | null }> {
  const now = action.now ?? new Date();
  await checkFirst(action);
  // What became of an earlier one: withdrawn, it has to end before a new one
  // starts, and one whose answer got lost may have gone through.
  const earlier = await openAttempt(db, action.paymentId);
  if (earlier?.purpose === "collect" && (earlier.withdrawnAt || !earlier.stripeIntentId)) {
    const unlessAway = (err: unknown) => {
      if (!(err instanceof StripeAway)) throw err;
    };
    if (earlier.withdrawnAt) await cancelAttempt(earlier.id, { waitMs: PATIENCE_MS }).catch(unlessAway);
    else {
      const found = await readAttempt(earlier.id, { waitMs: PATIENCE_MS }).catch(unlessAway);
      // This is what they pressed for.
      if (found?.status === "succeeded" && earlier.amount === action.amount) return collected(action.paymentId, earlier.id);
    }
  }
  const attemptId = await db.transaction(async (tx) => {
    const { payment, subject, reservation } = await own(tx, action);
    if (await correctedFeeIsOut(tx, payment.id)) {
      throw new BillingError("REFUND_FIRST", "Die frühere Gebühr ist noch nicht erstattet. Erst danach ist eine neue möglich.", 409);
    }
    const running = await openAttempt(tx, payment.id);
    if (running?.withdrawnAt) {
      throw new BillingError("COLLECTION_ENDING", "Die frühere Gebühr wird bei Stripe noch beendet. Bitte versuchen Sie es gleich noch einmal.", 409);
    }
    // It waits for the guest: the second person reads the same as the first.
    if (running?.purpose === "collect" && running.amount === action.amount && running.stripeIntentId) return running.id;
    if (payment.kind !== "card" || !["secured", "paid"].includes(payment.status) || payment.endedAt || !payment.stripePaymentMethodId || payment.cardRemovedAt) {
      throw new BillingError("NO_CARD", "Zu dieser Reservierung ist keine Karte hinterlegt.", 409);
    }
    // Cancelled in time, the card would be gone (follow.ts).
    if (reservation?.status !== "no_show" && reservation?.status !== "cancelled") {
      throw new BillingError("NOT_A_NO_SHOW", "Eine Gebühr ist nur bei einem No-Show oder einer späten Absage möglich.", 409);
    }
    if (now < zonedDateTime(reservation.date, reservation.time.slice(0, 5))) {
      throw new BillingError("TOO_EARLY", "Eine Gebühr kann erst eingezogen werden, wenn der Besuch begonnen hätte.", 409);
    }
    if (!payment.chargeableUntil || now > payment.chargeableUntil) {
      throw new BillingError("TOO_LATE", "Eine Gebühr kann nur bis 24 Stunden nach dem Besuch eingezogen werden.", 409);
    }
    if (running?.purpose === "collect" && running.amount === action.amount) {
      // Pressed again after a lost answer: the same attempt with the same key.
      await tx.update(paymentAttempts).set({ expiresAt: guestHasUntil(now) }).where(eq(paymentAttempts.id, running.id));
      return running.id;
    }
    if (running || payment.paid !== action.seen) {
      throw new BillingError("PAYMENT_CHANGED", "Hier wurde inzwischen etwas geändert. Bitte prüfen Sie den neuen Stand.", 409);
    }
    const most = payment.amount - payment.taken;
    if (action.amount > most) {
      throw new BillingError(
        "AMOUNT_TOO_HIGH",
        most > 0 ? `Es können höchstens ${formatCents(most, "de")} eingezogen werden.` : "Der vereinbarte Betrag ist schon eingezogen.",
        409,
      );
    }
    const [attempt] = await tx
      .insert(paymentAttempts)
      .values({
        paymentId: payment.id,
        purpose: "collect",
        amount: action.amount,
        fee: feeOf(action.amount),
        idempotencyKey: newKey(),
        expiresAt: guestHasUntil(now),
        createdBy: action.userId,
      })
      .returning();
    await recordPayment(tx, action.by, "payment.collect_started", payment, subject, action.amount);
    return attempt.id;
  });

  try {
    if (!(await startAttempt(attemptId))) {
      const [attempt] = await db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
      if (attempt.state === "failed") {
        throw new BillingError("STRIPE_REFUSED", "Stripe hat die Gebühr nicht angenommen. Es wurde nichts eingezogen.", 502);
      }
      // Too old to be sent again, too young to be sure that nothing was charged.
      const from = new Date(attempt.createdAt.getTime() + KEY_LIFETIME_MS);
      throw new BillingError("STRIPE_AWAY", `Stripe hat auf den letzten Versuch nicht geantwortet. Ein neuer ist ab ${formatMoment(from, "de")} möglich.`, 503);
    }
  } catch (err) {
    // The attempt stands. Pressed again it is the same charge, not a second one;
    // the worker takes over what Stripe did, but charges nobody.
    if (!(err instanceof StripeAway)) throw err;
    console.error("[payments] no answer from Stripe to a collection:", err);
    throw new BillingError(
      "STRIPE_AWAY",
      "Stripe antwortet gerade nicht. Bitte versuchen Sie es gleich noch einmal. Eingezogen wird nur einmal.",
      503,
    );
  }
  return collected(action.paymentId, attemptId);
}

async function collected(paymentId: string, attemptId: string): Promise<{ payment: Payment; waitsForGuestUntil: Date | null }> {
  const [payment] = await db.select().from(guestPayments).where(eq(guestPayments.id, paymentId));
  const [attempt] = await db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
  return { payment, waitsForGuestUntil: attempt.state === "open" ? attempt.expiresAt : null };
}

/** A deposit was taken off the bill, or not after all. Anybody who works with reservations marks it. */
export async function markDeducted(action: { restaurantId: string; reservationId: string; by: EventBy; userId: string | null; deducted: boolean }): Promise<void> {
  await db.transaction(async (tx) => {
    const found = await paymentOfReservation(action.reservationId, tx);
    const locked = found && (await lockPayment(tx, found.id));
    if (!locked || locked.payment.restaurantId !== action.restaurantId) throw new BillingError("PAYMENT_NOT_FOUND", "Zahlung nicht gefunden", 404);
    const { payment, subject } = locked;
    if (payment.kind !== "deposit" || payment.paid <= payment.refunded) {
      throw new BillingError("NO_DEPOSIT", "Zu dieser Reservierung gibt es keine Anzahlung.", 409);
    }
    if ((payment.deductedAt !== null) === action.deducted) return;
    await setPayment(tx, payment.id, { deductedAt: action.deducted ? new Date() : null, deductedBy: action.deducted ? action.userId : null });
    await recordPayment(tx, action.by, action.deducted ? "payment.deducted" : "payment.not_deducted", payment, subject, payment.paid - payment.refunded);
  });
}

/** Give back a fee, a deposit or a paid ticket, in full or in part. */
export async function refundPayment(action: Action & { note?: string | null }): Promise<Payment> {
  await checkFirst(action);
  const rows = await db.transaction(async (tx) => {
    const { payment, subject } = await own(tx, action);
    if (payment.refunded !== action.seen) {
      throw new BillingError("PAYMENT_CHANGED", "Hier wurde inzwischen etwas geändert. Bitte prüfen Sie den neuen Stand.", 409);
    }
    if (await bankDecides(tx, payment.id)) {
      throw new BillingError(
        "DISPUTE_OPEN",
        "Der Gast hat diese Zahlung bei der Bank beanstandet. Bis zur Entscheidung kann nichts erstattet werden.",
        409,
      );
    }
    const most = await mostOfSubject(tx, payment, await mostToReturn(tx, payment.id));
    if (action.amount > most) {
      throw new BillingError(
        "AMOUNT_TOO_HIGH",
        most > 0 ? `Es können höchstens ${formatCents(most, "de")} erstattet werden.` : "Es ist nichts zu erstatten.",
        409,
      );
    }
    const requested = await requestRefund(tx, payment, { amount: action.amount, reason: "staff", note: action.note, createdBy: action.userId });
    await recordPayment(tx, action.by, "payment.refund_requested", payment, subject, action.amount);
    return requested;
  });
  for (const { id } of rows) {
    // Written down, so it goes out later when Stripe does not answer now.
    await sendRefund(id, { waitMs: PATIENCE_MS }).catch((err: unknown) => {
      if (!(err instanceof StripeAway)) throw err;
    });
  }
  const [payment] = await db.select().from(guestPayments).where(eq(guestPayments.id, action.paymentId));
  return payment;
}
