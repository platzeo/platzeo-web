import type { Metadata } from "next";
import { SectionTitle } from "@/components/admin/access/ui";
import { SettingsShell } from "@/components/admin/settings-nav";
import { AuditLog } from "@/components/audit/audit-log";

export const metadata: Metadata = { title: "Protokoll" };

// Who may open this page is decided by lib/permissions/navigation.ts
// (audit.read) and, for the data, by GET /api/admin/audit.
export default function ActivityPage() {
  return (
    <SettingsShell active="activity">
      <SectionTitle className="mb-6 max-md:sr-only">Protokoll</SectionTitle>
      <AuditLog scope="restaurant" />
    </SettingsShell>
  );
}
