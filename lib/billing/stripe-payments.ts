/**
 * What Stripe has said about a payment so far (`stripe_payments`), whatever
 * order its events came in: a refund or dispute that is over stays over.
 *
 * The row is the lock of the payment. Every handler of a payment event calls
 * `notePayment` first and reads and computes only after that, so events of
 * one payment pass one at a time. Lock order: payment, then organisation.
 *
 * What a payment bought is not known here (packs.ts).
 */
import { and, eq, sql } from "drizzle-orm";
import { stripePayments } from "@/lib/db/schema";
import type { Tx } from "./state";

export type StripePayment = typeof stripePayments.$inferSelect;

export interface PaymentFacts {
  chargeId?: string | null;
  currency?: string | null;
  /** Charged, in cents. */
  amount?: number | null;
  /** Refunded in total, in cents, as `charge.refunded` carries it. */
  amountRefunded?: number;
  /** `over`: failed or cancelled. */
  refund?: { id: string; amount: number; over: boolean };
  /** `over`: ended without the money being lost, or prevented. */
  dispute?: { id: string; reason: string; over: boolean };
}

/** The right side wins: what is over replaces the stored entry, anything else
 *  only adds itself, so a late "created" cannot reopen it. */
const merged = (column: typeof stripePayments.refunds | typeof stripePayments.disputes, over: boolean | undefined) => {
  const incoming = sql`excluded.${sql.identifier(column.name)}`;
  return over ? sql`${column} || ${incoming}` : sql`${incoming} || ${column}`;
};

/** Lock a payment, add what this event says and answer everything known about it. */
export async function notePayment(
  tx: Tx,
  accountId: string,
  paymentIntentId: string,
  { refund, dispute, ...facts }: PaymentFacts = {},
): Promise<StripePayment> {
  const refunds = refund ? { [refund.id]: { amount: refund.amount, over: refund.over } } : {};
  const disputes = dispute ? { [dispute.id]: { reason: dispute.reason, over: dispute.over } } : {};
  const [row] = await tx
    .insert(stripePayments)
    .values({ accountId, paymentIntentId, ...facts, refunds, disputes })
    .onConflictDoUpdate({
      target: [stripePayments.accountId, stripePayments.paymentIntentId],
      set: {
        chargeId: sql`COALESCE(excluded.charge_id, ${stripePayments.chargeId})`,
        currency: sql`COALESCE(excluded.currency, ${stripePayments.currency})`,
        amount: sql`COALESCE(excluded.amount, ${stripePayments.amount})`,
        amountRefunded: sql`GREATEST(excluded.amount_refunded, ${stripePayments.amountRefunded})`,
        refunds: merged(stripePayments.refunds, refund?.over),
        disputes: merged(stripePayments.disputes, dispute?.over),
        updatedAt: new Date(),
      },
    })
    .returning();
  return row;
}

/**
 * Cents refunded in total, without the refunds that failed or were cancelled.
 * A charge event carries the total at its time but not whose refunds are in
 * it; refund events carry one refund each. Neither can say too much, and the
 * larger is right as soon as all have arrived.
 */
export function refundedCents(payment: StripePayment): number {
  const refunds = Object.values(payment.refunds);
  const sum = (over: boolean) => refunds.filter((r) => r.over === over).reduce((n, r) => n + r.amount, 0);
  return Math.max(sum(false), payment.amountRefunded - sum(true), 0);
}

/** Remember how much of the purchase is called back now. The payment is locked. */
export async function setCalledBack(tx: Tx, payment: StripePayment, calledBack: number): Promise<void> {
  await tx
    .update(stripePayments)
    .set({ calledBack, updatedAt: new Date() })
    .where(
      and(
        eq(stripePayments.accountId, payment.accountId),
        eq(stripePayments.paymentIntentId, payment.paymentIntentId),
      ),
    );
}
