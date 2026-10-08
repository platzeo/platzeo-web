import { BillingError, createPortalSession } from "@/lib/billing/checkout";
import { loadBillingStateForOrg } from "@/lib/billing/state";
import {
  billingErrorResponse,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/portal
 *
 * Opens the Stripe customer portal (payment method, invoices, billing
 * address, cancelling) and answers `{ url }`. Owners only, reachable in every
 * billing state so an open invoice can always be paid.
 */
export async function POST() {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  try {
    const state = await loadBillingStateForOrg(auth.orgId);
    if (!state?.stripeCustomerId) {
      throw new BillingError(
        "no_customer",
        "Es gibt noch kein Zahlungskonto. Bitte wählen Sie zuerst einen Tarif.",
        409,
      );
    }
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await createPortalSession(getStripe(), { orgId: auth.orgId }));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
