import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { paymentsUnavailable } from "@/lib/payments/config";
import { collectFee } from "@/lib/payments/staff";
import { authorize, notFound } from "@/lib/permissions/authorize";

const schema = z.object({
  /** In cents, at most what the guest agreed to. */
  amount: z.number().int().min(1),
  /** What was collected already when the person looked: 0 for the first fee. */
  collected: z.number().int().min(0),
});

/**
 * POST /api/admin/payments/[id]/collect { amount, collected }
 *
 * Collects a fee from the card on file after a no-show or a late
 * cancellation, from the start of the visit until a day after it. Answers
 * { paid, waitsForGuestUntil }: when the bank declines or wants to hear from
 * the guest, the guest gets a mail with a link and has until then.
 */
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
    const { payment, waitsForGuestUntil } = await collectFee({
      restaurantId: ctx.restaurantId,
      paymentId: id,
      by: ctx,
      userId: ctx.user.id,
      amount: parsed.data.amount,
      seen: parsed.data.collected,
    });
    return Response.json({ paid: payment.paid, waitsForGuestUntil });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
