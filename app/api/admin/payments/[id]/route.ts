import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { apiError, isUuid } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { guestPayments } from "@/lib/db/schema";
import { paymentDetail } from "@/lib/payments/summary";
import type { PaymentSubject } from "@/lib/payments/guarantee";
import { authorize } from "@/lib/permissions/authorize";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";

/** Who sees the booking sees how it is paid. */
const READS: Record<PaymentSubject, RestaurantPermission> = {
  reservation: "reservations.read",
  signup: "events.signups.read",
  activity: "resources.bookings.read", voucher: "vouchers.read",
};

/** GET /api/admin/payments/[id]: one payment in full, whatever it is for. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(Object.values(READS));
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const notFound = () => apiError("NOT_FOUND", { error: "Zahlung nicht gefunden" });
  if (!isUuid(id)) return notFound();
  const [row] = await db
    .select({ type: guestPayments.subjectType, subjectId: guestPayments.subjectId })
    .from(guestPayments)
    .where(and(eq(guestPayments.id, id), eq(guestPayments.restaurantId, ctx.restaurantId)));
  if (!row) return notFound();
  const denied = await ctx.require(READS[row.type]);
  if (denied) return denied;
  const payment = await paymentDetail(row.subjectId, row.type);
  return payment ? Response.json({ payment }, { headers: { "Cache-Control": "no-store" } }) : notFound();
}
