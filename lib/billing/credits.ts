/**
 * Pack-credit ledger (decision B6). `organisations.pack_credits` is the
 * running balance; it only ever changes together with a `credit_ledger` row,
 * in one transaction. Text messages have a balance of their own,
 * `sms_credits`, in the same ledger (`unit`). Consumption and release of single credits live in
 * quota.ts; purchases, refunds and disputes in packs.ts; the ledger itself and
 * manual adjustments are here.
 *
 * Every function expects the caller's transaction and locks the organisation
 * row itself.
 */
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creditLedger, organisations } from "@/lib/db/schema";
import type { CreditUnit } from "./plans";
import type { DbOrTx, Tx } from "./state";

export type CreditReason =
  | "purchase"
  | "consume"
  | "release"
  | "refund"
  | "refund_failed"
  | "dispute"
  | "dispute_ended"
  | "admin";

const BALANCE = { reservation: organisations.packCredits, sms: organisations.smsCredits } as const;

async function lockBalance(tx: Tx, orgId: string, unit: CreditUnit): Promise<number | null> {
  const [org] = await tx
    .select({ balance: BALANCE[unit] })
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
 * removed, and for a refund or dispute how much was missing. With `stripeRef`, a second call for the same reason and reference
 * is a no-op, whatever the event log says.
 */
export async function changeCredits(
  tx: Tx,
  args: {
    orgId: string;
    delta: number;
    reason: CreditReason;
    /** Whose balance; reservations when left out. */
    unit?: CreditUnit;
    stripeRef?: string | null;
    stripePaymentIntent?: string | null;
    reservationId?: string | null;
    /** A text message (lib/sms/credits.ts). */
    messageId?: number | null;
    restaurantId?: string | null;
    note?: string | null;
    createdBy?: string | null;
  },
): Promise<CreditChange> {
  const unit = args.unit ?? "reservation";
  const balance = await lockBalance(tx, args.orgId, unit);
  if (balance == null) throw new Error(`organisation ${args.orgId} not found`);
  if (args.stripeRef && (await alreadyRecorded(tx, args.reason, args.stripeRef))) {
    return { applied: false, delta: 0, balance };
  }
  const delta = args.delta < 0 ? -Math.min(-args.delta, balance) : args.delta;
  const next = balance + delta;
  await tx
    .update(organisations)
    .set({ ...(unit === "sms" ? { smsCredits: next } : { packCredits: next }), updatedAt: new Date() })
    .where(eq(organisations.id, args.orgId));
  await tx.insert(creditLedger).values({
    orgId: args.orgId,
    unit,
    delta,
    reason: args.reason,
    stripeRef: args.stripeRef ?? null,
    stripePaymentIntent: args.stripePaymentIntent ?? null,
    reservationId: args.reservationId ?? null,
    messageId: args.messageId ?? null,
    restaurantId: args.restaurantId ?? null,
    balanceAfter: next,
    missing: args.reason === "refund" || args.reason === "dispute" ? delta - args.delta : 0,
    note: args.note ?? null,
    createdBy: args.createdBy ?? null,
    // Not the start of the transaction: one event can write two rows, and the
    // ledger is read in this order.
    createdAt: sql`clock_timestamp()`,
  });
  return { applied: true, delta, balance: next };
}

/**
 * A cancelled reservation, or a text that did not arrive, has just returned
 * its credit (`usedBy`). If a refund or dispute came while the credit was in
 * use and found too few, the returned one belongs to that: take it back
 * again. The balance is then the same as if it had come back before the
 * refund.
 *
 * The caller holds the lock on the organisation.
 */
export async function payOffMissing(
  tx: Tx,
  { orgId, unit, usedBy }: { orgId: string; unit: CreditUnit; usedBy: { reservationId: string } | { messageId: number } },
): Promise<void> {
  const used = "messageId" in usedBy ? sql`used.message_id = ${usedBy.messageId}` : sql`used.reservation_id = ${usedBy.reservationId}`;
  const usedAt = sql`(
    SELECT max(used.created_at) FROM ${creditLedger} AS used
    WHERE ${used} AND used.unit = ${unit} AND used.reason = 'consume')`;
  const [short] = await tx
    .select()
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.orgId, orgId),
        eq(creditLedger.unit, unit),
        gt(creditLedger.missing, 0),
        gt(creditLedger.createdAt, usedAt),
      ),
    )
    .orderBy(asc(creditLedger.createdAt), asc(creditLedger.id))
    .limit(1);
  if (!short) return;
  await tx
    .update(creditLedger)
    .set({ missing: short.missing - 1 })
    .where(eq(creditLedger.id, short.id));
  await changeCredits(tx, {
    orgId,
    delta: -1,
    reason: short.reason as CreditReason,
    unit,
    stripePaymentIntent: short.stripePaymentIntent,
    reservationId: "reservationId" in usedBy ? usedBy.reservationId : null,
    note: short.note,
  });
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

/** Newest ledger rows of an organisation, for the billing page. */
export async function listCreditLedger(orgId: string, limit = 50, unit: CreditUnit = "reservation", conn: DbOrTx = db) {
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
    .where(and(eq(creditLedger.orgId, orgId), eq(creditLedger.unit, unit)))
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
    .limit(limit);
}

/** Organisations with a balance, of either kind, that differs from the sum of their ledger. Should be empty. */
export async function findLedgerMismatches(conn: DbOrTx = db) {
  const rows = await conn.execute<{ org_id: string; balance: number; ledger: number }>(sql`
    SELECT o.id AS org_id, b.balance, COALESCE(SUM(l.delta), 0)::int AS ledger
    FROM organisations o
    CROSS JOIN LATERAL (VALUES ('reservation', o.pack_credits), ('sms', o.sms_credits)) AS b(unit, balance)
    LEFT JOIN credit_ledger l ON l.org_id = o.id AND l.unit = b.unit
    GROUP BY o.id, b.unit, b.balance
    HAVING b.balance <> COALESCE(SUM(l.delta), 0)`);
  return [...rows].map((r) => ({ orgId: r.org_id, balance: r.balance, ledger: r.ledger }));
}
