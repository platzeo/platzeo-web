"use client";

import { useState } from "react";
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
  Menu,
  BookOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";

// `adminOnly` items are hidden for org owners, whose /platform access is
// limited to their own restaurants and users.
const navItems = [
  { href: "/platform/restaurants",   label: "Restaurants",    icon: Store },
  { href: "/platform/organisations", label: "Organisationen", icon: Building2,  adminOnly: true },
  { href: "/platform/users",         label: "Nutzer",         icon: Users },
  { href: "/platform/billing",       label: "Billing",        icon: CreditCard, adminOnly: true },
  { href: "/platform/documentation", label: "Dokumentation",  icon: BookOpen,   adminOnly: true },
  { href: "/platform/settings",      label: "Einstellungen",  icon: Settings },
];

export function PlatformSidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const user = session?.user;
  const isPlatformAdmin = user?.role === "platform_admin";
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <>
      {/* Mobile hamburger - rendered as part of the page flow */}
      <button
        onClick={() => setSidebarOpen(true)}
        className="fixed top-4 left-4 z-30 w-10 h-10 rounded-md flex items-center justify-center bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] shadow-lg md:hidden"
      >
        <Menu className="w-5 h-5" />
      </button>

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
          className="absolute top-4 right-3 w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-inverse-on-surface-muted)] hover:bg-white/10 md:hidden"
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
                {isPlatformAdmin ? "Platform Admin" : "Organisation"}
              </p>
              <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] leading-tight mt-0.5">
                platzeo.de
              </p>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-0.5">
          {navItems.filter((item) => !item.adminOnly || isPlatformAdmin).map(({ href, label, icon: Icon }) => {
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

        {/* Switch to restaurant admin */}
        <div className="px-3 pb-4 space-y-2">
          <Link
            href="/admin/dashboard"
            onClick={() => setSidebarOpen(false)}
            className="flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 opacity-60" />
            Demo Restaurant öffnen
          </Link>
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
        </div>
      </aside>
    </>
  );
}
