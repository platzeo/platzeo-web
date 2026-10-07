/**
 * Pack-credit ledger (decision B6). `organisations.pack_credits` is the
 * running balance; it only ever changes together with a `credit_ledger` row,
 * in one transaction. Consumption and release of single credits live in
 * quota.ts; purchases, refunds, disputes and manual adjustments are here.
 *
 * Every function expects the caller's transaction and locks the organisation
 * row itself.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creditLedger, organisations } from "@/lib/db/schema";
import type { DbOrTx, Tx } from "./state";

export type CreditReason = "purchase" | "consume" | "release" | "refund" | "dispute" | "admin";

async function lockBalance(tx: Tx, orgId: string): Promise<number | null> {
  const [org] = await tx
    .select({ balance: organisations.packCredits })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  return org ? org.balance : null;
}

async function alreadyRecorded(tx: Tx, reason: CreditReason, stripeRef: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: creditLedger.id })
    .from(creditLedger)
    .where(and(eq(creditLedger.reason, reason), eq(creditLedger.stripeRef, stripeRef)))
    .limit(1);
  return !!row;
}

export interface CreditChange {
  /** False when this Stripe reference was already booked (replay). */
  applied: boolean;
  delta: number;
  balance: number;
}

/**
 * Change the balance by `delta` and write the ledger row. A negative delta
 * never takes the balance below zero; the row records what was actually
 * removed. With `stripeRef`, a second call for the same reason and reference
 * is a no-op, whatever the event log says.
 */
export async function changeCredits(
  tx: Tx,
  args: {
    orgId: string;
    delta: number;
    reason: CreditReason;
    stripeRef?: string | null;
    stripePaymentIntent?: string | null;
    reservationId?: string | null;
    note?: string | null;
    createdBy?: string | null;
  },
): Promise<CreditChange> {
  const balance = await lockBalance(tx, args.orgId);
  if (balance == null) throw new Error(`organisation ${args.orgId} not found`);
  if (args.stripeRef && (await alreadyRecorded(tx, args.reason, args.stripeRef))) {
    return { applied: false, delta: 0, balance };
  }
  const delta = args.delta < 0 ? -Math.min(-args.delta, balance) : args.delta;
  const next = balance + delta;
  await tx
    .update(organisations)
    .set({ packCredits: next, updatedAt: new Date() })
    .where(eq(organisations.id, args.orgId));
  await tx.insert(creditLedger).values({
    orgId: args.orgId,
    delta,
    reason: args.reason,
    stripeRef: args.stripeRef ?? null,
    stripePaymentIntent: args.stripePaymentIntent ?? null,
    reservationId: args.reservationId ?? null,
    balanceAfter: next,
    note: args.note ?? null,
    createdBy: args.createdBy ?? null,
  });
  return { applied: true, delta, balance: next };
}

/** Manual adjustment by a platform admin. `note` says why. */
export function adjustCredits(
  tx: Tx,
  args: { orgId: string; delta: number; note: string; createdBy: string },
): Promise<CreditChange> {
  return changeCredits(tx, { ...args, reason: "admin" });
}

/** The purchase row of a pack payment, found by its payment intent. */
export async function findPackPurchase(tx: Tx, paymentIntentId: string) {
  const [row] = await tx
    .select()
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.reason, "purchase"),
        eq(creditLedger.stripePaymentIntent, paymentIntentId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Credits already taken back for a payment (refunds and disputes), as a positive number. */
export async function creditsTakenBack(tx: Tx, paymentIntentId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`COALESCE(-SUM(${creditLedger.delta}), 0)::int` })
    .from(creditLedger)
    .where(
      and(
        sql`${creditLedger.reason} IN ('refund', 'dispute')`,
        eq(creditLedger.stripePaymentIntent, paymentIntentId),
      ),
    );
  return row?.n ?? 0;
}

/** Newest ledger rows of an organisation, for the billing page. */
export async function listCreditLedger(orgId: string, limit = 50, conn: DbOrTx = db) {
  return conn
    .select({
      id: creditLedger.id,
      delta: creditLedger.delta,
      reason: creditLedger.reason,
      balanceAfter: creditLedger.balanceAfter,
      reservationId: creditLedger.reservationId,
      note: creditLedger.note,
      createdAt: creditLedger.createdAt,
    })
    .from(creditLedger)
    .where(eq(creditLedger.orgId, orgId))
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
    .limit(limit);
}

/** Organisations whose balance differs from the sum of their ledger. Should be empty. */
export async function findLedgerMismatches(conn: DbOrTx = db) {
  const rows = await conn.execute<{ org_id: string; balance: number; ledger: number }>(sql`
    SELECT o.id AS org_id, o.pack_credits AS balance, COALESCE(SUM(l.delta), 0)::int AS ledger
    FROM organisations o
    LEFT JOIN credit_ledger l ON l.org_id = o.id
    GROUP BY o.id
    HAVING o.pack_credits <> COALESCE(SUM(l.delta), 0)`);
  return [...rows].map((r) => ({ orgId: r.org_id, balance: r.balance, ledger: r.ledger }));
}
