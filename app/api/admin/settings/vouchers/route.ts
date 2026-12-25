import { z } from "zod";
import { readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { diff, recordEvent } from "@/lib/events";
import { formatCents } from "@/lib/payments/guarantee";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { authorize } from "@/lib/permissions/authorize";
import { ARCHIVED_READ_ONLY_MESSAGE } from "@/lib/permissions/tenant";
import { MAX_AMOUNTS, VOUCHER_BOUNDS, type VoucherSettings } from "@/lib/vouchers/rules";
import { loadVoucherSettings, saveVoucherSettings } from "@/lib/vouchers/settings";

const LIMITS = `Zwischen ${formatCents(VOUCHER_BOUNDS.min, "de")} und ${formatCents(VOUCHER_BOUNDS.max, "de")}`;
const cents = z.number(LIMITS).int(LIMITS).min(VOUCHER_BOUNDS.min, LIMITS).max(VOUCHER_BOUNDS.max, LIMITS);

const schema = z
  .object({
    enabled: z.boolean(),
    amounts: z.array(cents).min(1, "Bitte mindestens einen Betrag angeben").max(MAX_AMOUNTS, `Höchstens ${MAX_AMOUNTS} Beträge`),
    minCents: cents,
    maxCents: cents,
  })
  .refine((s) => s.minCents <= s.maxCents, { path: ["maxCents"], message: "Der größte Betrag liegt unter dem kleinsten" });

/** GET /api/admin/settings/vouchers → { enabled, amounts, minCents, maxCents } */
export async function GET() {
  const ctx = await authorize("vouchers.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await loadVoucherSettings(ctx.restaurantId));
}

/** PUT, the same shape. */
export async function PUT(request: Request) {
  const ctx = await authorize("vouchers.manage");
  if (ctx instanceof Response) return ctx;
  // The permission works in an archived restaurant for paying out.
  if (ctx.restaurant.status === ARCHIVED_STATUS) return Response.json({ error: ARCHIVED_READ_ONLY_MESSAGE, code: "RESTAURANT_ARCHIVED", readOnly: true }, { status: 403 });
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const next: VoucherSettings = { ...parsed.data, amounts: [...new Set(parsed.data.amounts)].sort((a, b) => a - b) };
  await db.transaction(async (tx) => {
    const euro = (n: number) => formatCents(n, "de");
    const named = (s: VoucherSettings) => ({ vouchersEnabled: s.enabled, voucherAmounts: s.amounts.map(euro).join(", "), voucherMin: euro(s.minCents), voucherMax: euro(s.maxCents) });
    const changes = diff(named(await loadVoucherSettings(ctx.restaurantId, tx)), named(next), ["vouchersEnabled", "voucherAmounts", "voucherMin", "voucherMax"]);
    if (changes.length === 0) return;
    await saveVoucherSettings(tx, ctx.restaurantId, next);
    await recordEvent(ctx, { action: "settings.vouchers.updated", changes }, tx);
  });
  return Response.json(next);
}
