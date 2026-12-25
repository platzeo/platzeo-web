"use client";

import { useRef } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { useAccess } from "@/components/access-provider";
import { ADMIN_SETTINGS_TABS, PAYMENTS_PAGE } from "@/lib/permissions/navigation";
import { SectionSelect } from "@/components/ui/section-select";
import { cn } from "@/lib/utils";

/**
 * The sections of /admin/settings. Entries without `href` are tabs of the
 * settings page itself; the others are pages of their own. What
 * each needs is in ADMIN_SETTINGS_TABS (lib/permissions/navigation.ts).
 */
export const SETTINGS_SECTIONS = [
  { id: "profile", label: "Profil" },
  { id: "hours", label: "Öffnungszeiten" },
  { id: "booking", label: "Buchungseinstellungen" },
  { id: "notifications", label: "Benachrichtigungen" },
  { id: "messages", label: "Nachrichten an Gäste" },
  { id: "vouchers", label: "Gutscheine" },
  { id: "tables", label: "Tische & Raumplan", href: "/admin/settings/tables", leaves: true },
  { id: "team", label: "Team", href: "/admin/settings/team" },
  { id: "roles", label: "Rollen", href: "/admin/settings/roles" },
  // API keys, connected applications and webhooks are opened from there.
  { id: "connections", label: "Verbindungen", href: "/admin/settings/connections" },
  { id: "staff-app", label: "Team-App", href: "/admin/staff-app" },
  { id: "billing", label: "Abrechnung", href: "/admin/billing" },
  { id: "payments", label: "Zahlungen", href: PAYMENTS_PAGE },
  { id: "import", label: "Datenimport" },
  { id: "export", label: "Datenexport" },
  { id: "activity", label: "Protokoll", href: "/admin/activity" },
  { id: "account", label: "Mein Konto" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** Ids of the sections that are tabs of the settings page itself. */
export type SettingsTabId = Exclude<(typeof SETTINGS_SECTIONS)[number], { href: string }>["id"];

export function isSettingsTab(value: unknown): value is SettingsTabId {
  return SETTINGS_SECTIONS.some((s) => s.id === value && !("href" in s));
}

/**
 * The section list of the settings area: a column on desktop, one field on a
 * phone. On the settings page `onSelect` switches the tab in place; on the
 * pages below it every entry is a link.
 */
export function SettingsNav({
  active,
  onSelect,
}: {
  active: SettingsSectionId;
  onSelect?: (id: SettingsTabId) => void;
}) {
  const { canAny, overview } = useAccess();
  const visible = SETTINGS_SECTIONS.filter(({ id }) => {
    if (id === "payments" && overview.guestPayments !== "connected") return false;
    const needed = ADMIN_SETTINGS_TABS[id] ?? [];
    return needed.length === 0 || canAny(needed);
  });

  const nav = useRef<HTMLElement>(null);

  const base = "flex items-center whitespace-nowrap text-left px-3 py-2 pointer-coarse:min-h-11 rounded-md text-sm transition-colors";
  const on = "bg-[var(--color-surface-container)] font-medium text-[var(--color-on-surface)]";
  const off = "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]";

  return (
    <aside className="md:w-60 px-4 pt-4 md:px-5 md:py-6 flex-shrink-0 md:border-r border-[var(--color-surface-container)]">
      <SectionSelect
        label="Bereich der Einstellungen"
        className="md:hidden"
        value={active}
        options={visible}
        // Through the entry itself, which is only hidden here: a form with
        // unsaved changes holds the click on a link and asks first.
        onChange={(id) => nav.current?.querySelector<HTMLElement>(`[data-section="${id}"]`)?.click()}
      />
      <nav
        ref={nav}
        aria-label="Bereiche der Einstellungen"
        className="hidden md:flex flex-col gap-0.5"
      >
        {visible.map((section) => {
          const current = section.id === active;
          if ("href" in section) {
            return (
              <Link
                key={section.id}
                data-section={section.id}
                href={section.href}
                aria-current={current ? "page" : undefined}
                className={cn(base, "flex items-center justify-between gap-2", current ? on : off)}
              >
                <span>{section.label}</span>
                {"leaves" in section && <ChevronRight className="w-3 h-3 opacity-40" aria-hidden />}
              </Link>
            );
          }
          if (onSelect) {
            return (
              <button
                key={section.id}
                data-section={section.id}
                type="button"
                onClick={() => onSelect(section.id)}
                aria-current={current ? "page" : undefined}
                className={cn(base, "cursor-pointer", current ? on : off)}
              >
                {section.label}
              </button>
            );
          }
          return (
            <Link
              key={section.id}
              data-section={section.id}
              href={`/admin/settings?tab=${section.id}`}
              className={cn(base, off)}
            >
              {section.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

/** Frame of a page of the settings: header, section list, content. */
export function SettingsShell({
  active,
  children,
}: {
  active: SettingsSectionId;
  children: React.ReactNode;
}) {
  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Einstellungen" />
      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        <SettingsNav active={active} />
        {/* No scroll box of its own: the page column scrolls, so a save bar
            can stick to the bottom of the window. */}
        <main className="flex-1 min-w-0 px-4 sm:px-8 py-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
