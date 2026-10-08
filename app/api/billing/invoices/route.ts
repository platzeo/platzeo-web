import { listInvoices } from "@/lib/billing/invoices";
import { billingErrorResponse, requireBillingAuth } from "@/lib/billing/route-auth";
import { getStripe, stripeConfigured } from "@/lib/stripe";

/**
 * GET /api/billing/invoices
 *
 * The organisation's newest invoices, read from Stripe, for the billing
 * page. Needs `billing.read` (owners, organisation owners, accounting).
 * Without a Stripe key it answers 200 with `available: false` and an empty
 * list, so the page can say so instead of showing a failed request.
 */
export async function GET() {
  const [auth, denied] = await requireBillingAuth("read");
  if (!auth) return denied;
  if (!stripeConfigured()) {
    return Response.json({ available: false, hasCustomer: false, invoices: [], hasMore: false });
  }
  try {
    const list = await listInvoices(getStripe(), { orgId: auth.orgId });
    return Response.json({ available: true, ...list });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
