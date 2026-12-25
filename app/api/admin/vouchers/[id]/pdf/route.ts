import { apiError, isUuid } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { billingErrorResponse } from "@/lib/billing/errors";
import { recordEvent } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { ownVoucher } from "@/lib/vouchers/find";
import { entityOf } from "@/lib/vouchers/ledger";
import { renderSheet, sheetName } from "@/lib/vouchers/mail";
import { refuseVisitors } from "@/lib/vouchers/visitors";

/** GET /api/admin/vouchers/[id]/pdf: the sheet to print. The whole code is on it, so each one is in the log. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.sell");
  if (ctx instanceof Response) return ctx;
  if (!(await rateLimitDb(`voucher-print:${ctx.user.id}`, 30, 60_000)).ok) return apiError("RATE_LIMITED");
  const { id } = await params;
  const voucher = isUuid(id) ? await ownVoucher(ctx, id) : null;
  if (!voucher) return notFound("Gutschein nicht gefunden");
  try {
    refuseVisitors(ctx);
  } catch (err) {
    return billingErrorResponse(err);
  }
  const sheet = await renderSheet(voucher);
  await recordEvent(ctx, { action: "voucher.printed", entity: entityOf(voucher), realtime: false });
  return new Response(new Uint8Array(sheet), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sheetName(voucher)}"`, "Cache-Control": "no-store" },
  });
}
