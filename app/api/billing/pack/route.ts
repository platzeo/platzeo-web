import { precheckPackCheckout, startPackCheckout } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/pack  { quantity: 1..10 }
 *
 * One-time payment for packs of 50 extra reservations; answers `{ url }`.
 * Needs an active subscription on a plan with a quota.
 */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    const args = { orgId: auth.orgId, quantity: body.quantity ?? 1 };
    await precheckPackCheckout(args);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(await startPackCheckout(getStripe(), args));
  } catch (err) {
    return billingErrorResponse(err);
  }
}
