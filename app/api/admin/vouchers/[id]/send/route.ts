import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { showCode } from "@/lib/vouchers/code";
import { ownVoucher } from "@/lib/vouchers/find";
import { resendVoucher } from "@/lib/vouchers/resend";
import { refuseVisitors } from "@/lib/vouchers/visitors";

const schema = z.object({
  /** Where it goes; the buyer's address from then on. Empty: only a new code, nothing is sent. */
  email: z.string().trim().toLowerCase().max(254).email("Diese E-Mail-Adresse ist ungültig").or(z.literal("")),
  /** It was lost: a new code, and the old one ends. */
  newCode: z.boolean().default(false),
});

/** POST /api/admin/vouchers/[id]/send { email, newCode? } → { code }. A new code or another address also needs vouchers.manage. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.sell");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id) || !(await ownVoucher(ctx, id))) return notFound("Gutschein nicht gefunden");
  try {
    refuseVisitors(ctx);
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const parsed = schema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);
    const { email, newCode } = parsed.data;
    if (!email && !newCode) return validationError({ email: "Bitte geben Sie eine E-Mail-Adresse ein" });
    const code = await resendVoucher({ reach: ctx, by: ctx, voucherId: id, email, newCode, mayManage: ctx.can("vouchers.manage") });
    return Response.json({ code: showCode(code) });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
