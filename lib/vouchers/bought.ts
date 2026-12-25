/** What the browser that paid gets to see of its voucher, and which voucher a payment link opens. */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, restaurants, vouchers } from "@/lib/db/schema";
import type { PaymentLink } from "@/lib/payments/token";
import { showCode } from "./code";
import type { Voucher } from "./ledger";

export async function boughtVoucher(id: string, paid: boolean): Promise<{ code: string | null; validUntil: string | null }> {
  const [row] = paid ? await db.select().from(vouchers).where(eq(vouchers.id, id)) : [];
  return row?.status === "active" ? { code: showCode(row.code), validUntil: row.validUntil } : { code: null, validUntil: null };
}

/** The paid voucher of a payment link of this restaurant. Null: none, or the link is too old. */
export async function voucherOfLink(link: PaymentLink | null, slug: string): Promise<Voucher | null> {
  if (!link || link.collection || link.until < new Date()) return null;
  const [row] = await db
    .select({ voucher: vouchers, type: guestPayments.subjectType, slug: restaurants.slug })
    .from(guestPayments)
    .innerJoin(vouchers, eq(vouchers.id, guestPayments.subjectId))
    .innerJoin(restaurants, eq(restaurants.id, guestPayments.restaurantId))
    .where(eq(guestPayments.id, link.paymentId));
  return row?.type === "voucher" && row.slug === slug && row.voucher.status === "active" ? row.voucher : null;
}
