import type { Metadata } from "next";
import { AuditLog } from "@/components/audit/audit-log";

export const metadata: Metadata = { title: "Protokoll" };

// Who may open this page is decided by lib/permissions/navigation.ts
// (platform.audit.read) and, for the data, by GET /api/platform/audit.
export default function PlatformActivityPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Protokoll</h1>
      </header>
      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
        <AuditLog scope="platform" />
      </main>
    </div>
  );
}
