import { type NextRequest } from "next/server";
import { z } from "zod";
import { readJson, validationError } from "@/lib/api-errors";
import { BillingError, billingErrorResponse } from "@/lib/billing/errors";
import { authorize } from "@/lib/permissions/authorize";
import { listVouchers, voucherDetail } from "@/lib/vouchers/find";
import { MAX_MESSAGE, MAX_NAME, mayBuy } from "@/lib/vouchers/rules";
import { sellOverTheCounter } from "@/lib/vouchers/sell";
import { loadVoucherSettings } from "@/lib/vouchers/settings";
import { refuseVisitors } from "@/lib/vouchers/visitors";

/** GET /api/admin/vouchers?q=&offset=: what this restaurant sold, or what a code, an address or a name finds. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("vouchers.read");
  if (ctx instanceof Response) return ctx;
  const { searchParams } = request.nextUrl;
  const offset = Math.min(Math.max(Number.parseInt(searchParams.get("offset") ?? "0", 10) || 0, 0), 100_000);
  return Response.json(await listVouchers(ctx, (searchParams.get("q") ?? "").slice(0, 255), offset), { headers: { "Cache-Control": "no-store" } });
}

const schema = z.object({
  value: z.number().int(),
  /** How it was paid in the restaurant. */
  paidWith: z.enum(["cash", "card"]),
  recipientName: z.string().trim().max(MAX_NAME).default(""),
  message: z.string().trim().max(MAX_MESSAGE, `Höchstens ${MAX_MESSAGE} Zeichen`).default(""),
  buyerEmail: z.string().trim().toLowerCase().max(254).email("Diese E-Mail-Adresse ist ungültig").or(z.literal("")).default(""),
  lang: z.enum(["de", "en"]).default("de"),
  /** One per press of the button: repeated, it answers with the same voucher. */
  actionId: z.string().uuid(),
});

/** POST /api/admin/vouchers: sold and paid over the counter. Answers with the voucher. */
export async function POST(request: Request) {
  const ctx = await authorize("vouchers.sell");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { value, buyerEmail, ...data } = parsed.data;
  try {
    refuseVisitors(ctx);
    const settings = await loadVoucherSettings(ctx.restaurantId);
    if (!settings.enabled) throw new BillingError("VOUCHERS_OFF", "Der Verkauf von Gutscheinen ist ausgeschaltet.", 409);
    if (!mayBuy(settings, value)) return validationError({ value: "Für diesen Betrag werden keine Gutscheine verkauft." });
    const voucher = await sellOverTheCounter({
      ...data,
      cents: value,
      buyerEmail: buyerEmail || null,
      restaurantId: ctx.restaurantId,
      orgId: ctx.organisationId,
      by: ctx,
      userId: ctx.user.id,
    });
    return Response.json(await voucherDetail(voucher, true), { status: 201 });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
