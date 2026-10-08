import type { Metadata } from "next";
import { AdminHeader } from "@/components/admin/header";
import { AuditLog } from "@/components/audit/audit-log";

export const metadata: Metadata = { title: "Aktivität" };

// Who may open this page is decided by lib/permissions/navigation.ts
// (audit.read) and, for the data, by GET /api/admin/audit.
export default function ActivityPage() {
  return (
    <>
      <AdminHeader title="Aktivität" subtitle="Wer hat was wann geändert" />
      <AuditLog scope="restaurant" />
    </>
  );
}
