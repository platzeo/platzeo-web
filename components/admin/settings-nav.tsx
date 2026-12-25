"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { useAccess } from "@/components/access-provider";
import { ADMIN_SETTINGS_TABS } from "@/lib/permissions/navigation";
import { cn } from "@/lib/utils";

/**
 * The sections of /admin/settings. Entries without `href` are tabs of the
 * settings page itself; the others are pages of their own below it. What
 * each needs is in ADMIN_SETTINGS_TABS (lib/permissions/navigation.ts).
 */
export const SETTINGS_SECTIONS = [
  { id: "profile", label: "Profil" },
  { id: "hours", label: "Öffnungszeiten" },
  { id: "booking", label: "Buchungseinstellungen" },
  { id: "notifications", label: "Benachrichtigungen" },
  { id: "messages", label: "Nachrichten an Gäste" },
  { id: "tables", label: "Tische & Raumplan", href: "/admin/settings/tables", leaves: true },
  { id: "team", label: "Team", href: "/admin/settings/team" },
  { id: "roles", label: "Rollen", href: "/admin/settings/roles" },
  // API keys, connected applications and webhooks are opened from there.
  { id: "connections", label: "Verbindungen", href: "/admin/settings/connections" },
  { id: "import", label: "Datenimport" },
  { id: "export", label: "Datenexport" },
  { id: "account", label: "Mein Konto" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** Ids of the sections that are tabs of the settings page itself. */
export type SettingsTabId = Exclude<SettingsSectionId, "tables" | "team" | "roles" | "connections">;

export function isSettingsTab(value: unknown): value is SettingsTabId {
  return SETTINGS_SECTIONS.some((s) => s.id === value && !("href" in s));
}

/**
 * The section list of the settings area: a column on desktop, a row that
 * scrolls sideways on a phone. On the settings page `onSelect` switches the
 * tab in place; on the pages below it every entry is a link.
 */
export function SettingsNav({
  active,
  onSelect,
}: {
  active: SettingsSectionId;
  onSelect?: (id: SettingsTabId) => void;
}) {
  const { canAny } = useAccess();
  const visible = SETTINGS_SECTIONS.filter(({ id }) => {
    const needed = ADMIN_SETTINGS_TABS[id] ?? [];
    return needed.length === 0 || canAny(needed);
  });

  // On a phone the list scrolls sideways: bring the current section into view.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = nav.current;
    const current = list?.querySelector<HTMLElement>("[aria-current='page']");
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    const left = current.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
    list.scrollLeft = left - (list.clientWidth - current.offsetWidth) / 2;
  }, [active]);

  const base = "flex items-center whitespace-nowrap text-left px-3 py-2 pointer-coarse:min-h-11 rounded-md text-sm transition-colors";
  const on = "bg-[var(--color-surface-container-lowest)] font-medium text-[var(--color-primary)]";
  const off = "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]";

  return (
    <aside className="md:w-52 bg-[var(--color-surface-container-low)] md:py-6 px-3 flex-shrink-0 border-b md:border-b-0 md:border-r border-[var(--color-surface-container)]">
      <nav
        ref={nav}
        aria-label="Bereiche der Einstellungen"
        // On a phone the row scrolls sideways.
        className="flex md:flex-col gap-0.5 overflow-x-auto p-1 md:py-0"
      >
        {visible.map((section) => {
          const current = section.id === active;
          if ("href" in section) {
            return (
              <Link
                key={section.id}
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

/** Frame of a page below /admin/settings: header, section list, content. */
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
