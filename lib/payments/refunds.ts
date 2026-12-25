/**
 * Sending money back: one row, one refund at Stripe, whatever happens to the
 * answers. Under the lease of the row, and each time in this order: take over
 * what Stripe has of disputes and refunds of the payment, look whether this
 * row is among them (its id is in the metadata), then read amount and state
 * again under the lock and send.
 *
 * When Stripe's answer got lost the lease runs out by itself. Until then the
 * request has arrived or is dead, and the next look finds it.
 */
import { eq, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { guestPayments, paymentAccounts, paymentAttempts, paymentRefunds } from "@/lib/db/schema";
import { loggable } from "@/lib/stripe-error";
import { andThen } from "./announce";
import { KEY_LIFETIME_MS, isRefusal } from "./attempts";
import { paymentsStripe } from "./config";
import { awayIfStripe, underLease, type Lease } from "./lease";
import { applyRefund, disputeReported, refundReported } from "./money-back";
import { bankDecides, lockPayment, newKey, returnable, type Refund } from "./store";
import { subjectMoneyMoved } from "./subjects";

type AtStripe = { account: string; intent: string };

/** `waitMs`: for somebody who waits for it while the worker may be sending it. */
export const sendRefund = (refundId: string, options: { waitMs?: number } = {}): Promise<void> =>
  underLease(paymentRefunds, refundId, (lease) => send(refundId, lease), { ...options, keepWhenAway: true });

async function send(refundId: string, lease: Lease): Promise<void> {
  const [row] = await db
    .select({ state: paymentRefunds.state, account: paymentAccounts.stripeAccountId, intent: paymentAttempts.stripeIntentId })
    .from(paymentRefunds)
    .innerJoin(paymentAttempts, eq(paymentAttempts.id, paymentRefunds.attemptId))
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(eq(paymentRefunds.id, refundId));
  if (row?.state !== "requested") return;
  const at = { account: row.account!, intent: row.intent! };
  await noteDisputes(at);
  await noteRefunds(at);
  const refund = await ready(refundId, lease);
  if (!refund) return;

  let answer: Stripe.Refund;
  try {
    answer = await paymentsStripe().refunds.create(
      {
        payment_intent: at.intent,
        amount: refund.amount,
        refund_application_fee: true,
        metadata: { refund: refund.id, payment: refund.paymentId },
      },
      { stripeAccount: at.account, idempotencyKey: refund.idempotencyKey },
    );
  } catch (err) {
    if (!isRefusal(err)) throw awayIfStripe(err);
    // A dispute that opened or was lost since we asked: the row waits, or
    // goes out with what is left.
    await noteDisputes(at);
    await noteRefunds(at);
    if (await changedMeanwhile(refund)) return;
    // The bank is asking and Stripe wants the answer first. Again in an hour:
    // the lease is not given back, and the next try is a new request.
    if (err.code === "charge_disputed") {
      await db
        .update(paymentRefunds)
        .set({ idempotencyKey: newKey(), leasedUntil: sql`now() + interval '1 hour'` })
        .where(eq(paymentRefunds.id, refund.id));
      return;
    }
    console.error(`[payments] Stripe refused refund ${refund.id}:`, loggable(err));
    await andThen((tx, after) => applyRefund(tx, refund.id, { state: "failed", errorCode: err.code ?? err.type }, after));
    return;
  }
  await andThen((tx, after) => applyRefund(tx, refund.id, answer, after));
}

/**
 * The row as it is sent now, or null: it has gone out, the bank decides
 * first, or the guest has the money already. Never more than is left of the
 * payment. Stripe remembers a key with its amount and forgets it after a
 * day, so a changed amount and an old row get a new one.
 */
async function ready(refundId: string, lease: Lease): Promise<Refund | null> {
  return db.transaction(async (tx) => {
    const [seen] = await tx.select({ paymentId: paymentRefunds.paymentId }).from(paymentRefunds).where(eq(paymentRefunds.id, refundId));
    const { payment } = (await lockPayment(tx, seen.paymentId))!;
    const [refund] = await tx.select().from(paymentRefunds).where(eq(paymentRefunds.id, refundId));
    if (refund.state !== "requested" || (await bankDecides(tx, refund.paymentId))) return null;
    const left = (await returnable(tx, refund.paymentId, refund.id)).find((r) => r.attemptId === refund.attemptId)?.amount ?? 0;
    const amount = Math.min(refund.amount, left);
    const now = new Date();
    if (amount <= 0) {
      await tx.update(paymentRefunds).set({ state: "canceled", errorCode: "nothing_left", updatedAt: now }).where(eq(paymentRefunds.id, refundId));
      await subjectMoneyMoved(tx, payment);
      return null;
    }
    await lease.renew(tx);
    if (amount === refund.amount && now.getTime() - refund.createdAt.getTime() < KEY_LIFETIME_MS) return refund;
    const [fresh] = await tx
      .update(paymentRefunds)
      .set({ amount, idempotencyKey: newKey(), createdAt: now, updatedAt: now })
      .where(eq(paymentRefunds.id, refundId))
      .returning();
    if (amount !== refund.amount) await subjectMoneyMoved(tx, payment);
    return fresh;
  });
}

async function changedMeanwhile(refund: Refund): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockPayment(tx, refund.paymentId);
    if (await bankDecides(tx, refund.paymentId)) return true;
    const left = (await returnable(tx, refund.paymentId, refund.id)).find((r) => r.attemptId === refund.attemptId)?.amount ?? 0;
    return left < refund.amount;
  });
}

/** Take over the disputes Stripe has for a payment. */
export async function noteDisputes({ account, intent }: AtStripe): Promise<void> {
  try {
    for await (const dispute of paymentsStripe().disputes.list({ payment_intent: intent, limit: 100 }, { stripeAccount: account })) {
      await andThen((tx, after) => disputeReported(tx, account, dispute, intent, after));
    }
  } catch (err) {
    throw awayIfStripe(err);
  }
}

/** Take over the refunds Stripe has for a payment: ours whose answer got lost, and those from the restaurant's dashboard. */
export async function noteRefunds({ account, intent }: AtStripe): Promise<void> {
  try {
    for await (const refund of paymentsStripe().refunds.list({ payment_intent: intent, limit: 100 }, { stripeAccount: account })) {
      await andThen((tx, after) => refundReported(tx, account, refund, intent, after));
    }
  } catch (err) {
    throw awayIfStripe(err);
  }
}
