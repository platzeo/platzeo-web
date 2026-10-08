import { cancelSubscription, precheckSubscriptionChange } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/cancel
 *
 * Cancels the subscription at the end of the paid period (decision B10).
 * Full service until then; answers `{ endsAt }`.
 */
export async function POST() {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  try {
    await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await cancelSubscription(getStripe(), { orgId: auth.orgId }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
