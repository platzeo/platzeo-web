import {
  BillingError,
  changePlan,
  precheckSubscriptionChange,
  setDowngradeKeepChoice,
} from "@/lib/billing/checkout";
import { isPlanId } from "@/lib/billing/plans";
import {
  billingErrorResponse,
  readJsonObject,
  requireBillingAuth,
  stripeUnavailableResponse,
} from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

/**
 * POST /api/billing/plan  { plan, keepRestaurantIds?: string[] }
 *
 * Changes the plan of the existing subscription. An upgrade applies at once
 * and the prorated difference is charged immediately (see
 * /api/billing/plan/preview for the amount). A downgrade applies at the end
 * of the paid period; `keepRestaurantIds` says which restaurants stay online
 * then. Sending the current plan takes a scheduled downgrade back.
 */
export async function POST(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    if (!isPlanId(body.plan)) throw new BillingError("invalid_plan", "Unbekannter Tarif.");
    await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    return Response.json(
      await changePlan(getStripe(), {
        orgId: auth.orgId,
        plan: body.plan,
        keepRestaurantIds: body.keepRestaurantIds,
      }),
    );
  } catch (err) {
    return billingErrorResponse(err);
  }
}

/**
 * PUT /api/billing/plan  { keepRestaurantIds: string[] }
 *
 * While a downgrade is pending: which restaurants stay online when it takes
 * effect. Without a choice the oldest stay. No Stripe call.
 */
export async function PUT(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    if (!Array.isArray(body.keepRestaurantIds)) {
      throw new BillingError("invalid_input", "keepRestaurantIds muss eine Liste sein.");
    }
    const keep = await setDowngradeKeepChoice(auth.orgId, body.keepRestaurantIds);
    return Response.json({ keepRestaurantIds: keep });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
