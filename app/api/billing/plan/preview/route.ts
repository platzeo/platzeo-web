import { BillingError, precheckSubscriptionChange, previewPlanChange } from "@/lib/billing/checkout";
import { isPlanId } from "@/lib/billing/plans";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/plan/preview  { plan }
 *
 * What the change would cost: for an upgrade the amount Stripe charges today
 * (from its invoice preview) and the next regular amount and date; for a
 * downgrade the date it applies and the restaurant limit. Changes nothing.
 */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    if (!isPlanId(body.plan)) throw new BillingError("invalid_plan", "Unbekannter Tarif.");
    await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await previewPlanChange(getStripe(), { orgId: auth.orgId, plan: body.plan }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
