import { precheckSubscriptionCheckout, startSubscriptionCheckout } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/checkout  { plan: "starter" | "pro" | "kette", loyalty?: boolean }
 *
 * Starts Stripe Checkout for a new subscription and answers `{ url }`.
 * Owners only. Refused with 409 `subscription_exists` when the organisation
 * already has a subscription: plan changes go through /api/billing/plan.
 */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    const args = {
      orgId: auth.orgId,
      plan: body.plan,
      loyalty: body.loyalty === true,
      userEmail: auth.user.email,
    };
    await precheckSubscriptionCheckout(args);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await startSubscriptionCheckout(getStripe(), args));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
