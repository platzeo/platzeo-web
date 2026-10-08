import { authorize } from "@/lib/permissions/authorize";
import { loadPlatformBilling } from "@/lib/platform/overview";

/**
 * GET /api/platform/billing
 * Every organisation with its plan, the billing status that applies now, the
 * next charge or end date, add-on, pack credits and restaurants against the
 * plan limit, plus the monthly recurring revenue they add up to. Read from the
 * organisation columns; no Stripe call.
 */
export async function GET() {
  const ctx = await authorize("platform.billing.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await loadPlatformBilling());
}
