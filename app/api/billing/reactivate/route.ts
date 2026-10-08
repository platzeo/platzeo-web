import { reactivateSubscription } from "@/lib/billing/checkout";
import { loadBillingStateForOrg } from "@/lib/billing/state";
import {
  billingErrorResponse,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { change } from "@/lib/events";
import { recordBillingAction } from "@/lib/events/billing";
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
    const result = await reactivateSubscription(getStripe(), { orgId: auth.orgId });
    if (result.reactivated) {
      await recordBillingAction(auth.ctx, auth.orgId, {
        action: "billing.reactivated",
        summary: "Abo fortgesetzt: Kündigung zurückgenommen",
        // Nothing to take back when the subscription was not cancelled.
        changes: change("cancelAtPeriodEnd", state.cancelAtPeriodEnd, false),
      });
    }
    return Response.json(result);
  } catch (err) {
    return billingErrorResponse(err);
  }
}
