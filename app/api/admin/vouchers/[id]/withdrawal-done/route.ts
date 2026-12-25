import { isUuid } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { recordEvent } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { ownVoucher } from "@/lib/vouchers/find";
import { entityOf } from "@/lib/vouchers/ledger";
import { refuseVisitors } from "@/lib/vouchers/visitors";
import { settleWithdrawal } from "@/lib/vouchers/withdrawal";

/** POST /api/admin/vouchers/[id]/withdrawal-done: "Widerruf erledigt", whether money went back or it was not the buyer. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const voucher = isUuid(id) ? await ownVoucher(ctx, id) : null;
  if (!voucher) return notFound("Gutschein nicht gefunden");
  try {
    refuseVisitors(ctx);
  } catch (err) {
    return billingErrorResponse(err);
  }
  await db.transaction(async (tx) => {
    if (await settleWithdrawal(tx, id, ctx.user.id)) await recordEvent(ctx, { action: "voucher.withdrawal_settled", entity: entityOf(voucher) }, tx);
  });
  return Response.json({ success: true });
}
