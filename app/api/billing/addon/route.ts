import { BillingError, precheckSubscriptionChange, setLoyaltyAddon } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/addon  { addon: "loyalty", enabled: boolean }
 *
 * Books the loyalty add-on on the existing subscription, or cancels it to
 * the end of the paid period. Answers `{ enabled, endsAt }`.
 */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    if (body.addon !== "loyalty" || typeof body.enabled !== "boolean") {
      throw new BillingError("invalid_input", "Unbekanntes Zusatzmodul.");
    }
    await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(
      await setLoyaltyAddon(getStripe(), { orgId: auth.orgId, enabled: body.enabled }),
    );
  } catch (err) {
    return billingErrorResponse(err);
  }
}
