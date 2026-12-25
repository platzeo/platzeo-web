/**
 * Finding a voucher and showing how it stands. By its code everybody who may
 * redeem one, and only what the till needs. By the buyer's address and with
 * names whoever may sell them.
 */
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { BillingError } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { restaurants, users, voucherEntries, vouchers } from "@/lib/db/schema";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { readCode, shortCode, showCode } from "./code";
import { balanceOf, inReach, isFrozen, moneyBack, type Voucher, type VoucherEntry, type VoucherReach } from "./ledger";
import { workDay } from "./rules";
import { openWithdrawal, withdrawalEnds } from "./withdrawal";

/** What the person at the till sees. */
export type VoucherAtTill = {
  code: string;
  value: number;
  balance: number;
  validUntil: string;
  expired: boolean;
  /** The bank is asking about the purchase. */
  frozen: boolean;
  /** Somebody withdrew from the purchase, and staff have not dealt with it. */
  withdrawn: boolean;
  /** Redemptions that can still be taken back, the newest first. */
  today: { entry: number; amount: number; at: string }[];
};

export async function voucherAtTill(reach: VoucherReach, code: string): Promise<VoucherAtTill> {
  const [voucher] = await db
    .select()
    .from(vouchers)
    .where(and(inReach(reach), eq(vouchers.status, "active"), or(eq(vouchers.code, code), sql`${vouchers.oldCodes} ? ${code}`)))
    .limit(1);
  if (!voucher) throw new BillingError("VOUCHER_UNKNOWN", "Diesen Gutschein gibt es nicht. Bitte prüfen Sie den Code.", 404);
  if (voucher.code !== code) throw new BillingError("VOUCHER_REPLACED", "Dieser Code gilt nicht mehr. Für den Gutschein wurde ein neuer ausgestellt.", 409);
  return atTill(voucher);
}

async function atTill(voucher: Voucher): Promise<VoucherAtTill> {
  const today = todayStr();
  const rows = await db.select().from(voucherEntries).where(eq(voucherEntries.voucherId, voucher.id)).orderBy(desc(voucherEntries.seq));
  const undone = new Set(rows.map((r) => r.undoes));
  return {
    code: showCode(voucher.code),
    value: voucher.value,
    balance: rows[0]?.balance ?? 0,
    validUntil: voucher.validUntil!,
    expired: voucher.validUntil! < today,
    frozen: await isFrozen(db, voucher.id),
    withdrawn: (await openWithdrawal(db, voucher.id)) !== null,
    today: rows
      .filter((r) => r.kind === "redeem" && !undone.has(r.seq) && workDay(r.createdAt) === workDay(new Date()))
      .map((r) => ({ entry: r.seq, amount: -r.amount, at: r.createdAt.toISOString() })),
  };
}

export type VoucherRow = {
  id: string;
  /** In a list only the end of it. */
  code: string;
  value: number;
  balance: number;
  soldAt: string;
  soldBy: Voucher["soldBy"];
  paidWith: Voucher["paidWith"];
  validUntil: string;
  buyerEmail: string | null;
  recipientName: string;
  deliverTo: string | null;
  /** Goes out on this day; null: at once, or it has. */
  deliverOn: string | null;
};

const rowOf = (v: Voucher, balance: number): VoucherRow => ({
  id: v.id,
  code: shortCode(v.code),
  value: v.value,
  balance,
  soldAt: v.issuedAt!.toISOString(),
  soldBy: v.soldBy,
  paidWith: v.paidWith,
  validUntil: v.validUntil!,
  buyerEmail: v.buyerEmail,
  recipientName: v.recipientName,
  deliverTo: v.deliverTo,
  deliverOn: v.deliveredAt ? null : v.deliverOn,
});

const PAGE = 50;

/**
 * Without a search what this restaurant sold, the newest first. A code or a
 * full address also finds one from another restaurant of the organisation:
 * it counts here too, and its guest stands at the counter.
 */
