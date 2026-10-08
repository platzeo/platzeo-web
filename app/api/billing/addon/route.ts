import { BillingError, precheckSubscriptionChange, setLoyaltyAddon } from "@/lib/billing/checkout";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { formatBerlinDate } from "@/lib/billing/time";
import { change } from "@/lib/events";
import { recordBillingAction } from "@/lib/events/billing";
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
    const before = await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    const result = await setLoyaltyAddon(getStripe(), { orgId: auth.orgId, enabled: body.enabled });
    await recordBillingAction(auth.ctx, auth.orgId, {
      action: "billing.addon.changed",
      summary: result.enabled
        ? "Treueprogramm-Zusatz gebucht"
        : result.endsAt
          ? `Treueprogramm-Zusatz gekündigt, läuft bis ${formatBerlinDate(new Date(result.endsAt))}`
          : "Treueprogramm-Zusatz gekündigt",
      // Booked and not ending, before and after; the same on both sides records nothing.
      changes: change("addonLoyalty", before.addonLoyalty && !before.addonLoyaltyEndsAt, result.enabled),
    });
    return Response.json(result);
  } catch (err) {
    return billingErrorResponse(err);
  }
}
