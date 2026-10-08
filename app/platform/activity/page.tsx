import type { Metadata } from "next";
import { AuditLog } from "@/components/audit/audit-log";

export const metadata: Metadata = { title: "Aktivität" };

// Who may open this page is decided by lib/permissions/navigation.ts
// (platform.audit.read) and, for the data, by GET /api/platform/audit.
export default function PlatformActivityPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Aktivität</h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          Wer hat was wann geändert, in allen Restaurants und Organisationen
        </p>
      </header>
      <AuditLog scope="platform" />
    </div>
  );
}