export async function listVouchers(reach: VoucherReach, search: string, offset: number): Promise<{ rows: VoucherRow[]; more: boolean }> {
  const here = eq(vouchers.restaurantId, reach.restaurantId);
  const q = search.trim();
  const code = readCode(q);
  const part = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const which: SQL | undefined = !q
    ? here
    : code
      ? eq(vouchers.code, code)
      : or(eq(sql`lower(${vouchers.buyerEmail})`, q.toLowerCase()), and(here, or(ilike(vouchers.buyerEmail, part), ilike(vouchers.recipientName, part))));
  const found = await db
    .select()
    .from(vouchers)
    .where(and(inReach(reach), eq(vouchers.status, "active"), which))
    .orderBy(desc(vouchers.issuedAt), desc(vouchers.id))
    .limit(PAGE + 1)
    .offset(offset);
  const page = found.slice(0, PAGE);
  const last = page.length
    ? await db
        .selectDistinctOn([voucherEntries.voucherId], { id: voucherEntries.voucherId, balance: voucherEntries.balance })
        .from(voucherEntries)
        .where(inArray(voucherEntries.voucherId, page.map((v) => v.id)))
        .orderBy(voucherEntries.voucherId, desc(voucherEntries.seq))
    : [];
  return { rows: page.map((v) => rowOf(v, last.find((l) => l.id === v.id)?.balance ?? 0)), more: found.length > PAGE };
}

export type VoucherDetail = VoucherRow & {
  message: string;
  /** What became of the mail to the person it is for; null: there is none. */
  gift: "planned" | "queued" | "sent" | "failed" | null;
  /** Declared with "Vertrag widerrufen" and not dealt with yet. `own`: with the buyer's address; null: that is not known any more. */
  withdrawal: { at: string; name: string; email: string; own: boolean | null } | null;
  /** Bought online, not used, and withdrawn in time or still in the time to do so: the whole price goes back in one step. */
  returnable: boolean;
  frozen: boolean;
  /** Went back or was called back although it was spent already. */
  loss: number;
  entries: { kind: VoucherEntry["kind"]; amount: number; balance: number; at: string; restaurant: string | null; by: string | null; note: string | null }[];
};

export async function ownVoucher(reach: VoucherReach, id: string): Promise<Voucher | null> {
  const [voucher] = await db.select().from(vouchers).where(and(eq(vouchers.id, id), eq(vouchers.status, "active"), inReach(reach)));
  return voucher ?? null;
}

/** `whole`: with the whole code, which is not for somebody who is only visiting for the platform. */
export async function voucherDetail(voucher: Voucher, whole: boolean): Promise<VoucherDetail> {
  const [entries, frozen, back, balance, withdrawal] = await Promise.all([
    db
      .select({ entry: voucherEntries, restaurant: restaurants.name, firstName: users.firstName, lastName: users.lastName })
      .from(voucherEntries)
      .leftJoin(restaurants, eq(restaurants.id, voucherEntries.restaurantId))
      .leftJoin(users, eq(users.id, voucherEntries.createdBy))
      .where(eq(voucherEntries.voucherId, voucher.id))
      .orderBy(voucherEntries.seq),
    isFrozen(db, voucher.id),
    moneyBack(db, voucher.id),
    balanceOf(db, voucher.id),
    openWithdrawal(db, voucher.id),
  ]);
  const ends = withdrawalEnds(voucher.issuedAt!);
  const inTime = todayStr() <= ends || (!!withdrawal && dateStrInTz(withdrawal.receivedAt) <= ends);
  const taken = -entries.filter((e) => e.entry.kind === "refund" || e.entry.kind === "dispute").reduce((n, e) => n + e.entry.amount, 0);
  return {
    ...rowOf(voucher, balance),
    ...(whole ? { code: showCode(voucher.code) } : {}),
    message: voucher.message,
    gift: !voucher.deliverTo ? null : voucher.giftFailedAt ? "failed" : voucher.giftSentAt ? "sent" : voucher.deliveredAt ? "queued" : "planned",
    withdrawal:
      withdrawal && balance > 0
        ? { at: withdrawal.receivedAt.toISOString(), name: withdrawal.name, email: withdrawal.email ?? "", own: voucher.buyerEmail && withdrawal.email ? withdrawal.byBuyer : null }
        : null,
    returnable: voucher.soldBy === "online" && balance === voucher.value && inTime,
    frozen,
    loss: back ? Math.max(back.refund + back.dispute - taken, 0) : 0,
    entries: entries.map(({ entry: e, restaurant, firstName, lastName }) => ({
      kind: e.kind,
      amount: e.amount,
      balance: e.balance,
      at: e.createdAt.toISOString(),
      restaurant,
      by: [firstName, lastName].filter(Boolean).join(" ") || null,
      note: e.note,
    })),
  };
}
