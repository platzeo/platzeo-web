/**
 * What is left to ask of Stripe. Every change that needs Stripe is written to
 * the database first; this looks for it and does it, right after the commit
 * (schedulePaymentWork) and every minute from the cron. Each step can be
 * repeated, and a row somebody else is asking Stripe about is left to them
 * (lease.ts).
 *
 * It never makes or confirms a payment: it reads and cancels (attempts.ts).
 * What it sends is money that goes back.
 */
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { guestPayments, paymentAccounts, paymentAttempts, paymentDisputes, paymentRefunds } from "@/lib/db/schema";
import { loggable } from "@/lib/stripe-error";
import { cancelAttempt, isRefusal, readAttempt } from "./attempts";
import { paymentsConfigured, livemode, paymentsStripe } from "./config";
import { Busy, StripeAway, noLease, underLease } from "./lease";
import { readShare } from "./our-share";
import { sendRefund } from "./refunds";
import { giveUpHold } from "./settle";
import { DECIDING_DISPUTES, OPEN_ATTEMPTS, lockPayment, openAttempt, setPayment } from "./store";
import { processWaitingEvents } from "./webhook";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Rows per step and run: an outage must not make one run last for ever. */
const BATCH = 100;
/** An overdue hold is reported once it is this late. */
const OVERDUE_MINUTES = 5;

export type PaymentWorkReport = { holdsEnded: number; attempts: number; refunds: number; cardsRemoved: number; failed: number };

