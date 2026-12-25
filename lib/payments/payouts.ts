/**
 * The payouts of a connected account, read from Stripe when somebody opens
 * "Zahlungen" and once a night: the next one for the first line, and with
 * which one each payment went to the bank.
 */
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { paymentAccounts, paymentAttempts, paymentPayouts } from "@/lib/db/schema";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { loggable } from "@/lib/stripe-error";
import type { PaymentAccount } from "./account";
import { isRefusal } from "./attempts";
import { paymentsStripe } from "./config";

const DAY = 86_400_000;
/** A payout can fail days after it was sent. */
const LOOK_BACK_DAYS = 14;
const FRESH_MS = 5 * 60_000;
const ON_ITS_WAY = ["pending", "in_transit"];

/** False: Stripe did not answer, what is stored may be old. */
export async function readPayouts(account: PaymentAccount, maxAgeMs = FRESH_MS): Promise<boolean> {
  if (!account.stripeAccountId) return true;
  const { payoutsSyncedAt } = account;
  if (payoutsSyncedAt && Date.now() - payoutsSyncedAt.getTime() < maxAgeMs) return true;
  const stripe = paymentsStripe();
  const on = { stripeAccount: account.stripeAccountId };
  const startedAt = new Date();
  try {
    const created = payoutsSyncedAt ? { gte: Math.floor((payoutsSyncedAt.getTime() - LOOK_BACK_DAYS * DAY) / 1000) } : undefined;
    for await (const payout of stripe.payouts.list({ limit: 100, ...(created ? { created } : {}) }, on)) {
      const said = { amount: payout.amount, status: payout.status, arrivesOn: dateStrInTz(new Date(payout.arrival_date * 1000)) };
      await db
        .insert(paymentPayouts)
        .values({ accountId: account.id, stripePayoutId: payout.id, createdAt: new Date(payout.created * 1000), ...said })
        .onConflictDoUpdate({ target: paymentPayouts.stripePayoutId, set: said });
    }
    const unread = await db
      .select()
      .from(paymentPayouts)
      .where(and(eq(paymentPayouts.accountId, account.id), eq(paymentPayouts.paymentsRead, false)));
    for (const payout of unread) {
      const intents: string[] = [];
      try {
        const list = stripe.balanceTransactions.list({ payout: payout.stripePayoutId, limit: 100, expand: ["data.source"] }, on);
        for await (const entry of list) {
          const source = entry.source as Stripe.Charge | string | null;
          if (source && typeof source !== "string" && source.object === "charge" && source.payment_intent) {
            intents.push(typeof source.payment_intent === "string" ? source.payment_intent : source.payment_intent.id);
          }
        }
      } catch (err) {
        // One the restaurant started itself: Stripe does not say what is in it.
        if (!isRefusal(err)) throw err;
      }
      if (intents.length > 0) {
        await db.update(paymentAttempts).set({ payoutId: payout.id }).where(inArray(paymentAttempts.stripeIntentId, intents));
      }
      await db.update(paymentPayouts).set({ paymentsRead: true }).where(eq(paymentPayouts.id, payout.id));
    }
  } catch (err) {
    console.error(`[payments] payouts of ${account.stripeAccountId} could not be read:`, loggable(err));
    return false;
  }
  await db.update(paymentAccounts).set({ payoutsSyncedAt: startedAt }).where(eq(paymentAccounts.id, account.id));
  return true;
}

export type NextPayout = { amount: number; on: string | null; to: string | null };

/** The payout that arrives next, or without a day what is collected for it. Null: nothing. */
export async function nextPayout(account: PaymentAccount): Promise<NextPayout | null> {
  const [row] = await db
    .select()
    .from(paymentPayouts)
    .where(and(eq(paymentPayouts.accountId, account.id), inArray(paymentPayouts.status, ON_ITS_WAY), gte(paymentPayouts.arrivesOn, todayStr())))
    .orderBy(asc(paymentPayouts.arrivesOn))
    .limit(1);
  if (row) return { amount: row.amount, on: row.arrivesOn, to: account.payoutTo };
  try {
    const balance = await paymentsStripe().balance.retrieve({}, { stripeAccount: account.stripeAccountId! });
    const amount = [...balance.available, ...balance.pending].filter((b) => b.currency === "eur").reduce((sum, b) => sum + b.amount, 0);
    return amount > 0 ? { amount, on: null, to: account.payoutTo } : null;
  } catch (err) {
    console.error(`[payments] balance of ${account.stripeAccountId} could not be read:`, loggable(err));
    return null;
  }
}
