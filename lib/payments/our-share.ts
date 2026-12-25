/**
 * The fees of a payment as Stripe has them: what Stripe keeps, and what went
 * back of our share. Stripe counts the second on the application fee, for
 * refunds and for what we return after a lost dispute, and that number is
 * ours. Read when the money came in, again after every refund and dispute
 * (`fee_unread`), and every night.
 */
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { guestPayments, paymentAccounts, paymentAttempts, paymentDisputes, paymentFeeReturns } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { paymentsStripe } from "./config";
import { awayIfStripe, underLease } from "./lease";
import { wakePaymentWork, type Attempt } from "./store";

/** Money came in, went back or came again: the payment is locked, the worker reads the fees. */
export async function shareChanged(tx: Tx, attemptId: string): Promise<void> {
  await tx.update(paymentAttempts).set({ feeUnread: true, updatedAt: new Date() }).where(eq(paymentAttempts.id, attemptId));
  await wakePaymentWork(tx);
}

/** Under the lease of the attempt: our share of a lost dispute goes back once, and the numbers are read. */
export const readShare = (attemptId: string): Promise<void> =>
  underLease(paymentAttempts, attemptId, async () => {
    // First: what changes while we read is read again.
    const [attempt] = await db.update(paymentAttempts).set({ feeUnread: false }).where(eq(paymentAttempts.id, attemptId)).returning();
    if (!attempt.stripeIntentId) return;
    try {
      const fees = await settle(attempt);
      await db
        .update(paymentAttempts)
        // Stripe does not show the fee yet: later.
        .set(fees ?? { feeUnread: true })
        .where(eq(paymentAttempts.id, attemptId));
    } catch (err) {
      await db.update(paymentAttempts).set({ feeUnread: true }).where(eq(paymentAttempts.id, attemptId));
      throw awayIfStripe(err);
    }
  });

async function settle({ id: attemptId, stripeIntentId, amount: paid, fee: share }: Attempt): Promise<{ stripeFee: number; feeReturned: number } | null> {
  const stripe = paymentsStripe();
  const [{ account }] = await db
    .select({ account: paymentAccounts.stripeAccountId })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(eq(paymentAttempts.id, attemptId));
  const on = { stripeAccount: account! };
  const payment = await stripe.paymentIntents.retrieve(stripeIntentId!, { expand: ["latest_charge.balance_transaction"] }, on);
  const charge = payment.latest_charge as Stripe.Charge | null;
  const booked = charge?.balance_transaction as Stripe.BalanceTransaction | null;
  if (!charge || !booked) return null;
  let stripeFee = booked.fee_details.filter((f) => f.type !== "application_fee").reduce((sum, f) => sum + f.amount, 0);
  // A dispute costs a fee of its own.
  for await (const dispute of stripe.disputes.list({ payment_intent: payment.id, limit: 100 }, on)) {
    stripeFee += dispute.balance_transactions.reduce((sum, b) => sum + b.fee, 0);
  }
  const known = charge.application_fee;
  if (!known) return share === 0 ? { stripeFee, feeReturned: 0 } : null;
  // The fee itself belongs to our account, not to the restaurant's.
  const feeId = typeof known === "string" ? known : known.id;
  let fee = await stripe.applicationFees.retrieve(feeId);

  const lost = await db
    .select()
    .from(paymentDisputes)
    .where(and(eq(paymentDisputes.attemptId, attemptId), eq(paymentDisputes.state, "lost"), eq(paymentDisputes.feeSettled, false)));
  for (const dispute of lost) {
    // Once per dispute: the entry at Stripe carries its name.
    let done = false;
    for await (const entry of stripe.applicationFees.listRefunds(feeId, { limit: 100 })) done ||= entry.metadata?.dispute === dispute.id;
    const amount = Math.min(Math.round((fee.amount * dispute.amount) / paid), fee.amount - fee.amount_refunded);
    if (!done && amount > 0) {
      await stripe.applicationFees.createRefund(feeId, { amount, metadata: { dispute: dispute.id } }, { idempotencyKey: `dispute-${dispute.id}` });
      fee = await stripe.applicationFees.retrieve(feeId);
    }
    await db.update(paymentDisputes).set({ feeSettled: true, updatedAt: new Date() }).where(eq(paymentDisputes.id, dispute.id));
  }
  if (fee.amount_refunded > 0) {
    for await (const entry of stripe.applicationFees.listRefunds(feeId, { limit: 100 })) {
      await db
        .insert(paymentFeeReturns)
        .values({ attemptId, stripeId: entry.id, amount: entry.amount, createdAt: new Date(entry.created * 1000) })
        .onConflictDoNothing({ target: paymentFeeReturns.stripeId });
    }
  }
  return { stripeFee, feeReturned: fee.amount_refunded };
}
