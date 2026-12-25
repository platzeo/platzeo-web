/**
 * Refunds and disputes as Stripe reports them. In any order: a refund only
 * moves forward (requested, pending, succeeded, and from there it can still
 * fail at the guest's bank), a dispute that was decided stays decided.
 */
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";
import { guestPayments, paymentAccounts, paymentAttempts, paymentDisputes, paymentRefunds } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { announce, type AfterCommit } from "./announce";
import { recordPayment } from "./settle";
import { shareChanged } from "./our-share";
import { OPEN_DISPUTES, lockPayment, newKey, wakePaymentWork, type Attempt, type Refund } from "./store";
import { queueRefundMail, subjectMoneyMoved } from "./subjects";

const RANK: Record<Refund["state"], number> = { requested: 0, pending: 1, succeeded: 2, failed: 3, canceled: 3 };

const stateOf = (refund: Stripe.Refund): Refund["state"] =>
  refund.status === "succeeded" || refund.status === "failed" || refund.status === "canceled" ? refund.status : "pending";

/** Take over what is known about one of our refunds. */
export async function applyRefund(
  tx: Tx,
  refundId: string,
  said: Stripe.Refund | { state: Refund["state"]; errorCode: string },
  after: AfterCommit,
): Promise<void> {
  const [seen] = await tx.select({ paymentId: paymentRefunds.paymentId }).from(paymentRefunds).where(eq(paymentRefunds.id, refundId));
  const locked = seen ? await lockPayment(tx, seen.paymentId) : null;
  if (!locked) return;
  const [refund] = await tx.select().from(paymentRefunds).where(eq(paymentRefunds.id, refundId));
  const byStripe = "object" in said ? said : null;
  const state = byStripe ? stateOf(byStripe) : (said as { state: Refund["state"] }).state;
  if (RANK[state] <= RANK[refund.state]) return;
  await tx
    .update(paymentRefunds)
    .set({
      state,
      stripeRefundId: byStripe?.id ?? refund.stripeRefundId,
      errorCode: (byStripe ? byStripe.failure_reason : (said as { errorCode: string }).errorCode)?.slice(0, 64) ?? null,
      updatedAt: new Date(),
    })
    .where(eq(paymentRefunds.id, refundId));
  await subjectMoneyMoved(tx, locked.payment);
  await shareChanged(tx, refund.attemptId);
  // Stripe has it: now it is true. A cancelled booking has a mail of its
  // own that says so, and what the restaurant sent from Stripe's pages it
  // tells the guest itself.
  if (refund.state === "requested" && (state === "pending" || state === "succeeded") && ["staff", "late", "corrected", "fewer"].includes(refund.reason) && locked.subject) {
    await queueRefundMail(tx, locked.subject, refund.id);
  }
  if (state === "succeeded") {
    announce(after, "payment.refunded", refund.paymentId, refund.amount);
    await recordPayment(tx, { system: "stripe" }, "payment.refunded", locked.payment, locked.subject, refund.amount);
  } else if (state !== "pending") {
    await recordPayment(tx, { system: "stripe" }, "payment.refund_failed", locked.payment, locked.subject, refund.amount, { kind: "payment.refund_failed", entityId: refund.id });
  }
}

/** The attempt a payment intent of this account belongs to. */
async function attemptOfIntent(tx: Tx, stripeAccount: string, intent: string): Promise<Attempt | null> {
  const [row] = await tx
    .select({ attempt: paymentAttempts })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(and(eq(paymentAttempts.stripeIntentId, intent), eq(paymentAccounts.stripeAccountId, stripeAccount)))
    .limit(1);
  return row?.attempt ?? null;
}

