import { Suspense } from "react";
import { BillingPage } from "@/components/admin/billing/billing-page";

/**
 * /admin/billing: plan, state, usage of the month, packs, add-on, invoices
 * and every change to the subscription. Billing mails and the return from
 * Stripe Checkout point here (lib/billing/urls.ts). Who may open it is
 * decided by the nav entry (`billing.read`) and by the routes it calls.
 */
export default function AdminBillingPage() {
  return (
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