export async function workOnPayments(options: { now?: Date } = {}): Promise<PaymentWorkReport> {
  const report: PaymentWorkReport = { holdsEnded: 0, attempts: 0, refunds: 0, cardsRemoved: 0, failed: 0 };
  if (!paymentsConfigured()) return report;
  const now = options.now ?? new Date();

  // An account Stripe does not answer for, or that shut us out, waits longer
  // each time, and nobody waits with it: the others go on, and in every step
  // the accounts take turns.
  const away = new Set<string>();
  const failed = async (row: Row, err: unknown) => {
    // Somebody else is on it.
    if (err instanceof Busy) return;
    report.failed += 1;
    console.error(`[payments] ${row.id}:`, loggable(err));
    if (!(err instanceof StripeAway)) return;
    away.add(row.account);
    await setAway(row.account);
  };
  const each = async (rows: Row[], count: (n: number) => void, run: (row: Row) => Promise<unknown>) => {
    for (const row of rows) {
      if (away.has(row.account)) continue;
      try {
        if ((await run(row)) !== false) count(1);
        if (row.awayCount > 0) await setBack(row.account);
      } catch (err) {
        await failed(row, err);
      }
    }
  };

  const inMode = eq(paymentAccounts.livemode, livemode());
  const answers = or(isNull(paymentAccounts.awayUntil), lte(paymentAccounts.awayUntil, sql`now()`));
  const inTurns = (at: AnyPgColumn) => [asc(sql`row_number() OVER (PARTITION BY ${guestPayments.accountId} ORDER BY ${at})`), asc(at)];
  const account = { account: paymentAccounts.id, awayCount: paymentAccounts.awayCount };
  const payments = (where: SQL | undefined) =>
    db
      .select({ id: guestPayments.id, ...account })
      .from(guestPayments)
      .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
      .where(and(inMode, answers, noLease(guestPayments), where))
      .orderBy(...inTurns(guestPayments.createdAt))
      .limit(BATCH);
  const attempts = (where: SQL | undefined) =>
    db
      .select({ id: paymentAttempts.id, ...account })
      .from(paymentAttempts)
      .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
      .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
      .where(and(inMode, answers, noLease(paymentAttempts), where))
      .orderBy(...inTurns(paymentAttempts.createdAt))
      .limit(BATCH);
  const open = inArray(paymentAttempts.state, [...OPEN_ATTEMPTS]);

  // 0. Refunds and disputes that were told before their payment.
  await processWaitingEvents();

  // 1. Holds whose time is up. Only a confirmed end frees the table; after an
  //    hour it goes in any case, and also when Stripe cannot be reached.
  const holds = await db
    .select({
      id: guestPayments.id,
      holdUntil: guestPayments.holdUntil,
      giveUpAt: guestPayments.giveUpAt,
      reported: guestPayments.overdueReportedAt,
      awayUntil: paymentAccounts.awayUntil,
      ...account,
    })
    .from(guestPayments)
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(and(inMode, eq(guestPayments.status, "open"), lte(guestPayments.holdUntil, now)))
    .orderBy(...inTurns(guestPayments.createdAt))
    .limit(BATCH);
  for (const hold of holds) {
    const attempt = await openAttempt(db, hold.id);
    let over = !attempt;
    if (attempt && !away.has(hold.account) && !(hold.awayUntil && hold.awayUntil > new Date())) {
      try {
        await cancelAttempt(attempt.id);
        over = await attemptIsOver(attempt.id);
      } catch (err) {
        await failed(hold, err);
      }
    }
    if (over || (hold.giveUpAt && hold.giveUpAt <= now)) await giveUpHold(hold.id, now);
    else await reportOverdue(hold, now);
    if (over) report.holdsEnded += 1;
  }

  // 2. Attempts of payments that ended, and collections that were withdrawn or
  //    that no guest finished.
  await each(
    await attempts(
      and(
        open,
        or(
          inArray(guestPayments.status, ["expired", "cancelled", "released", "skipped"]),
          isNotNull(paymentAttempts.withdrawnAt),
          and(eq(paymentAttempts.purpose, "collect"), lte(paymentAttempts.expiresAt, now)),
        ),
      ),
    ),
    (n) => (report.attempts += n),
    (row) => cancelAttempt(row.id),
  );

  // 3. Lost answers, and payments Stripe is still working on.
  await each(
    await attempts(
      and(
        inArray(guestPayments.status, ["open", "secured", "paid"]),
        inArray(paymentAttempts.state, ["creating", "processing"]),
        lte(paymentAttempts.updatedAt, new Date(now.getTime() - MINUTE)),
      ),
    ),
    (n) => (report.attempts += n),
    (row) => readAttempt(row.id),
  );

  // 4. Money that goes back, and what went back of our share.
  const refunds = await db
    .select({ id: paymentRefunds.id, ...account })
    .from(paymentRefunds)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .where(and(inMode, answers, noLease(paymentRefunds), eq(paymentRefunds.state, "requested"), notUpToTheBank()))
    .orderBy(...inTurns(paymentRefunds.createdAt))
    .limit(BATCH);
  await each(refunds, (n) => (report.refunds += n), (row) => sendRefund(row.id));
  await each(
    // Stripe shows it within seconds. What it has not shown in a day the nightly comparison reads.
    await attempts(and(eq(paymentAttempts.feeUnread, true), gt(paymentAttempts.updatedAt, new Date(now.getTime() - DAY)))),
    () => {},
    (row) => readShare(row.id),
  );

  // 5. Guarantees whose time is over, and cards nobody may charge any more.
  const over = await payments(
    and(
      eq(guestPayments.kind, "card"),
      inArray(guestPayments.status, ["secured", "paid"]),
      isNull(guestPayments.endedAt),
      lte(guestPayments.chargeableUntil, now),
    ),
  );
  await each(over, () => {}, (row) => endGuarantee(row.id, now));
  await each(await payments(cardIsOfNoUse()), (n) => (report.cardsRemoved += n), (row) => removeCard(row.id, now));
  return report;
}

type Row = { id: string; account: string; awayCount: number };

/** 1, 2, 4 … minutes, at most an hour. */
async function setAway(accountId: string): Promise<void> {
  await db
    .update(paymentAccounts)
    .set({
      awayCount: sql`least(${paymentAccounts.awayCount} + 1, 7)`,
      awayUntil: sql`now() + least(2 ^ ${paymentAccounts.awayCount}, 60) * interval '1 minute'`,
    })
    .where(eq(paymentAccounts.id, accountId));
}

async function setBack(accountId: string): Promise<void> {
  await db
    .update(paymentAccounts)
    .set({ awayCount: 0, awayUntil: null })
    .where(and(eq(paymentAccounts.id, accountId), gt(paymentAccounts.awayCount, 0)));
}

const notUpToTheBank = () =>
  notExists(
    db
      .select({ id: paymentDisputes.id })
      .from(paymentDisputes)
      .where(and(eq(paymentDisputes.paymentId, guestPayments.id), inArray(paymentDisputes.state, DECIDING_DISPUTES))),
  );

const attemptWith = (where: SQL | undefined) =>
  db
    .select({ id: paymentAttempts.id })
    .from(paymentAttempts)
    .where(and(eq(paymentAttempts.paymentId, guestPayments.id), where));

