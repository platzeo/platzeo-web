/**
 * The page "Zahlungen": every payment that came in, with what Stripe and we
 * keep of it, what went back, and the payout. One row per payment, whatever
 * it was for: `about` is the only thing that knows (a reservation today).
 *
 * Fees and payouts are Stripe's numbers (our-share.ts, payouts.ts). A row
 * whose fees were not read yet says so and has no net.
 */
import { and, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, guests, paymentAttempts, paymentDisputes, paymentFeeReturns, paymentPayouts, paymentRefunds, reservations, restaurants } from "@/lib/db/schema";
import { zonedMidnight } from "@/lib/dates";
import type { LedgerRow } from "./ledger-words";
import { aboutReservation } from "./owner-mails";
import { OPEN_DISPUTES, OPEN_REFUNDS } from "./store";

export type LedgerScope = { accountIds: string[]; restaurantId?: string };

/** "2026-12" → the moments between which a payment belongs to the month. */
export function monthBounds(month: string): { from: Date; to: Date } | null {
  const match = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const [year, m] = [Number(match[1]), Number(match[2])];
  const next = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, "0")}-01`;
  return { from: zonedMidnight(`${month}-01`), to: zonedMidnight(next) };
}

const inScope = (scope: LedgerScope) =>
  and(
    inArray(guestPayments.accountId, scope.accountIds),
    scope.restaurantId ? eq(guestPayments.restaurantId, scope.restaurantId) : undefined,
  );

const whatFor = (purpose: string, status: string | undefined) =>
  purpose === "pay" ? "Anzahlung" : status === "cancelled" ? "Gebühr für späte Absage" : "No-Show-Gebühr";

export type ShareEntry = { at: Date; what: string; restaurant: string | null; stripeId: string; amount: number | null; fee: number };

/**
 * What we kept in a month, for the statement: our share of every payment in
 * the month it came in, and what went back of a share in the month it went
 * back. So the statement of a past month never changes.
 */
export async function shareOfMonth(scope: LedgerScope, month: string): Promise<ShareEntry[]> {
  const bounds = monthBounds(month);
  if (!bounds) return [];
  const columns = { attempt: paymentAttempts, status: reservations.status, restaurant: restaurants.name };
  const [paid, back] = await Promise.all([
    db
      .select(columns)
      .from(paymentAttempts)
      .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
      .leftJoin(reservations, eq(reservations.id, guestPayments.subjectId))
      .leftJoin(restaurants, eq(restaurants.id, guestPayments.restaurantId))
      .where(
        and(
          inScope(scope),
          eq(paymentAttempts.state, "succeeded"),
          inArray(paymentAttempts.purpose, ["pay", "collect"]),
          gte(paymentAttempts.endedAt, bounds.from),
          lt(paymentAttempts.endedAt, bounds.to),
        ),
      ),
    db
      .select({ ...columns, returned: paymentFeeReturns })
      .from(paymentFeeReturns)
      .innerJoin(paymentAttempts, eq(paymentAttempts.id, paymentFeeReturns.attemptId))
      .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
      .leftJoin(reservations, eq(reservations.id, guestPayments.subjectId))
      .leftJoin(restaurants, eq(restaurants.id, guestPayments.restaurantId))
      .where(and(inScope(scope), gte(paymentFeeReturns.createdAt, bounds.from), lt(paymentFeeReturns.createdAt, bounds.to))),
  ]);
  return [
    ...paid.map(({ attempt, status, restaurant }) => ({
      at: attempt.endedAt!,
      what: whatFor(attempt.purpose, status ?? undefined),
      restaurant,
      stripeId: attempt.stripeIntentId!,
      amount: attempt.amount,
      fee: attempt.fee,
    })),
    ...back.map(({ attempt, restaurant, returned }) => ({
      at: returned.createdAt,
      what: "Anteil zurück nach Erstattung",
      restaurant,
      stripeId: attempt.stripeIntentId!,
      amount: null,
      fee: -returned.amount,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
}

export async function ledger(scope: LedgerScope, month: string): Promise<LedgerRow[]> {
  const bounds = monthBounds(month);
  if (!bounds) return [];
  const where: (SQL | undefined)[] = [
    inScope(scope),
    eq(paymentAttempts.state, "succeeded"),
    inArray(paymentAttempts.purpose, ["pay", "collect"]),
    gte(paymentAttempts.endedAt, bounds.from),
    lt(paymentAttempts.endedAt, bounds.to),
  ];
  const rows = await db
    .select({ attempt: paymentAttempts, payment: guestPayments, reservation: reservations, lastName: guests.lastName, restaurant: restaurants.name, payout: paymentPayouts })
    .from(paymentAttempts)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentAttempts.paymentId))
    .leftJoin(reservations, and(eq(guestPayments.subjectType, "reservation"), eq(reservations.id, guestPayments.subjectId)))
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .leftJoin(restaurants, eq(restaurants.id, guestPayments.restaurantId))
    .leftJoin(paymentPayouts, eq(paymentPayouts.id, paymentAttempts.payoutId))
    .where(and(...where))
    .orderBy(desc(paymentAttempts.endedAt));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.attempt.id);
  const [refunds, disputes] = await Promise.all([
    db.select().from(paymentRefunds).where(inArray(paymentRefunds.attemptId, ids)),
    db.select().from(paymentDisputes).where(inArray(paymentDisputes.attemptId, ids)),
  ]);

  return rows.map(({ attempt, payment, reservation, lastName, restaurant, payout }) => {
    const back = refunds.filter((r) => r.attemptId === attempt.id);
    const counted = back.filter((r) => r.state !== "failed" && r.state !== "canceled");
    const mine = disputes.filter((d) => d.attemptId === attempt.id);
    const refunded = counted.reduce((sum, r) => sum + r.amount, 0);
    const calledBack = mine.filter((d) => d.state === "lost").reduce((sum, d) => sum + d.amount, 0);
    const ourFee = attempt.fee - attempt.feeReturned;
    const state = mine.some((d) => OPEN_DISPUTES.includes(d.state))
      ? "disputed"
      : calledBack > 0
        ? "dispute_lost"
        : counted.some((r) => (OPEN_REFUNDS as readonly string[]).includes(r.state))
          ? "refund_sent"
          : refunded > 0
            ? "refunded"
            : back.some((r) => r.state === "failed")
              ? "refund_failed"
              : "paid";
    return {
      id: attempt.id,
      at: attempt.endedAt!.toISOString(),
      restaurant,
      what: whatFor(attempt.purpose, reservation?.status),
      about: reservation && { type: "reservation" as const, id: payment.subjectId, label: aboutReservation(reservation, lastName) },
      visit: reservation?.date ?? null,
      amount: attempt.amount,
      refunded,
      calledBack,
      stripeFee: attempt.stripeFee,
      ourFee,
      net: attempt.stripeFee === null ? null : attempt.amount - refunded - calledBack - attempt.stripeFee - ourFee,
      payout: payout && { on: payout.arrivesOn, state: payout.status },
      state,
      stripeId: attempt.stripeIntentId!,
    };
  });
}
