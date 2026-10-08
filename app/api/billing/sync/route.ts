import { refreshSubscription } from "@/lib/billing/checkout";
import { billingOverview } from "@/lib/billing/overview";
import {
  billingErrorResponse,
  requireBillingAuth,
} from "@/lib/billing/route-auth";
import { getStripe, stripeConfigured } from "@/lib/stripe";

/**
 * POST /api/billing/sync
 *
 * For the return from Stripe Checkout: reads the subscription from Stripe and
 * applies it, so the billing page shows the new state even when the webhook
 * has not arrived yet. Answers the billing overview. Without a Stripe key it
 * only answers the stored state.
 */
export async function POST() {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  try {
    if (stripeConfigured()) await refreshSubscription(getStripe(), auth.orgId);
    return Response.json(await billingOverview(auth.orgId));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