/** False: the payment it is about has not arrived yet. */
export async function refundReported(tx: Tx, stripeAccount: string, refund: Stripe.Refund, intent: string, after: AfterCommit): Promise<boolean> {
  const attempt = await attemptOfIntent(tx, stripeAccount, intent);
  if (attempt?.state !== "succeeded") return false;
  await lockPayment(tx, attempt.paymentId);
  const named = refund.metadata?.refund;
  const rows = await tx.select().from(paymentRefunds).where(eq(paymentRefunds.attemptId, attempt.id));
  const known = rows.find((r) => r.stripeRefundId === refund.id || r.id === named);
  if (known) {
    await applyRefund(tx, known.id, refund, after);
    return true;
  }
  // Made in the restaurant's Stripe dashboard. One that came to nothing is
  // only written down.
  const over = refund.status === "failed" || refund.status === "canceled";
  if (!over) await makeRoom(tx, attempt, rows, refund.amount);
  const [row] = await tx
    .insert(paymentRefunds)
    .values({
      paymentId: attempt.paymentId,
      attemptId: attempt.id,
      amount: refund.amount,
      reason: "stripe",
      idempotencyKey: newKey(),
      stripeRefundId: refund.id,
      ...(over ? { state: stateOf(refund) } : {}),
    })
    .returning();
  await applyRefund(tx, row.id, refund, after);
  return true;
}

/**
 * Stripe has given back `amount` that we did not send. Refunds of ours that
 * have not gone out are less by what the payment does not have any more, the
 * newest first. One that is on its way right now is refused by Stripe and
 * goes out again with what it says here (refunds.ts).
 */
async function makeRoom(tx: Tx, attempt: Attempt, rows: Refund[], amount: number): Promise<void> {
  const counted = rows.filter((r) => r.state !== "failed" && r.state !== "canceled");
  let tooMuch = counted.reduce((sum, r) => sum + r.amount, 0) + amount - attempt.amount;
  const unsent = counted.filter((r) => r.state === "requested" && !r.stripeRefundId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  for (const row of unsent) {
    if (tooMuch <= 0) return;
    const less = Math.min(tooMuch, row.amount);
    tooMuch -= less;
    await tx
      .update(paymentRefunds)
      .set({
        ...(less === row.amount ? { state: "canceled" as const, errorCode: "refunded_at_stripe" } : { amount: row.amount - less }),
        idempotencyKey: newKey(),
        updatedAt: new Date(),
      })
      .where(eq(paymentRefunds.id, row.id));
  }
}

export async function disputeReported(tx: Tx, stripeAccount: string, dispute: Stripe.Dispute, intent: string, after: AfterCommit): Promise<boolean> {
  const attempt = await attemptOfIntent(tx, stripeAccount, intent);
  if (attempt?.state !== "succeeded") return false;
  const locked = await lockPayment(tx, attempt.paymentId);
  if (!locked) return false;
  const [known] = await tx.select().from(paymentDisputes).where(eq(paymentDisputes.stripeDisputeId, dispute.id));
  const due = dispute.evidence_details?.due_by;
  const said = {
    amount: dispute.amount,
    reason: dispute.reason?.slice(0, 64) ?? null,
    state: dispute.status,
    dueBy: due ? new Date(due * 1000) : null,
    updatedAt: new Date(),
  };
  if (!known) {
    const [row] = await tx
      .insert(paymentDisputes)
      .values({ paymentId: attempt.paymentId, attemptId: attempt.id, stripeDisputeId: dispute.id, ...said })
      .returning({ id: paymentDisputes.id });
    announce(after, "payment.disputed", attempt.paymentId, dispute.amount);
    await recordPayment(tx, { system: "stripe" }, "payment.disputed", locked.payment, locked.subject, dispute.amount, { kind: "payment.dispute", entityId: row.id });
  } else if (OPEN_DISPUTES.includes(known.state)) {
    await tx.update(paymentDisputes).set(said).where(eq(paymentDisputes.id, known.id));
  }
  await subjectMoneyMoved(tx, locked.payment);
  // Won: refunds that waited for it go out. Lost: the guest has the money, and
  // our share of it goes back to the restaurant.
  if (known?.state !== dispute.status) {
    if (dispute.status === "lost") await shareChanged(tx, attempt.id);
    else await wakePaymentWork(tx);
  }
  return true;
}
