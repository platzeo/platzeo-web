import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { paymentsUnavailable } from "@/lib/payments/config";
import { refundPayment } from "@/lib/payments/staff";
import { authorize, notFound } from "@/lib/permissions/authorize";

const schema = z.object({
  /** In cents, at most what was paid and not given back yet. */
  amount: z.number().int().min(1),
  /** What was given back already when the person looked. */
  refunded: z.number().int().min(0),
  reason: z.string().trim().max(500, "Der Grund darf höchstens 500 Zeichen lang sein").optional(),
});

/** POST /api/admin/payments/[id]/refund { amount, refunded, reason? }: answers { paid, refunded }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("payments.manage");
  if (ctx instanceof Response) return ctx;
  const unavailable = paymentsUnavailable();
  if (unavailable) return unavailable;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Zahlung nicht gefunden");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const payment = await refundPayment({
      restaurantId: ctx.restaurantId,
      paymentId: id,
      by: ctx,
      userId: ctx.user.id,
      amount: parsed.data.amount,
      seen: parsed.data.refunded,
      note: parsed.data.reason || null,
    });
    return Response.json({ paid: payment.paid, refunded: payment.refunded });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
