import { isUuid } from "@/lib/api-errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { paymentDetail } from "@/lib/payments/summary";
import { ownVoucher, voucherDetail } from "@/lib/vouchers/find";

/** GET /api/admin/vouchers/[id]: a voucher with every movement, and for one paid online its payment. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.sell");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const voucher = isUuid(id) ? await ownVoucher(ctx, id) : null;
  if (!voucher) return notFound("Gutschein nicht gefunden");
  // The payment belongs to the restaurant that sold it.
  const payment = voucher.soldBy === "online" && voucher.restaurantId === ctx.restaurantId ? await paymentDetail(id, "voucher") : null;
  return Response.json({ ...(await voucherDetail(voucher)), payment }, { headers: { "Cache-Control": "no-store" } });
}
