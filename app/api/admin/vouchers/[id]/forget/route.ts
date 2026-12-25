import { eq } from "drizzle-orm";
import { isUuid } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { vouchers } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { ownVoucher } from "@/lib/vouchers/find";
import { entityOf } from "@/lib/vouchers/ledger";
import { forgetVoucher } from "@/lib/vouchers/people";
import { refuseVisitors } from "@/lib/vouchers/visitors";

/** POST /api/admin/vouchers/[id]/forget: takes names, addresses and the greeting off. The voucher counts as before. */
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
    await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.id, id)).for("update");
    await forgetVoucher(tx, id);
    await recordEvent(ctx, { action: "voucher.forgotten", entity: entityOf(voucher) }, tx);
  });
  return Response.json({ success: true });
}
