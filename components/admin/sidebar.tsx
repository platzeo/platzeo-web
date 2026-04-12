"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  CalendarDays,
  Armchair,
  Users,
  Settings,
  ChevronRight,
  UtensilsCrossed,
} from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/admin/dashboard",     label: "Dashboard",      icon: LayoutDashboard },
  { href: "/admin/reservations",  label: "Reservierungen", icon: CalendarDays },
  { href: "/admin/tables",        label: "Tische",         icon: Armchair },
  { href: "/admin/guests",        label: "Gäste",          icon: Users },
  { href: "/admin/settings",      label: "Einstellungen",  icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-60 min-h-screen flex flex-col bg-[var(--color-inverse-surface)] select-none">
      {/* Logo / Restaurant name */}
      <div className="px-5 py-6 border-b border-white/5">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md gradient-primary flex items-center justify-center flex-shrink-0">
            <UtensilsCrossed className="w-4 h-4 text-white" />
          </div>
          <div>
            <p className="font-display text-sm font-semibold text-[var(--color-inverse-on-surface)] leading-tight">
              Bella Italia
            </p>
            <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] leading-tight mt-0.5">
              Berlin Mitte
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

      {/* User profile stub */}
      <div className="px-3 py-4 border-t border-white/5">
        <div className="flex items-center gap-3 px-3 py-2 rounded-md hover:bg-white/5 cursor-pointer transition-colors">
          <div className="w-7 h-7 rounded-full bg-[var(--color-primary-container)] flex items-center justify-center flex-shrink-0">
            <span className="text-xs font-bold text-white">A</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-[var(--color-inverse-on-surface)] truncate">Admin</p>
            <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] truncate">Restaurant Manager</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
