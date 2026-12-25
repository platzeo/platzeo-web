/**
 * Whose payments somebody sees under "Zahlungen": the owner of the
 * organisation those of all its restaurants, everybody else those of the one
 * they work in. The payout is one for the whole account, so only who sees
 * all of its payments gets it.
 */
import { count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import type { RestaurantContext } from "@/lib/permissions/authorize";
import { allAccountsOf, type PaymentAccount } from "./account";
import type { LedgerScope } from "./ledger";

/** `account`: the one guests pay to now; null once it is disconnected. What was paid before stays to be seen. */
export type LedgerAccess = { account: PaymentAccount | null; scope: LedgerScope; wholeAccount: boolean; severalRestaurants: boolean };

export async function ledgerAccess(ctx: { via: RestaurantContext["via"]; restaurantId: string }): Promise<LedgerAccess | null> {
  const [restaurant] = await db.select({ orgId: restaurants.orgId }).from(restaurants).where(eq(restaurants.id, ctx.restaurantId));
  const accounts = await allAccountsOf(restaurant?.orgId ?? null);
  if (accounts.length === 0 || !restaurant.orgId) return null;
  const [{ n }] = await db.select({ n: count() }).from(restaurants).where(eq(restaurants.orgId, restaurant.orgId));
  const wholeAccount = ctx.via === "organisation" || n === 1;
  return {
    account: accounts.find((a) => !a.disconnectedAt && !a.replacedAt) ?? null,
    scope: { accountIds: accounts.map((a) => a.id), ...(wholeAccount ? {} : { restaurantId: ctx.restaurantId }) },
    wholeAccount,
    severalRestaurants: wholeAccount && n > 1,
  };
}
