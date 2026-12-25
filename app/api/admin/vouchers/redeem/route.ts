import { z } from "zod";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { billingErrorResponse } from "@/lib/billing/errors";
import { authorize } from "@/lib/permissions/authorize";
import { readCode } from "@/lib/vouchers/code";
import { redeemVoucher, undoRedemption } from "@/lib/vouchers/ledger";
import { refuseVisitors } from "@/lib/vouchers/visitors";

const redeemSchema = z.object({
  code: z.string().max(500),
  /** The bill, in cents. The smaller of it and what is left is taken. */
  bill: z.number().int().min(1, "Bitte den Betrag der Rechnung eingeben").max(10_000_000),
  /** One per press of the button: repeated, it answers with what the first one did. */
  actionId: z.string().uuid(),
  acceptExpired: z.boolean().optional(),
});

/** POST /api/admin/vouchers/redeem → { entry, redeemed, balance, open } */
export async function POST(request: Request) {
  const ctx = await authorize("vouchers.redeem");
  if (ctx instanceof Response) return ctx;
  if (!(await rateLimitDb(`voucher:${ctx.user.id}`, 30, 60_000)).ok) return apiError("RATE_LIMITED");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = redeemSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const code = readCode(parsed.data.code);
  if (!code) return validationError({ code: "Das ist kein vollständiger Code. Er hat zwölf Zeichen." });
  try {
    refuseVisitors(ctx);
    return Response.json(await redeemVoucher({ ...parsed.data, code, reach: ctx, by: ctx, userId: ctx.user.id }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}

/** DELETE /api/admin/vouchers/redeem { entry }: takes a redemption of today back. */
export async function DELETE(request: Request) {
  const ctx = await authorize("vouchers.redeem");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = z.object({ entry: z.number().int().min(1) }).safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    refuseVisitors(ctx);
    return Response.json(await undoRedemption({ reach: ctx, by: ctx, userId: ctx.user.id, entry: parsed.data.entry }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
