/**
 * What is left on a voucher and everything that changes it. There is no
 * balance to overwrite: every movement is an entry, the database books it
 * under the lock on the voucher and refuses one that leaves less than
 * nothing or more than the voucher was sold for (0089).
 *
 *  - Here the voucher is locked first, always. For one that was paid online
 *    its payment comes after it (lib/payments/store.ts), so two waiters, a
 *    refund and a dispute stand in one line.
 *  - Every press of a button has an id of its own. Repeated, it answers with
 *    what the first one did.
 *  - What went back of the purchase leaves the voucher in the same step that
 *    writes the refund down, before Stripe is asked (`followMoney`), and
 *    comes back when the refund comes to nothing.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, sum, type SQL } from "drizzle-orm";
import { BillingError } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { guestPayments, paymentDisputes, paymentRefunds, voucherEntries, vouchers } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, todayStr, zonedMidnight } from "@/lib/dates";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { formatCents } from "@/lib/payments/guarantee";
import { OPEN_DISPUTES, type Conn } from "@/lib/payments/store";
import { dispatchWebhook } from "@/lib/webhooks";
import { formatValidUntil, workDay } from "./rules";

export type Voucher = typeof vouchers.$inferSelect;
export type VoucherEntry = typeof voucherEntries.$inferSelect;

/** Who is asking: a voucher counts in every restaurant of the organisation it was sold in. */
export type VoucherReach = { organisationId: string | null; restaurantId: string };

/** Of a restaurant's status: nobody can redeem anything there. */
export const CLOSED = ["setup", "suspended", "archived"] as const;

export const inReach = (reach: VoucherReach): SQL =>
  reach.organisationId ? eq(vouchers.orgId, reach.organisationId) : and(isNull(vouchers.orgId), eq(vouchers.restaurantId, reach.restaurantId))!;

const euro = (cents: number) => formatCents(cents, "de");

export const lastEntry = async (conn: Conn, voucherId: string): Promise<VoucherEntry | null> =>
  (await conn.select().from(voucherEntries).where(eq(voucherEntries.voucherId, voucherId)).orderBy(desc(voucherEntries.seq)).limit(1))[0] ?? null;

export const balanceOf = async (conn: Conn, voucherId: string): Promise<number> => (await lastEntry(conn, voucherId))?.balance ?? 0;

/** What was spent of each and not taken back. */
export async function balancesOf(conn: Conn, ids: string[]): Promise<Map<string, { spent: number }>> {
  const rows = await conn
    .select({ id: voucherEntries.voucherId, spent: sql<number>`-sum(${voucherEntries.amount})::int` })
    .from(voucherEntries)
    .where(and(inArray(voucherEntries.voucherId, ids), inArray(voucherEntries.kind, ["redeem", "undo"])))
    .groupBy(voucherEntries.voucherId);
  return new Map(rows.map((r) => [r.id, { spent: r.spent }]));
}

/**
 * What is still on the vouchers that count: how many, and how much. One a
 * buyer is paying for right now counts with its value.
 */
