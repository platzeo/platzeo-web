import type { Metadata } from "next";
import { AdminHeader } from "@/components/admin/header";
import { PaymentLedger } from "@/components/admin/payment-ledger";

export const metadata: Metadata = { title: "Zahlungen" };

// Who may open this page is decided by lib/permissions/navigation.ts
// (payments.read) and, for the data, by GET /api/admin/payments.
export default function PaymentsPage() {
  return (
    <>
      <AdminHeader title="Zahlungen" />
      <PaymentLedger />
    </>
  );
}
