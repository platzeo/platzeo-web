import { authorize } from "@/lib/permissions/authorize";
import { loadPlatformOverview } from "@/lib/platform/overview";

/**
 * GET /api/platform/overview
 * The numbers of the whole platform: revenue, trials, failed payments,
 * signups, churn, usage and the health of every restaurant. Read from local
 * billing state; no Stripe call.
 */
export async function GET() {
  const ctx = await authorize("platform.billing.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await loadPlatformOverview());
}