export async function heldOn(conn: Conn, which: SQL): Promise<{ count: number; cents: number }> {
  const left = sql`CASE WHEN ${vouchers.status} = 'pending' THEN ${vouchers.value}
    ELSE coalesce((SELECT e.balance FROM ${voucherEntries} e WHERE e.voucher_id = ${vouchers.id} ORDER BY e.seq DESC LIMIT 1), 0) END`;
  const [row] = await conn
    .select({ count: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${left}), 0)::int` })
    .from(vouchers)
    .where(and(which, or(eq(vouchers.status, "pending"), and(eq(vouchers.status, "active"), gte(vouchers.validUntil, todayStr()))), sql`${left} > 0`));
  return row;
}

/** The one place that writes an entry. The voucher is locked. */
export async function book(tx: Tx, entry: Omit<typeof voucherEntries.$inferInsert, "seq" | "balance">): Promise<VoucherEntry> {
  const [row] = await tx.insert(voucherEntries).values(entry).returning();
  return row;
}

/** The bank is asking about the purchase: until it has decided nobody knows whose money it is. */
export async function isFrozen(conn: Conn, voucherId: string): Promise<boolean> {
  const [open] = await conn
    .select({ id: paymentDisputes.id })
    .from(paymentDisputes)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentDisputes.paymentId))
    .where(and(eq(guestPayments.subjectType, "voucher"), eq(guestPayments.subjectId, voucherId), inArray(paymentDisputes.state, OPEN_DISPUTES)))
    .limit(1);
  return !!open;
}

// ── Redeeming ─────────────────────────────────────────────────────

export type Redeemed = {
  /** Names the entry, to take it back. */
  entry: number;
  redeemed: number;
  balance: number;
  /** What the guest still has to pay. */
  open: number;
};

const unknown = () => new BillingError("VOUCHER_UNKNOWN", "Diesen Gutschein gibt es nicht. Bitte prüfen Sie den Code.", 404);
const replaced = () => new BillingError("VOUCHER_REPLACED", "Dieser Code gilt nicht mehr. Für den Gutschein wurde ein neuer ausgestellt.", 409);

/** `code`: read and normalised. Locked until the end of the transaction. */
async function lockByCode(tx: Tx, reach: VoucherReach, code: string): Promise<Voucher> {
  const [voucher] = await tx
    .select()
    .from(vouchers)
    .where(and(inReach(reach), eq(vouchers.status, "active"), or(eq(vouchers.code, code), sql`${vouchers.oldCodes} ? ${code}`)))
    .limit(1)
    .for("update");
  if (!voucher) throw unknown();
  if (voucher.code !== code) throw replaced();
  return voucher;
}

/** The smaller of the bill and what is left. */
export async function redeemVoucher(order: {
  reach: VoucherReach;
  by: EventBy;
  userId: string | null;
  code: string;
  /** The bill, in cents. */
  bill: number;
  actionId: string;
  /** The restaurant takes one whose time is over. */
  acceptExpired?: boolean;
  now?: Date;
}): Promise<Redeemed> {
  const now = order.now ?? new Date();
  const { voucher, entry, fresh } = await db.transaction(async (tx) => {
    const voucher = await lockByCode(tx, order.reach, order.code);
    const [earlier] = await tx.select().from(voucherEntries).where(eq(voucherEntries.actionId, order.actionId));
    if (earlier) {
      if (earlier.voucherId !== voucher.id || earlier.kind !== "redeem") throw unknown();
      return { voucher, entry: earlier, fresh: false };
    }
    if (await isFrozen(tx, voucher.id)) {
      throw new BillingError("VOUCHER_FROZEN", "Der Kauf dieses Gutscheins wird gerade bei der Bank geprüft. Bis zur Entscheidung kann er nicht eingelöst werden.", 409);
    }
    if (voucher.validUntil! < dateStrInTz(now) && !order.acceptExpired) {
      throw new BillingError("VOUCHER_EXPIRED", `Dieser Gutschein war bis ${formatValidUntil(voucher.validUntil!, "de")} gültig.`, 409);
    }
    const left = await balanceOf(tx, voucher.id);
    if (left === 0) throw new BillingError("VOUCHER_EMPTY", "Auf diesem Gutschein ist nichts mehr.", 409);
    const amount = Math.min(order.bill, left);
    const entry = await book(tx, {
      voucherId: voucher.id,
      kind: "redeem",
      amount: -amount,
      restaurantId: order.reach.restaurantId,
      actionId: order.actionId,
      createdBy: order.userId,
    });
    await recordEvent(
      order.by,
      { action: "voucher.redeemed", entity: entityOf(voucher), summary: `${euro(amount)} vom Gutschein eingelöst, Rest ${euro(entry.balance)}`, meta: { cents: amount } },
      tx,
    );
    return { voucher, entry, fresh: true };
  });
  const redeemed = -entry.amount;
  if (fresh) dispatchWebhook({ restaurantId: order.reach.restaurantId, event: "voucher.redeemed", data: { voucher, balance: entry.balance, amount: redeemed } });
  return { entry: entry.seq, redeemed, balance: entry.balance, open: Math.max(order.bill - redeemed, 0) };
}

/** A redemption that was a mistake, until the end of the working day (`workDay`). */
export async function undoRedemption(order: {
  reach: VoucherReach;
  by: EventBy;
  userId: string | null;
  entry: number;
  now?: Date;
}): Promise<{ balance: number }> {
  const now = order.now ?? new Date();
  const { balance, undone } = await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ entry: voucherEntries, voucher: vouchers })
      .from(voucherEntries)
      .innerJoin(vouchers, eq(vouchers.id, voucherEntries.voucherId))
      .where(and(eq(voucherEntries.seq, order.entry), eq(voucherEntries.kind, "redeem"), inReach(order.reach)))
      .for("update", { of: vouchers });
    if (!found) throw new BillingError("VOUCHER_ENTRY_UNKNOWN", "Diese Einlösung gibt es nicht.", 404);
    const { entry, voucher } = found;
    const [earlier] = await tx.select().from(voucherEntries).where(eq(voucherEntries.undoes, entry.seq));
    if (earlier) return { balance: await balanceOf(tx, voucher.id), undone: null };
    if (workDay(entry.createdAt) !== workDay(now)) {
      throw new BillingError("VOUCHER_UNDO_TOO_LATE", "Eine Einlösung lässt sich nur bis 4 Uhr am nächsten Morgen zurücknehmen.", 409);
    }
    await book(tx, {
      voucherId: voucher.id,
      kind: "undo",
      amount: -entry.amount,
      undoes: entry.seq,
      restaurantId: order.reach.restaurantId,
      createdBy: order.userId,
    });
    // Money that went back while it was spent is taken off now.
    await followMoney(tx, voucher);
    const balance = await balanceOf(tx, voucher.id);
    await recordEvent(
      order.by,
      { action: "voucher.undone", entity: entityOf(voucher), summary: `Einlösung von ${euro(-entry.amount)} zurückgenommen, Rest ${euro(balance)}`, meta: { cents: -entry.amount } },
      tx,
    );
    return { balance, undone: { voucher, amount: -entry.amount } };
  });
  if (undone) dispatchWebhook({ restaurantId: order.reach.restaurantId, event: "voucher.undone", data: { ...undone, balance } });
  return { balance };
}

// ── Money of the purchase that goes back ──────────────────────────

/** What went back or was called back, and how much of it the voucher no longer had. */
export async function moneyBack(conn: Conn, voucherId: string): Promise<{ refund: number; dispute: number } | null> {
  const [payment] = await conn
    .select({ id: guestPayments.id })
    .from(guestPayments)
    .where(and(eq(guestPayments.subjectType, "voucher"), eq(guestPayments.subjectId, voucherId)))
    .limit(1);
  if (!payment) return null;
  const [refunds, disputes] = [
    await conn.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, payment.id)),
    await conn.select().from(paymentDisputes).where(and(eq(paymentDisputes.paymentId, payment.id), eq(paymentDisputes.state, "lost"))),
  ];
  const total = (rows: { amount: number }[]) => rows.reduce((n, r) => n + r.amount, 0);
  return { refund: total(refunds.filter((r) => r.state !== "failed" && r.state !== "canceled")), dispute: total(disputes) };
}

/**
 * Bring the voucher in line with what went back of its purchase: it is
 * compared with what was taken off for it so far. What was spent already
 * cannot be taken off, that is the restaurant's loss. The voucher is locked.
 * One sold over the counter has no payment, and nothing to follow.
 */
export async function followMoney(tx: Tx, voucher: Pick<Voucher, "id" | "status">): Promise<void> {
  if (voucher.status !== "active") return;
  const wanted = await moneyBack(tx, voucher.id);
  if (!wanted) return;
  const rows = await tx
    .select({ kind: voucherEntries.kind, amount: sum(voucherEntries.amount).mapWith(Number) })
    .from(voucherEntries)
    .where(and(eq(voucherEntries.voucherId, voucher.id), inArray(voucherEntries.kind, ["refund", "dispute"])))
    .groupBy(voucherEntries.kind);
  const missing = (["refund", "dispute"] as const).map((kind) => ({ kind, amount: wanted[kind] + (rows.find((r) => r.kind === kind)?.amount ?? 0) }));
  // First what comes back, so there is something to take the rest from.
  for (const { kind, amount } of missing) if (amount < 0) await book(tx, { voucherId: voucher.id, kind, amount: -amount });
  for (const { kind, amount } of missing) {
    const take = Math.min(amount, await balanceOf(tx, voucher.id));
    if (take > 0) await book(tx, { voucherId: voucher.id, kind, amount: -take });
  }
}

/** One sold over the counter: the money goes back there, and off the voucher. */
export async function payOut(order: {
  reach: VoucherReach;
  by: EventBy;
  userId: string | null;
  voucherId: string;
  amount: number;
  /** What was left when the person looked. */
  seen: number;
  note: string | null;
}): Promise<{ balance: number }> {
  const { voucher, balance } = await db.transaction(async (tx) => {
    const [voucher] = await tx
      .select()
      .from(vouchers)
      .where(and(eq(vouchers.id, order.voucherId), eq(vouchers.status, "active"), inReach(order.reach)))
      .for("update");
    if (!voucher) throw new BillingError("VOUCHER_UNKNOWN", "Diesen Gutschein gibt es nicht.", 404);
    if (voucher.soldBy !== "counter") {
      throw new BillingError("VOUCHER_PAID_ONLINE", "Dieser Gutschein wurde online bezahlt. Erstatten Sie die Zahlung.", 409);
    }
    const left = await balanceOf(tx, voucher.id);
    if (left !== order.seen) throw new BillingError("VOUCHER_CHANGED", "Hier wurde inzwischen etwas geändert. Bitte prüfen Sie den neuen Stand.", 409);
    if (order.amount > left) {
      throw new BillingError("AMOUNT_TOO_HIGH", left > 0 ? `Es können höchstens ${euro(left)} ausgezahlt werden.` : "Auf diesem Gutschein ist nichts mehr.", 409);
    }
    const entry = await book(tx, {
      voucherId: voucher.id,
      kind: "refund",
      amount: -order.amount,
      restaurantId: order.reach.restaurantId,
      note: order.note,
      createdBy: order.userId,
    });
    await recordEvent(
      order.by,
      { action: "voucher.paid_out", entity: entityOf(voucher), summary: `${euro(order.amount)} vom Gutschein ausgezahlt, Rest ${euro(entry.balance)}`, meta: { cents: order.amount } },
      tx,
    );
    return { voucher, balance: entry.balance };
  });
  dispatchWebhook({ restaurantId: order.reach.restaurantId, event: "voucher.paid_out", data: { voucher, balance, amount: order.amount } });
  return { balance };
}

/** For the activity log: which voucher, and nobody's name. The code is money and is not written down there. */
export const entityOf = (voucher: Pick<Voucher, "id" | "value">) => ({ type: "voucher", id: voucher.id, label: `Gutschein über ${euro(voucher.value)}` });

// ── The books ─────────────────────────────────────────────────────

/** `restaurantId`: only what was sold there; null: the whole organisation. */
export type BookScope = { reach: VoucherReach; restaurantId: string | null };

const soldIn = (scope: BookScope) => and(inReach(scope.reach), scope.restaurantId ? eq(vouchers.restaurantId, scope.restaurantId) : undefined);

/** What is still open on all vouchers together at the end of a day. */
export async function openOn(scope: BookScope, day: string): Promise<{ voucher: Voucher; balance: number }[]> {
  const rows = await db
    .select({ voucher: vouchers, balance: sum(voucherEntries.amount).mapWith(Number) })
    .from(vouchers)
    .innerJoin(voucherEntries, eq(voucherEntries.voucherId, vouchers.id))
    .where(and(soldIn(scope), lt(voucherEntries.createdAt, zonedMidnight(addDaysStr(day, 1)))))
    .groupBy(vouchers.id)
    .orderBy(asc(vouchers.issuedAt));
  return rows.filter((r) => r.balance > 0);
}
