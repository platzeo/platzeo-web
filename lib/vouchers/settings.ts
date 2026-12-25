import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, vouchers, voucherSettings } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { accountForPayment } from "@/lib/payments/account";
import { paymentsConfigured } from "@/lib/payments/config";
import type { Conn } from "@/lib/payments/store";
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

/** Here or in another restaurant of the organisation. */
export async function sellsVouchers(restaurant: { id: string; orgId: string | null }): Promise<boolean> {
  const [row] = await db
    .select({ id: voucherSettings.restaurantId })
    .from(voucherSettings)
    .innerJoin(restaurants, eq(restaurants.id, voucherSettings.restaurantId))
    .where(and(eq(voucherSettings.enabled, true), restaurant.orgId ? eq(restaurants.orgId, restaurant.orgId) : eq(restaurants.id, restaurant.id)))
    .limit(1);
  return !!row;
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
