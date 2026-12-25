/**
 * Once a day: what Stripe has against what we have. For every connected
 * account the charges, refunds and disputes of the last days, and everything
 * that is not over, whatever its age. A difference is an entry in the error
 * reports and a line on the platform's billing page until it is gone. Nothing
 * is repaired here, except what an event would have told us: a refund that is
 * still under way and a dispute that is still open are read from Stripe, and
 * so is what went back of our share.
 */
import { and, eq, gt, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import {
  guestPayments,
  organisations,
  paymentAccounts,
  paymentAttempts,
  paymentDifferences,
  paymentDisputes,
  paymentRefunds,
  stripeEvents,
} from "@/lib/db/schema";
import { loggable } from "@/lib/stripe-error";
import { andThen } from "./announce";
import { livemode, paymentsConfigured, paymentsStripe } from "./config";
import { formatCents } from "./guarantee";
import { Busy } from "./lease";
import { applyRefund } from "./money-back";
import { readShare } from "./our-share";
import { noteDisputes } from "./refunds";
import { DECIDING_DISPUTES, OPEN_ATTEMPTS, OPEN_DISPUTES, OPEN_REFUNDS, stillOwed } from "./store";

const HOUR = 3_600_000;
const WINDOW_DAYS = 4;
/** Younger than this, an event may still be on its way. */
const SETTLED_MS = HOUR;

const euro = (cents: number) => formatCents(cents, "de");
const idOf = (ref: string | { id: string } | null | undefined) => (typeof ref === "string" ? ref : (ref?.id ?? null));

type Difference = { about: string; detail: string };

/** What only waits for a word of Stripe. Before the comparison, so that it is no difference. */
async function catchUp(accountId: string, stripeAccount: string, now: Date): Promise<void> {
  const mine = eq(guestPayments.accountId, accountId);
  const rows = await db
    .select({ refund: paymentRefunds })
    .from(paymentRefunds)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .where(and(mine, eq(paymentRefunds.state, "pending"), isNotNull(paymentRefunds.stripeRefundId)));
  for (const { refund } of rows) {
    const said = await paymentsStripe().refunds.retrieve(refund.stripeRefundId!, {}, { stripeAccount });
    await andThen((tx, after) => applyRefund(tx, refund.id, said, after));
  }
  const disputed = await db
    .selectDistinct({ intent: paymentAttempts.stripeIntentId })
    .from(paymentDisputes)
    .innerJoin(paymentAttempts, eq(paymentAttempts.id, paymentDisputes.attemptId))
    .innerJoin(guestPayments, eq(guestPayments.id, paymentDisputes.paymentId))
    .where(and(mine, inArray(paymentDisputes.state, OPEN_DISPUTES)));
  for (const { intent } of disputed) await noteDisputes({ account: stripeAccount, intent: intent! });

  const lately = gt(paymentAttempts.updatedAt, new Date(now.getTime() - WINDOW_DAYS * 24 * HOUR));
  const shares = await db
    .select({ id: paymentAttempts.id })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .where(and(mine, or(eq(paymentAttempts.feeUnread, true), and(lately, eq(paymentAttempts.state, "succeeded"), gt(guestPayments.refunded, 0)))));
  for (const { id } of shares) {
    await readShare(id).catch((err: unknown) => {
      if (!(err instanceof Busy)) throw err;
    });
  }
}

async function differencesOf(accountId: string, stripeAccount: string, now: Date): Promise<Difference[]> {
  const stripe = paymentsStripe();
  const options = { stripeAccount };
  const from = new Date(now.getTime() - WINDOW_DAYS * 24 * HOUR);
  const until = new Date(now.getTime() - SETTLED_MS);
  const created = { gte: Math.floor(from.getTime() / 1000), lte: Math.floor(until.getTime() / 1000) };
  const found: Difference[] = [];
  const say = (about: string, detail: string) => found.push({ about, detail: detail.slice(0, 500) });

  const attempts = await db
    .select({ attempt: paymentAttempts })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .where(eq(guestPayments.accountId, accountId));
  const byIntent = new Map(attempts.flatMap(({ attempt }) => (attempt.stripeIntentId ? [[attempt.stripeIntentId, attempt]] : [])));
  const refunds = await db
    .select({ refund: paymentRefunds })
    .from(paymentRefunds)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .where(eq(guestPayments.accountId, accountId));
  const byRefund = new Map(refunds.flatMap(({ refund }) => (refund.stripeRefundId ? [[refund.stripeRefundId, refund]] : [])));
  const disputes = await db
    .select({ dispute: paymentDisputes })
    .from(paymentDisputes)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentDisputes.paymentId))
    .where(eq(guestPayments.accountId, accountId));
  const byDispute = new Map(disputes.map(({ dispute }) => [dispute.stripeDisputeId, dispute]));

  // What Stripe has.
  const charged = new Set<string>();
  for await (const charge of stripe.charges.list({ created, limit: 100 }, options)) {
    if (charge.status !== "succeeded") continue;
    const intent = idOf(charge.payment_intent);
    if (intent) charged.add(intent);
    const ours = intent ? byIntent.get(intent) : undefined;
    if (!ours) say(intent ?? charge.id, `Zahlung über ${euro(charge.amount)} bei Stripe, hier unbekannt.`);
    else if (ours.state !== "succeeded") say(intent!, `Zahlung über ${euro(charge.amount)} ist bei Stripe eingegangen, hier steht sie auf „${ours.state}“.`);
    else if (ours.amount !== charge.amount) say(intent!, `Betrag bei Stripe ${euro(charge.amount)}, hier ${euro(ours.amount)}.`);
    else if ((charge.application_fee_amount ?? 0) !== ours.fee) {
      say(intent!, `Gebühr bei Stripe ${euro(charge.application_fee_amount ?? 0)}, hier ${euro(ours.fee)}.`);
    }
  }
  const compareRefund = (said: Stripe.Refund) => {
    const ours = byRefund.get(said.id);
    const state = said.status === "requires_action" ? "pending" : said.status;
    if (!ours) say(said.id, `Rückerstattung über ${euro(said.amount)} bei Stripe, hier unbekannt.`);
    else if (ours.amount !== said.amount) say(said.id, `Rückerstattung bei Stripe ${euro(said.amount)}, hier ${euro(ours.amount)}.`);
    else if (ours.state !== state) say(said.id, `Rückerstattung über ${euro(said.amount)} steht bei Stripe auf „${state}“, hier auf „${ours.state}“.`);
  };
  const seenRefunds = new Set<string>();
  for await (const refund of stripe.refunds.list({ created, limit: 100 }, options)) {
    seenRefunds.add(refund.id);
    compareRefund(refund);
  }
  const compareDispute = (said: Stripe.Dispute) => {
    const ours = byDispute.get(said.id);
    if (!ours) say(said.id, `Beanstandung über ${euro(said.amount)} bei Stripe, hier unbekannt.`);
    else if (ours.state !== said.status) say(said.id, `Beanstandung steht bei Stripe auf „${said.status}“, hier auf „${ours.state}“.`);
  };
  const seenDisputes = new Set<string>();
  for await (const dispute of stripe.disputes.list({ created, limit: 100 }, options)) {
    seenDisputes.add(dispute.id);
    compareDispute(dispute);
  }

  // What we have and Stripe does not. An hour of slack at the old end: the
  // attempt is a little older than its charge.
  for (const { attempt } of attempts) {
    const at = attempt.endedAt;
    if (attempt.state !== "succeeded" || attempt.purpose === "setup" || !at) continue;
    if (at.getTime() < from.getTime() + HOUR || at > until || charged.has(attempt.stripeIntentId!)) continue;
    say(attempt.stripeIntentId!, `Zahlung über ${euro(attempt.amount)} steht hier als eingegangen, bei Stripe nicht.`);
  }

  // What is not over, whatever its age.
  for (const { attempt } of attempts) {
    if (!(OPEN_ATTEMPTS as readonly string[]).includes(attempt.state) || attempt.updatedAt > until) continue;
    if (!attempt.stripeIntentId) {
      say(attempt.id, "Ein Zahlungsversuch wartet seit über einer Stunde auf die erste Antwort von Stripe.");
      continue;
    }
    const intent =
      attempt.purpose === "setup"
        ? await stripe.setupIntents.retrieve(attempt.stripeIntentId, {}, options)
        : await stripe.paymentIntents.retrieve(attempt.stripeIntentId, {}, options);
    if (intent.status === "succeeded" || intent.status === "canceled") {
      say(attempt.stripeIntentId, `Zahlung steht bei Stripe auf „${intent.status}“, hier auf „${attempt.state}“.`);
    }
  }
  for (const { refund } of refunds) {
    if (!(OPEN_REFUNDS as readonly string[]).includes(refund.state) || refund.updatedAt > until) continue;
    // The bank decides first (refunds.ts).
    if (!refund.stripeRefundId && disputes.some(({ dispute }) => dispute.paymentId === refund.paymentId && DECIDING_DISPUTES.includes(dispute.state))) continue;
    if (!refund.stripeRefundId) say(refund.id, `Rückerstattung über ${euro(refund.amount)} ist seit über einer Stunde nicht bei Stripe angekommen.`);
    else if (!seenRefunds.has(refund.stripeRefundId)) compareRefund(await stripe.refunds.retrieve(refund.stripeRefundId, {}, options));
  }
  for (const { dispute } of disputes) {
    if (!OPEN_DISPUTES.includes(dispute.state) || seenDisputes.has(dispute.stripeDisputeId)) continue;
    compareDispute(await stripe.disputes.retrieve(dispute.stripeDisputeId, {}, options));
  }

  // Both sides agree that it failed, and the guest still waits for the money.
  const allRefunds = refunds.map(({ refund }) => refund);
  for (const refund of allRefunds) {
    if (stillOwed(refund, allRefunds)) {
      say(`refund ${refund.id}`, `Rückerstattung über ${euro(refund.amount)} ist gescheitert (${refund.errorCode ?? "ohne Grund"}), der Gast hat das Geld noch nicht.`);
    }
  }
  for (const { attempt } of attempts) {
    if (attempt.feeUnread && attempt.updatedAt <= until) {
      say(`fee ${attempt.id}`, `Zahlung über ${euro(attempt.amount)}: Stripe zeigt noch nicht, welche Gebühren dafür anfallen.`);
    }
  }

  // Events of this account that took no effect.
  const failed = await db
    .select({ id: stripeEvents.id, type: stripeEvents.type, error: stripeEvents.error })
    .from(stripeEvents)
    .where(and(eq(stripeEvents.accountId, stripeAccount), eq(stripeEvents.status, "failed")));
  for (const event of failed) say(event.id, `Ereignis ${event.type} nicht verarbeitet: ${event.error ?? ""}`);
  return found;
}

