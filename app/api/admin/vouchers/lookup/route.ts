import { apiError, readJson } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { BillingError, billingErrorResponse } from "@/lib/billing/errors";
import { authorize } from "@/lib/permissions/authorize";
import { readCode } from "@/lib/vouchers/code";
import { voucherAtTill } from "@/lib/vouchers/find";

/**
 * POST /api/admin/vouchers/lookup { code }: how a voucher stands, by its code
 * or the address in the square one. Not a GET: the code would stand in the
 * log of the web server.
 */
export async function POST(request: Request) {
  const ctx = await authorize("vouchers.redeem");
  if (ctx instanceof Response) return ctx;
  // Enough for a full house, far too few to try codes.
  if (!(await rateLimitDb(`voucher:${ctx.user.id}`, 60, 60_000)).ok) return apiError("RATE_LIMITED");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  try {
    const code = readCode(body.code);
    if (!code) throw new BillingError("VOUCHER_CODE_WRONG", "Das ist kein vollständiger Code. Er hat zwölf Zeichen.", 400);
    return Response.json(await voucherAtTill(ctx, code), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
