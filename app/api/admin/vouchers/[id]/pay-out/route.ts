import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { payOut } from "@/lib/vouchers/ledger";
import { refuseVisitors } from "@/lib/vouchers/visitors";

const schema = z.object({
  amount: z.number().int().min(1, "Bitte geben Sie einen Betrag ein"),
  /** What was left when the person looked. */
  balance: z.number().int().min(0),
  reason: z.string().trim().max(300, "Der Grund darf höchstens 300 Zeichen lang sein").optional(),
});

/** POST /api/admin/vouchers/[id]/pay-out: money back for one that was sold over the counter. → { balance } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Gutschein nicht gefunden");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { amount, balance, reason } = parsed.data;
  try {
    refuseVisitors(ctx);
    return Response.json(await payOut({ reach: ctx, by: ctx, userId: ctx.user.id, voucherId: id, amount, seen: balance, note: reason || null }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
