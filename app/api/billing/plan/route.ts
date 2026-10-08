import {
  BillingError,
  changePlan,
  precheckSubscriptionChange,
  setDowngradeKeepChoice,
} from "@/lib/billing/checkout";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { formatBerlinDate } from "@/lib/billing/time";
import { change, type Change } from "@/lib/events";
import { keepChoiceOf, recordBillingAction, recordKeepChoice } from "@/lib/events/billing";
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
    const before = await precheckSubscriptionChange(auth.orgId);
    const unavailable = stripeUnavailableResponse();
    if (unavailable) return unavailable;
    const result = await changePlan(getStripe(), {
      orgId: auth.orgId,
      plan: body.plan,
      keepRestaurantIds: body.keepRestaurantIds,
    });

    const from = before.plan.name;
    const to = PLANS[body.plan].name;
    let summary: string;
    let changes: Change[];
    if (result.kind === "upgrade") {
      summary = `Tarif geändert: ${from} → ${to}, gilt ab sofort`;
      changes = change("plan", from, to);
    } else if (result.kind === "downgrade") {
      const date = result.effectiveAt ? formatBerlinDate(new Date(result.effectiveAt)) : null;
      summary = `Tarifwechsel beauftragt: ${from} → ${to}, gilt ${
        date ? `ab ${date}` : "ab der nächsten Abrechnungsperiode"
      }`;
      changes = [...change("plan", from, to), ...change("effectiveAt", null, date)];
    } else {
      // The current plan again: takes a scheduled downgrade back, or changes nothing.
      summary = "Vorgemerkter Tarifwechsel zurückgenommen";
      changes = change("pendingPlan", before.pendingPlan ? PLANS[before.pendingPlan].name : null, null);
    }
    await recordBillingAction(auth.ctx, auth.orgId, {
      action: "billing.plan.changed",
      summary,
      changes,
      meta: { applies: result.kind === "downgrade" ? "period_end" : "now" },
    });
    return Response.json(result);
  } catch (err) {
    return billingErrorResponse(err);
  }
}

/**
 * PUT /api/billing/plan  { keepRestaurantIds: string[] }
 *
 * While a downgrade is pending: which restaurants stay online when it takes
 * effect. Without a choice the oldest stay. No Stripe call. Refused with 409
 * `no_pending_downgrade` when no downgrade is pending.
 */
export async function PUT(request: Request) {
  const [auth, denied] = await requireBillingAuth("manage");
  if (!auth) return denied;
  const body = await readJsonObject(request);
  try {
    if (!Array.isArray(body.keepRestaurantIds)) {
      throw new BillingError("invalid_input", "keepRestaurantIds muss eine Liste sein.");
    }
    const before = await keepChoiceOf(auth.orgId);
    const keep = await setDowngradeKeepChoice(auth.orgId, body.keepRestaurantIds, { requirePending: true });
    await recordKeepChoice(auth.ctx, auth.orgId, before, keep);
    return Response.json({ keepRestaurantIds: keep });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
