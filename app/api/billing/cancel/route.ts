import { cancelSubscription, precheckSubscriptionChange } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { formatBerlinDate } from "@/lib/billing/time";
import { change } from "@/lib/events";
import { recordBillingAction } from "@/lib/events/billing";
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
    const before = await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    const result = await cancelSubscription(getStripe(), { orgId: auth.orgId });
    await recordBillingAction(auth.ctx, auth.orgId, {
      action: "billing.cancelled",
      summary: result.endsAt
        ? `Abo gekündigt zum ${formatBerlinDate(new Date(result.endsAt))}`
        : "Abo gekündigt",
      // Cancelling a subscription that is already cancelled changes nothing.
      changes: change("cancelAtPeriodEnd", before.cancelAtPeriodEnd, true),
    });
    return Response.json(result);
  } catch (err) {
    return billingErrorResponse(err);
  }
}
