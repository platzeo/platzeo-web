import { reactivateSubscription } from "@/lib/billing/checkout";
import { loadBillingStateForOrg } from "@/lib/billing/state";
import {
  billingErrorResponse,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/reactivate
 *
 * Takes a cancellation back while the subscription still runs. When the
 * subscription has ended (or there never was one) it answers
 * `{ reactivated: false, needsCheckout: true }` and the billing page starts
 * a checkout instead (decision B11).
 */
export async function POST() {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  try {
    const state = await loadBillingStateForOrg(auth.orgId);
    if (!state?.hasLiveSubscription) {
      return Response.json({ reactivated: false, needsCheckout: true });
    }
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await reactivateSubscription(getStripe(), { orgId: auth.orgId }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
