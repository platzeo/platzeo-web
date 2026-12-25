import { apiError } from "@/lib/api-errors";
import { precheckSmsPackCheckout, startSmsPackCheckout } from "@/lib/billing/checkout";
import { SMS_PACK } from "@/lib/billing/plans";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { change } from "@/lib/events";
import { recordBillingAction } from "@/lib/events/billing";
import { smsConfigured } from "@/lib/sms/seven";
import { getStripe } from "@/lib/stripe";

/** POST /api/billing/sms-pack { quantity: 1..10 }: one-time payment for packs of text messages; answers `{ url }`. */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  if (!smsConfigured()) return apiError("NOT_FOUND");
  const body = await readJsonObject(request);
  try {
    const args = { orgId: auth.orgId, quantity: body.quantity ?? 1 };
    const { quantity } = await precheckSmsPackCheckout(args);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    const session = await startSmsPackCheckout(getStripe(), args);
    await recordBillingAction(auth.ctx, auth.orgId, {
      action: "billing.pack.started",
      summary: `Kauf eines SMS-Pakets begonnen: ${quantity} × ${SMS_PACK.size} SMS`,
      changes: change("quantity", null, quantity),
    });
    return Response.json(session);
  } catch (err) {
    return billingErrorResponse(err);
  }
}
