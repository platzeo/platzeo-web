import { billingOverview, billingSummary } from "@/lib/billing/overview";
import { requireBillingAuth } from "@/lib/billing/route-auth";
import { notFound } from "@/lib/permissions/authorize";

/**
 * GET /api/billing/status
 *
 * Owners (and platform admins looking at a tenant) get the full overview for
 * the billing page: plan, usage of the month, pack credits with their
 * ledger, restaurants, add-on, subscription dates. Every other member of the
 * restaurant gets the short summary the admin banner needs (paused or not,
 * may staff still enter reservations, quota phase) without amounts.
 */
export async function GET() {
  const [auth, denied] = await requireBillingAuth("summary");
  if (!auth) return denied;
  if (auth.canRead) {
    const overview = await billingOverview(auth.orgId);
    if (!overview) return notFound("Organisation nicht gefunden");
    return Response.json({ ...overview, canManage: auth.canManage });
  }
  const base = await billingSummary(auth.orgId);
  if (!base) return notFound("Organisation nicht gefunden");
  return Response.json({ ...base.summary, canManage: false });
}
