import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { BillingError, billingErrorResponse } from "@/lib/billing/errors";
import { authorize } from "@/lib/permissions/authorize";
import { readCode } from "@/lib/vouchers/code";
import { voucherAtTill } from "@/lib/vouchers/find";

/** GET /api/admin/vouchers/lookup?code=: how a voucher stands, by its code or the address in the square one. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("vouchers.redeem");
  if (ctx instanceof Response) return ctx;
  // Enough for a full house, far too few to try codes.
  if (!(await rateLimitDb(`voucher:${ctx.user.id}`, 60, 60_000)).ok) return apiError("RATE_LIMITED");
  try {
    const code = readCode(request.nextUrl.searchParams.get("code"));
    if (!code) throw new BillingError("VOUCHER_CODE_WRONG", "Das ist kein vollständiger Code. Er hat zwölf Zeichen.", 400);
    return Response.json(await voucherAtTill(ctx, code), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
