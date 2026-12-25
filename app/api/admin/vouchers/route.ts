import { z } from "zod";
import { readJson, validationError } from "@/lib/api-errors";
import { BillingError, billingErrorResponse } from "@/lib/billing/errors";
import { authorize } from "@/lib/permissions/authorize";
import { voucherDetail } from "@/lib/vouchers/find";
import { MAX_MESSAGE, MAX_NAME, mayBuy } from "@/lib/vouchers/rules";
import { sellOverTheCounter } from "@/lib/vouchers/sell";
import { loadVoucherSettings } from "@/lib/vouchers/settings";
import { refuseVisitors } from "@/lib/vouchers/visitors";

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
    const { sheetProblem } = await import("@/lib/vouchers/pdf");
    const problem = sheetProblem(data);
    if (problem) return validationError({ message: "letters" in problem ? `Diese Zeichen können wir nicht drucken: ${problem.letters}` : "Die Widmung hat zu viele Zeilen für den Gutschein." });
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