/**
 * The payment ended, or the bank declined a fee and the guest enters a card
 * on the payment page. Not while a charge is under way.
 */
const cardIsOfNoUse = () =>
  and(
    eq(guestPayments.kind, "card"),
    isNotNull(guestPayments.stripePaymentMethodId),
    isNull(guestPayments.cardRemovedAt),
    or(
      isNotNull(guestPayments.endedAt),
      exists(attemptWith(and(eq(paymentAttempts.purpose, "collect"), eq(paymentAttempts.state, "open"), isNull(paymentAttempts.withdrawnAt)))),
    ),
    notExists(attemptWith(inArray(paymentAttempts.state, ["creating", "processing"]))),
  );

async function attemptIsOver(id: string): Promise<boolean> {
  const [row] = await db.select({ state: paymentAttempts.state }).from(paymentAttempts).where(eq(paymentAttempts.id, id));
  return !(OPEN_ATTEMPTS as readonly string[]).includes(row?.state);
}

async function reportOverdue(hold: { id: string; holdUntil: Date | null; reported: Date | null }, now: Date): Promise<void> {
  if (hold.reported || !hold.holdUntil || now.getTime() - hold.holdUntil.getTime() < OVERDUE_MINUTES * MINUTE) return;
  console.error("[payments]", new Error(`hold of payment ${hold.id} is overdue: Stripe has not ended it`));
  await db.update(guestPayments).set({ overdueReportedAt: now }).where(eq(guestPayments.id, hold.id));
}

/**
 * The time to collect a fee is over. Read again under the lock: staff may
 * have moved the reservation meanwhile. Written down before the card goes, so
 * nobody prolongs a guarantee whose card is being removed.
 */
async function endGuarantee(paymentId: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const payment = (await lockPayment(tx, paymentId))?.payment;
    if (!payment || payment.endedAt || !payment.chargeableUntil || payment.chargeableUntil > now) return false;
    // Started in the last moment: it is waited for.
    if (await openAttempt(tx, paymentId)) return false;
    await setPayment(tx, paymentId, { endedAt: now, ...(payment.status === "secured" ? { status: "released" } : {}) });
    return true;
  });
}

function removeCard(paymentId: string, now: Date): Promise<boolean> {
  return underLease(guestPayments, paymentId, async () => {
    // Asked again under the lock: staff may have corrected the reservation,
    // and then the card is its guarantee again.
    const card = await db.transaction(async (tx) => {
      await lockPayment(tx, paymentId);
      const [row] = await tx
        .select({ id: guestPayments.stripePaymentMethodId, account: paymentAccounts.stripeAccountId })
        .from(guestPayments)
        .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
        .where(and(eq(guestPayments.id, paymentId), cardIsOfNoUse()));
      return row ?? null;
    });
    if (!card) return false;
    const options = { stripeAccount: card.account! };
    const { paymentMethods } = paymentsStripe();
    try {
      await paymentMethods.detach(card.id!, {}, options);
    } catch (err) {
      if (!isRefusal(err)) throw new StripeAway(err);
      // Gone is only a card that Stripe does not know or that belongs to nobody.
      const left = await paymentMethods.retrieve(card.id!, {}, options).catch((e: unknown) => {
        if (isRefusal(e) && e.code === "resource_missing") return null;
        throw new StripeAway(e);
      });
      if (left?.customer) throw err;
    }
    await db.update(guestPayments).set({ cardRemovedAt: now, updatedAt: now }).where(eq(guestPayments.id, paymentId));
    return true;
  });
}

// ── Right after a commit ──────────────────────────────────────────

const globalForWork = globalThis as unknown as { __platzeoPaymentWork?: { running: boolean; again: boolean } };

/** One run at a time per process; a call that arrives while one runs makes it run once more. */
export function schedulePaymentWork(): void {
  const state = (globalForWork.__platzeoPaymentWork ??= { running: false, again: false });
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  setImmediate(async () => {
    try {
      let full: boolean;
      do {
        state.again = false;
        // More than one run can take: an event with many guests was called off.
        full = (await workOnPayments()).refunds >= BATCH;
      } while (state.again || full);
    } catch (err) {
      console.error("[payments] work could not be done:", loggable(err));
    } finally {
      state.running = false;
    }
  });
}
