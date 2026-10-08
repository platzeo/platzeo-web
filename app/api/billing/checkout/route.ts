import { precheckSubscriptionCheckout, startSubscriptionCheckout } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { PLANS } from "@/lib/billing/plans";
import { change } from "@/lib/events";
import { recordBillingAction } from "@/lib/events/billing";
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
    const { plan } = await precheckSubscriptionCheckout(args);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    const session = await startSubscriptionCheckout(getStripe(), args);
    await recordBillingAction(auth.ctx, auth.orgId, {
      action: "billing.checkout.started",
      summary: `Abo-Abschluss begonnen: Tarif ${PLANS[plan].name}${
        args.loyalty ? " mit Treueprogramm-Zusatz" : ""
      }`,
      changes: [...change("plan", null, PLANS[plan].name), ...change("addonLoyalty", null, args.loyalty)],
    });
    return Response.json(session);
  } catch (err) {
    return billingErrorResponse(err);
  }
}
