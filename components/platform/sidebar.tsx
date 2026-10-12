"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  Store,
  Building2,
  Users,
  CreditCard,
  Settings,
  ChevronRight,
  LayoutGrid,
  ExternalLink,
  LogOut,
  X,
  BookOpen,
  History,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/access-provider";
import { PLATFORM_NAV, mayOpen } from "@/lib/permissions/navigation";
import { NAVIGATION_HELD_EVENT } from "@/lib/use-unsaved-changes";
import { OPEN_PLATFORM_MENU_EVENT } from "@/components/platform/mobile-bar";

// Entries, labels and the permission each needs come from
// lib/permissions/navigation.ts; this file only adds the icons.
const NAV_ICONS: Record<string, LucideIcon> = {
  "/platform/overview": LayoutGrid,
  "/platform/restaurants": Store,
  "/platform/organisations": Building2,
  "/platform/users": Users,
  "/platform/billing": CreditCard,
  "/platform/activity": History,
  "/platform/documentation": BookOpen,
  "/platform/settings": Settings,
};

export function PlatformSidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const user = session?.user;
  const { overview, canAccount } = useAccess();
  // Platform-wide reach, as opposed to one organisation.
  const platformWide = canAccount("platform.restaurants.read");
  const navItems = PLATFORM_NAV.filter((entry) => mayOpen(entry, overview.accountPermissions)).map(
    (entry) => ({ ...entry, icon: NAV_ICONS[entry.href] ?? Store }),
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // The menu button lives in the bar at the top of the page on a phone
  // (components/platform/mobile-bar.tsx).
  useEffect(() => {
    const openMenu = () => setSidebarOpen(true);
    window.addEventListener(OPEN_PLATFORM_MENU_EVENT, openMenu);
    return () => window.removeEventListener(OPEN_PLATFORM_MENU_EVENT, openMenu);
  }, []);
  // A form with unsaved changes holds a click on a link back and asks first.
  // The link's own handler never runs then: close the menu here, or it stays
  // open over the question and the form (S2PP-2).
  useEffect(() => {
    if (!sidebarOpen) return;
    const close = () => setSidebarOpen(false);
    window.addEventListener(NAVIGATION_HELD_EVENT, close);
    return () => window.removeEventListener(NAVIGATION_HELD_EVENT, close);
  }, [sidebarOpen]);

  return (
    <>
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={cn(
          "w-60 min-h-screen flex flex-col bg-[var(--color-inverse-surface)] select-none",
          "fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out",
          "md:relative md:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Mobile close button */}
        <button
          onClick={() => setSidebarOpen(false)}
          aria-label="Menü schließen"
          className="absolute top-4 right-3 w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 pointer-coarse:top-2.5 pointer-coarse:right-1.5 rounded-md flex items-center justify-center text-[var(--color-inverse-on-surface-muted)] hover:bg-white/10 md:hidden"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Logo */}
        <div className="px-5 py-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-md gradient-primary flex items-center justify-center flex-shrink-0">
              <LayoutGrid className="w-4 h-4 text-white" />
            </div>
            <div>
              <p className="font-display text-sm font-semibold text-[var(--color-inverse-on-surface)] leading-tight">
                {platformWide ? "Plattform" : "Organisation"}
              </p>
              <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] leading-tight mt-0.5">
                platzeo.de
              </p>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setSidebarOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 pointer-coarse:min-h-11 rounded-md text-sm transition-all duration-150 group",
                  active
                    ? "bg-white/10 text-[var(--color-inverse-on-surface)]"
                    : "text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)]"
                )}
              >
                <Icon className={cn("w-4 h-4 flex-shrink-0 transition-colors", active ? "text-[var(--color-primary-container)]" : "opacity-60 group-hover:opacity-100")} />
                <span className="flex-1">{label}</span>
                {active && <ChevronRight className="w-3 h-3 opacity-40" />}
              </Link>
            );
          })}
        </nav>

        {/* Switch to restaurant admin */}
        <div className="px-3 pb-4 space-y-2">
          {/* Only for accounts that have a restaurant of their own to go to.
              Everybody else opens one from the restaurant list. */}
          {overview.restaurants.length > 0 && (
            <Link
              href="/admin/dashboard"
              onClick={() => setSidebarOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 pointer-coarse:min-h-11 rounded-md text-xs text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 opacity-60" />
              Zum Restaurant-Admin
            </Link>
          )}
          <div className="border-t border-white/5 pt-3">
            <div className="flex items-center gap-3 px-3 py-2 rounded-md">
              <div className="w-7 h-7 rounded-full gradient-primary flex items-center justify-center flex-shrink-0">
                <span className="text-xs font-bold text-white">
                  {user?.firstName?.[0] ?? "?"}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-[var(--color-inverse-on-surface)] truncate">
                  {user ? `${user.firstName} ${user.lastName}` : "..."}
                </p>
                <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] truncate">
                  {overview.user.accountRoleLabel}
                </p>
              </div>
              <button
                onClick={() => signOut({ callbackUrl: "/login" })}
                className="p-1.5 pointer-coarse:w-11 pointer-coarse:h-11 pointer-coarse:-mr-2 flex items-center justify-center rounded-md text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors cursor-pointer"
                title="Abmelden"
                aria-label="Abmelden"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