export async function comparePayments(now: Date = new Date()): Promise<{ accounts: number; differences: number }> {
  if (!paymentsConfigured()) return { accounts: 0, differences: 0 };
  const accounts = await db
    .select()
    .from(paymentAccounts)
    .where(and(eq(paymentAccounts.livemode, livemode()), isNotNull(paymentAccounts.stripeAccountId)));
  let differences = 0;
  for (const account of accounts) {
    let found: Difference[];
    try {
      await catchUp(account.id, account.stripeAccountId!, now);
      found = await differencesOf(account.id, account.stripeAccountId!, now);
    } catch (err) {
      console.error(`[payments] comparison of ${account.stripeAccountId} failed:`, loggable(err));
      found = [{ about: account.stripeAccountId!, detail: "Der Abgleich mit Stripe ist gescheitert." }];
      // Nothing is known about the others, so none of them is closed.
      await note(account.id, found, now);
      differences += 1;
      continue;
    }
    differences += found.length;
    for (const d of await note(account.id, found, now)) {
      console.error("[payments]", new Error(`difference to Stripe, account ${account.stripeAccountId}, ${d.about}: ${d.detail}`));
    }
    await db
      .update(paymentDifferences)
      .set({ resolvedAt: now })
      .where(
        and(
          eq(paymentDifferences.accountId, account.id),
          isNull(paymentDifferences.resolvedAt),
          ...(found.length > 0 ? [notInArray(paymentDifferences.about, found.map((d) => d.about))] : []),
        ),
      );
  }
  await db
    .delete(paymentDifferences)
    .where(lt(paymentDifferences.resolvedAt, new Date(now.getTime() - 90 * 24 * HOUR)));
  return { accounts: accounts.length, differences };
}

