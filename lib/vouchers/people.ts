/** Names and addresses on vouchers: whose they are, and when they go. What was sold and redeemed stays, it is part of the books. */
import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { voucherEntries, vouchers } from "@/lib/db/schema";
import { addDaysStr, todayStr } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";

const NOBODY = { recipientName: "", message: "", buyerEmail: null, deliverTo: null };

/** Bought by this address in a restaurant, for the export of a guest. */
export async function vouchersOfGuest(restaurantId: string, email: string) {
  if (isPlaceholderEmail(email)) return [];
  return db
    .select()
    .from(vouchers)
    .where(and(eq(vouchers.restaurantId, restaurantId), eq(vouchers.status, "active"), eq(sql`lower(${vouchers.buyerEmail})`, email.trim().toLowerCase())))
    .orderBy(vouchers.issuedAt);
}

/** A guest is taken out of the data. Their vouchers still count for whoever has the code. */
export async function forgetGuest(tx: Tx, restaurantId: string, email: string): Promise<void> {
  if (isPlaceholderEmail(email)) return;
  const address = email.trim().toLowerCase();
  const here = eq(vouchers.restaurantId, restaurantId);
  await tx.update(vouchers).set({ buyerEmail: null }).where(and(here, eq(sql`lower(${vouchers.buyerEmail})`, address)));
  await tx.update(vouchers).set({ recipientName: "", message: "", deliverTo: null }).where(and(here, eq(sql`lower(${vouchers.deliverTo})`, address)));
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
  return rows.length;
}
