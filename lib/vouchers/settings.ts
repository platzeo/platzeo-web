import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, vouchers, voucherSettings } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { accountForPayment } from "@/lib/payments/account";
import { paymentsConfigured } from "@/lib/payments/config";
import type { Conn } from "@/lib/payments/store";
import { heldOn, inReach } from "./ledger";
import { DEFAULT_VOUCHER_SETTINGS, type VoucherSettings } from "./rules";

export async function loadVoucherSettings(restaurantId: string, conn: Conn = db): Promise<VoucherSettings> {
  const [row] = await conn.select().from(voucherSettings).where(eq(voucherSettings.restaurantId, restaurantId)).limit(1);
  if (!row) return DEFAULT_VOUCHER_SETTINGS;
  const { enabled, amounts, minCents, maxCents } = row;
  return { enabled, amounts, minCents, maxCents };
}

export async function saveVoucherSettings(tx: Tx, restaurantId: string, settings: VoucherSettings): Promise<void> {
  const values = { ...settings, updatedAt: new Date() };
  await tx.insert(voucherSettings).values({ restaurantId, ...values }).onConflictDoUpdate({ target: voucherSettings.restaurantId, set: values });
}

/**
 * What there is to do with vouchers, here or in another restaurant of the
 * organisation. "live": they are sold, or guests hold some with money on
 * them. "past": only the books are left. "none": the sale was never on.
 */
export type VoucherUse = "none" | "past" | "live";

export async function voucherUse(restaurant: { id: string; orgId: string | null }): Promise<VoucherUse> {
  // A row is there once somebody has switched the sale on.
  const settings = await db
    .select({ enabled: voucherSettings.enabled })
    .from(voucherSettings)
    .innerJoin(restaurants, eq(restaurants.id, voucherSettings.restaurantId))
    .where(restaurant.orgId ? eq(restaurants.orgId, restaurant.orgId) : eq(restaurants.id, restaurant.id));
  if (settings.some((s) => s.enabled)) return "live";
  const mine = inReach({ organisationId: restaurant.orgId, restaurantId: restaurant.id });
  const [any] = await db.select({ id: vouchers.id }).from(vouchers).where(and(mine, eq(vouchers.status, "active"))).limit(1);
  if (!any) return settings.length > 0 ? "past" : "none";
  return (await heldOn(db, mine)).cents > 0 ? "live" : "past";
}

/** Sold on the booking page: switched on, and guests can pay here in general. */
export async function sellsOnline(restaurantId: string): Promise<boolean> {
  return paymentsConfigured() && (await loadVoucherSettings(restaurantId)).enabled;
}

/** The page "/widerruf" is there as long as somebody may have bought one online, also when the sale is over. */
export async function mayWithdraw(restaurantId: string): Promise<boolean> {
  if (await sellsOnline(restaurantId)) return true;
  const [sold] = await db
    .select({ id: vouchers.id })
    .from(vouchers)
    .where(and(eq(vouchers.restaurantId, restaurantId), eq(vouchers.soldBy, "online"), eq(vouchers.status, "active")))
    .limit(1);
  return !!sold;
}

/** What the page "/gutschein" offers. `open` false: nothing can be sold right now. Null: this restaurant sells none. */
export async function voucherOffer(restaurantId: string): Promise<(VoucherSettings & { open: boolean }) | null> {
  if (!paymentsConfigured()) return null;
  const settings = await loadVoucherSettings(restaurantId);
  if (!settings.enabled) return null;
  const [restaurant] = await db.select({ orgId: restaurants.orgId }).from(restaurants).where(eq(restaurants.id, restaurantId));
  return { ...settings, open: (await accountForPayment(restaurant?.orgId ?? null)).usable };
}