/** Writes them down; answers the ones that are new. */
async function note(accountId: string, found: Difference[], now: Date): Promise<Difference[]> {
  const fresh: Difference[] = [];
  for (const d of found) {
    const [row] = await db
      .insert(paymentDifferences)
      .values({ accountId, ...d, firstSeenAt: now, lastSeenAt: now })
      .onConflictDoUpdate({
        target: [paymentDifferences.accountId, paymentDifferences.about],
        targetWhere: isNull(paymentDifferences.resolvedAt),
        set: { detail: d.detail, lastSeenAt: now },
      })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    if (row.inserted) fresh.push(d);
  }
  return fresh;
}

/** For the platform's billing page. */
export async function openDifferences() {
  return db
    .select({
      id: paymentDifferences.id,
      organisation: organisations.name,
      stripeAccount: paymentAccounts.stripeAccountId,
      about: paymentDifferences.about,
      detail: paymentDifferences.detail,
      firstSeenAt: paymentDifferences.firstSeenAt,
    })
    .from(paymentDifferences)
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, paymentDifferences.accountId))
    .leftJoin(organisations, eq(organisations.id, paymentAccounts.orgId))
    .where(isNull(paymentDifferences.resolvedAt))
    .orderBy(paymentDifferences.firstSeenAt);
}
