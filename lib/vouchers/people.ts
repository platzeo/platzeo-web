/** Names and addresses on vouchers: whose they are, and when they go. What was sold and redeemed stays, it is part of the books. */
import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { voucherEntries, vouchers, voucherWithdrawals } from "@/lib/db/schema";
import { addDaysStr, todayStr } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";

const NOBODY = { recipientName: "", message: "", buyerEmail: null, deliverTo: null };

const NOBODY_WITHDREW = { name: "", contract: "", email: null };

/** Bought by this address in a restaurant, for the export of a guest. */
export async function vouchersOfGuest(restaurantId: string, email: string) {
  if (isPlaceholderEmail(email)) return [];
  return db
    .select()
    .from(vouchers)
    .where(and(eq(vouchers.restaurantId, restaurantId), eq(vouchers.status, "active"), eq(sql`lower(${vouchers.buyerEmail})`, email.trim().toLowerCase())))
    .orderBy(vouchers.issuedAt);
}

/** What this address declared on "Vertrag widerrufen", for the same export. */
export async function withdrawalsOfGuest(restaurantId: string, email: string) {
  if (isPlaceholderEmail(email)) return [];
  const rows = await db
    .select()
    .from(voucherWithdrawals)
    .where(and(eq(voucherWithdrawals.restaurantId, restaurantId), eq(sql`lower(${voucherWithdrawals.email})`, email.trim().toLowerCase())))
    .orderBy(voucherWithdrawals.receivedAt);
  // One statement about several vouchers is one.
  return rows.filter((r, i) => !r.declarationId || rows.findIndex((o) => o.declarationId === r.declarationId) === i);
}

/**
 * Two guest records become one (lib/guests/merge.ts): what was bought, given
 * or withdrawn under the old address goes to the new one, or nobody would
 * find it for the export and when the guest is deleted.
 */
export async function moveVouchers(tx: Tx, restaurantId: string, from: string, to: string): Promise<void> {
  const here = eq(vouchers.restaurantId, restaurantId);
  await tx.update(vouchers).set({ buyerEmail: to }).where(and(here, eq(sql`lower(${vouchers.buyerEmail})`, from.toLowerCase())));
  await tx.update(vouchers).set({ deliverTo: to }).where(and(here, eq(sql`lower(${vouchers.deliverTo})`, from.toLowerCase())));
  await tx
    .update(voucherWithdrawals)
    .set({ email: to })
    .where(and(eq(voucherWithdrawals.restaurantId, restaurantId), eq(sql`lower(${voucherWithdrawals.email})`, from.toLowerCase())));
}

/** A guest is taken out of the data. Their vouchers still count for whoever has the code. */
export async function forgetGuest(tx: Tx, restaurantId: string, email: string): Promise<void> {
  if (isPlaceholderEmail(email)) return;
  const address = email.trim().toLowerCase();
  const here = eq(vouchers.restaurantId, restaurantId);
  const bought = and(here, eq(sql`lower(${vouchers.buyerEmail})`, address));
  // Their words go too, once whoever they were for has them; until then the mail needs them (giftSent in mail.ts).
  await tx.update(vouchers).set({ recipientName: "", message: "", deliverTo: null }).where(and(bought, or(isNull(vouchers.deliverTo), isNotNull(vouchers.giftSentAt), isNotNull(vouchers.giftFailedAt))));
  await tx.update(vouchers).set({ buyerEmail: null }).where(bought);
  await tx.update(voucherWithdrawals).set(NOBODY_WITHDREW).where(and(eq(voucherWithdrawals.restaurantId, restaurantId), eq(sql`lower(${voucherWithdrawals.email})`, address)));
  const given = and(here, eq(sql`lower(${vouchers.deliverTo})`, address));
  // One that has not gone out yet was paid for: the buyer passes it on.
  const planned = await tx.select().from(vouchers).where(and(given, eq(vouchers.status, "active"), isNull(vouchers.deliveredAt), isNotNull(vouchers.buyerEmail)));
  await tx.update(vouchers).set({ recipientName: "", message: "", deliverTo: null }).where(given);
  for (const voucher of planned) await queueVoucherMail(tx, "voucher.unaddressed", voucher);
}

/** "Daten entfernen" on one voucher, for a buyer who is no guest here. It counts as before for whoever has the code. */
export async function forgetVoucher(tx: Tx, voucherId: string): Promise<void> {
  await tx.update(vouchers).set({ ...NOBODY, updatedAt: new Date() }).where(eq(vouchers.id, voucherId));
  await tx.update(voucherWithdrawals).set(NOBODY_WITHDREW).where(eq(voucherWithdrawals.voucherId, voucherId));
}

/** The restaurants go, their books stay without names. */
export async function forgetRestaurants(tx: Tx, restaurantIds: string[]): Promise<void> {
  if (restaurantIds.length > 0) await tx.update(vouchers).set(NOBODY).where(inArray(vouchers.restaurantId, restaurantIds));
}

/** The nightly job: once a voucher has expired, a year after it was used up, and a week after nobody paid for it. */
export async function forgetOldVouchers(today: string = todayStr()): Promise<number> {
  const usedUp = sql`(
    SELECT e.balance = 0 AND e.created_at < ${addDaysStr(today, -365)}::date
    FROM ${voucherEntries} e WHERE e.voucher_id = ${vouchers.id} ORDER BY e.seq DESC LIMIT 1
  )`;
  const rows = await db
    .update(vouchers)
    .set(NOBODY)
    .where(
      and(
        or(isNotNull(vouchers.buyerEmail), isNotNull(vouchers.deliverTo), ne(vouchers.recipientName, ""), ne(vouchers.message, "")),
        or(lt(vouchers.validUntil, today), usedUp, and(isNull(vouchers.issuedAt), lt(vouchers.createdAt, sql`${addDaysStr(today, -7)}::date`))),
      ),
    )
    .returning({ id: vouchers.id });
  // Three years are the time in which somebody can still claim something (§ 195 BGB).
  await db.delete(voucherWithdrawals).where(lt(voucherWithdrawals.receivedAt, sql`${addDaysStr(today, -3 * 365)}::date`));
  return rows.length;
}
