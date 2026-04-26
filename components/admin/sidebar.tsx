"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  LayoutDashboard,
  Calendar,
  CalendarDays,
  Armchair,
  Users,
  Palette,
  Gift,
  BarChart3,
  Settings,
  ChevronRight,
  UtensilsCrossed,
  LogOut,
  X,
  Webhook,
  Smartphone,
  PartyPopper,
  Gamepad2,
} from "lucide-react";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/admin/dashboard",     label: "Dashboard",      icon: LayoutDashboard },
  { href: "/admin/calendar",      label: "Kalender",       icon: Calendar },
  { href: "/admin/reservations",  label: "Reservierungen", icon: CalendarDays },
  { href: "/admin/events",        label: "Veranstaltungen", icon: PartyPopper },
  { href: "/admin/resources",     label: "Aktivitäten",    icon: Gamepad2 },
  { href: "/admin/tables",        label: "Tische",         icon: Armchair },
  { href: "/admin/guests",        label: "Gäste",          icon: Users },
  { href: "/admin/analytics",     label: "Analytics",      icon: BarChart3 },
  { href: "/admin/booking-page", label: "Buchungsseite",  icon: Palette },
  { href: "/admin/loyalty",       label: "Treueprogramm",  icon: Gift },
  { href: "/admin/webhooks",      label: "Webhooks",       icon: Webhook },
  { href: "/admin/staff-app",    label: "Staff App",      icon: Smartphone },
  { href: "/admin/settings",      label: "Einstellungen",  icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const user = session?.user;
  const { restaurant, sidebarOpen, setSidebarOpen } = useAdminStore();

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
          "w-60 flex flex-col bg-[var(--color-inverse-surface)] select-none",
          // Mobile: fixed overlay (full viewport height)
          "fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out",
          // Desktop: fill parent flex container (respects impersonation bar)
          "md:relative md:translate-x-0 md:inset-auto md:h-auto md:self-stretch",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Mobile close button */}
        <button
          onClick={() => setSidebarOpen(false)}
          className="absolute top-4 right-3 w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-inverse-on-surface-muted)] hover:bg-white/10 md:hidden"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Logo / Restaurant name */}
        <div className="px-5 py-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-md gradient-primary flex items-center justify-center flex-shrink-0 overflow-hidden">
              {restaurant?.logoUrl ? (
                <img src={restaurant.logoUrl} alt={restaurant.name} className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-4 h-4 text-white" />
              )}
            </div>
            <div>
              <p className="font-display text-sm font-semibold text-[var(--color-inverse-on-surface)] leading-tight">
                {restaurant?.name || "Restaurant"}
              </p>
              <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] leading-tight mt-0.5">
                {restaurant?.city || ""}
              </p>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setSidebarOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm transition-all duration-150 group",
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

        {/* User profile */}
        <div className="px-3 py-4 border-t border-white/5">
          <div className="flex items-center gap-3 px-3 py-2 rounded-md">
            <div className="w-7 h-7 rounded-full bg-[var(--color-primary-container)] flex items-center justify-center flex-shrink-0">
              <span className="text-xs font-bold text-white">
                {user?.firstName?.[0] ?? "?"}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[var(--color-inverse-on-surface)] truncate">
                {user ? `${user.firstName} ${user.lastName}` : "..."}
              </p>
              <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] truncate">
                {user?.role?.replace("_", " ") ?? ""}
              </p>
            </div>
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="p-1.5 rounded-md text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors cursor-pointer"
              title="Abmelden"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
