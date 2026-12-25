/**
 * Vouchers for the books: what is still open at the end of a day, and every
 * sale, redemption and refund of a period. The owner of the organisation
 * sees all of its restaurants, everybody else what theirs sold and what was
 * redeemed there.
 */
import { and, asc, count, eq, gte, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, paymentAttempts, restaurants, voucherEntries, vouchers } from "@/lib/db/schema";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import { inReach, type BookScope, type Voucher, type VoucherEntry } from "./ledger";

export async function bookScope(ctx: Pick<RestaurantContext, "via" | "restaurantId" | "organisationId">): Promise<BookScope> {
  const { organisationId, restaurantId } = ctx;
  const reach = { organisationId, restaurantId };
  if (!organisationId) return { reach, restaurantId };
  const [{ n }] = await db.select({ n: count() }).from(restaurants).where(eq(restaurants.orgId, organisationId));
  return { reach, restaurantId: ctx.via === "organisation" || n === 1 ? null : restaurantId };
}

export const ENTRY_WORDS: Record<VoucherEntry["kind"], string> = {
  issue: "Verkauf",
  redeem: "Einlösung",
  undo: "Einlösung zurückgenommen",
  refund: "Erstattung",
  dispute: "Zurückgebucht",
};

export const SOLD_WORDS = (v: Pick<Voucher, "soldBy" | "paidWith">): string =>
  v.soldBy === "online" ? "online" : v.paidWith === "cash" ? "im Restaurant, bar" : "im Restaurant, Karte";

/** From the first day to the last, both included, in the order they were booked. */
export async function movements(scope: BookScope, from: string, to: string) {
  const mine = scope.restaurantId;
  return db
    .select({ entry: voucherEntries, voucher: vouchers, restaurant: restaurants.name, stripeId: paymentAttempts.stripeIntentId })
    .from(voucherEntries)
    .innerJoin(vouchers, eq(vouchers.id, voucherEntries.voucherId))
    .leftJoin(restaurants, eq(restaurants.id, voucherEntries.restaurantId))
    .leftJoin(guestPayments, and(eq(guestPayments.subjectType, "voucher"), eq(guestPayments.subjectId, vouchers.id), eq(voucherEntries.kind, "issue")))
    .leftJoin(paymentAttempts, and(eq(paymentAttempts.paymentId, guestPayments.id), eq(paymentAttempts.state, "succeeded")))
    .where(
      and(
        inReach(scope.reach),
        gte(voucherEntries.createdAt, zonedMidnight(from)),
        lt(voucherEntries.createdAt, zonedMidnight(addDaysStr(to, 1))),
        mine ? or(eq(vouchers.restaurantId, mine), eq(voucherEntries.restaurantId, mine)) : undefined,
      ),
    )
    .orderBy(asc(voucherEntries.seq));
}
