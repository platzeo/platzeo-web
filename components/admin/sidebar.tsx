"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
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
  Building2,
  UtensilsCrossed,
  LogOut,
  X,
  Smartphone,
  PartyPopper,
  Gamepad2,
  CreditCard,
  History,
  LifeBuoy,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { NAVIGATION_HELD_EVENT } from "@/lib/use-unsaved-changes";
import { useAccess } from "@/components/access-provider";
import { RestaurantSwitcher } from "@/components/admin/restaurant-switcher";
import { useRoleContext } from "@/components/admin/access/role-context";
import { ADMIN_NAV, PAYMENTS_PAGE, mayOpen } from "@/lib/permissions/navigation";
import { useSoleOwner } from "@/components/organisation/sole-owner";

// Entries, labels and the permission each needs come from
// lib/permissions/navigation.ts; this file only adds the icons.
const NAV_ICONS: Record<string, LucideIcon> = {
  "/admin/dashboard": LayoutDashboard,
  "/admin/calendar": Calendar,
  "/admin/reservations": CalendarDays,
  "/admin/events": PartyPopper,
  "/admin/resources": Gamepad2,
  "/admin/tables": Armchair,
  "/admin/guests": Users,
  "/admin/analytics": BarChart3,
  "/admin/booking-page": Palette,
  "/admin/loyalty": Gift,
  "/admin/staff-app": Smartphone,
  "/admin/billing": CreditCard,
  "/admin/payments": Wallet,
  "/admin/activity": History,
  "/admin/settings": Settings,
};

// Below Tailwind's `md` the menu is an overlay over the page.
const BELOW_MD = "(max-width: 767.98px)";
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useBelowMd(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(BELOW_MD);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(BELOW_MD).matches,
    () => false,
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { restaurant, sidebarOpen, setSidebarOpen } = useAdminStore();
  // Only a shipped picture or an upload of this restaurant: a row saved
  // before the PUT refused it may still hold another restaurant's upload,
  // which the booking page does not show either (S2LP-1, S3CE-03).
  const sidebarLogo = restaurant ? restaurantImagePath(restaurant.logoUrl, restaurant.id) : null;
  const { overview } = useAccess();
  // The layout reads the account from the database on every load. The
  // session token can lag behind a changed name for a while.
  const user = overview.user;
  const roleContext = useRoleContext(overview);
  // Organisation owners and platform staff have an area above the restaurant.
  // Not for the owner of an organisation's one restaurant: to them the two
  // are the same thing, and an overview of one restaurant tells them nothing.
  const soleOwner = useSoleOwner();
  const hasAreaAbove = overview.accountPermissions.length > 0 && !soleOwner;
  const platformWide = overview.accountPermissions.includes("platform.restaurants.read");
  // Only what this person may open in the active restaurant.
  const navItems = ADMIN_NAV.filter(
    (entry) => mayOpen(entry, overview.permissions) && (entry.href !== PAYMENTS_PAGE || overview.guestPayments === "connected"),
  ).map((entry) => ({
    ...entry,
    icon: NAV_ICONS[entry.href] ?? LayoutDashboard,
  }));

  // The menu as an overlay (below md) is a dialog: it has that role and a
  // name, Escape closes it, focus moves into it when it opens and back to
  // where it was when it closes, and Tab stays inside while it is open (the
  // page behind it is covered).
  const belowMd = useBelowMd();
  const asDialog = sidebarOpen && belowMd;
  const asideRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!sidebarOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // Something inside the menu (the open restaurant list) has taken this
      // Escape for itself: it closes first, the menu with the next one.
      if (e.key === "Escape" && !e.defaultPrevented) setSidebarOpen(false);
      const menu = asideRef.current;
      if (e.key !== "Tab" || !menu || !window.matchMedia(BELOW_MD).matches) return;
      const items = Array.from(menu.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = !!active && menu.contains(active);
      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    // A form with unsaved changes holds a click on a link back and asks
    // first; the link's own handler never runs then, so the menu closes here.
    const onHeld = () => setSidebarOpen(false);
    document.addEventListener("keydown", onKey);
    window.addEventListener(NAVIGATION_HELD_EVENT, onHeld);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(NAVIGATION_HELD_EVENT, onHeld);
      previous?.focus?.({ preventScroll: true });
    };
  }, [sidebarOpen, setSidebarOpen]);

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
        ref={asideRef}
        role={asDialog ? "dialog" : undefined}
        aria-modal={asDialog ? true : undefined}
        aria-label={asDialog ? "Menü" : undefined}
        className={cn(
          "w-60 flex flex-col bg-[var(--color-inverse-surface)] select-none",
          // Mobile: fixed overlay (full viewport height)
          "fixed inset-y-0 left-0 z-50 transition-[translate] duration-200 ease-out",
          // Desktop: fill parent flex container (respects impersonation bar)
          "md:relative md:translate-x-0 md:inset-auto md:h-auto md:self-stretch",
          // Closed below md it is off screen and hidden: its links must not
          // be reached by Tab or read out. Hiding waits until it has slid
          // out; showing is immediate, so focus can move into it at once.
          sidebarOpen
            ? "translate-x-0"
            : "-translate-x-full max-md:invisible max-md:transition-[translate,visibility]"
        )}
      >
        {/* Mobile close button */}
        <button
          ref={closeRef}
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Menü schließen"
          className="absolute top-2.5 right-1.5 w-11 h-11 rounded-md flex items-center justify-center text-[var(--color-inverse-on-surface-muted)] hover:bg-white/10 md:hidden"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Logo / Restaurant name */}
        <div className="px-5 py-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-md gradient-primary flex items-center justify-center flex-shrink-0 overflow-hidden">
              {sidebarLogo ? (
                // An upload, brought to size by the server when it was stored.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={sidebarLogo} alt={restaurant?.name ?? ""} className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-4 h-4 text-white" />
              )}
            </div>
            <div>
              <p className="font-display text-sm font-semibold text-[var(--color-inverse-on-surface)] leading-tight">
                {restaurant?.name || overview.restaurant?.name || "Restaurant"}
              </p>
              <p className="text-[10px] text-[var(--color-inverse-on-surface-muted)] leading-tight mt-0.5">
                {restaurant?.city || ""}
              </p>
            </div>
          </div>
        </div>

        <RestaurantSwitcher />

        {/* Navigation */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active =
              pathname === href ||
              pathname.startsWith(href + "/") ||
              // Opened from the settings, under "Verbindungen".
              (href === "/admin/settings" && pathname.startsWith("/admin/webhooks"));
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

        {/* Support requests (app/admin/support); the page they came from goes
            with a new request, for the team. */}
        <div className="px-3 pb-1">
          <Link
            href={pathname.startsWith("/admin/support") ? "/admin/support" : `/admin/support?from=${encodeURIComponent(pathname)}`}
            onClick={() => setSidebarOpen(false)}
            className="flex items-center gap-2.5 px-3 py-2 pointer-coarse:min-h-11 rounded-md text-xs text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <LifeBuoy className="w-3.5 h-3.5 opacity-60" />
            Support
          </Link>
        </div>

        {/* Back to the area above the restaurant. A platform entry ends
            through the bar at the top instead. */}
        {hasAreaAbove && !overview.entry && (
          <div className="px-3 pb-2">
            <Link
              href={platformWide ? "/platform/restaurants" : "/platform/overview"}
              onClick={() => setSidebarOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 pointer-coarse:min-h-11 rounded-md text-xs text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <Building2 className="w-3.5 h-3.5 opacity-60" />
              {platformWide ? "Zur Plattform" : "Zur Organisation"}
            </Link>
          </div>
        )}

        {/* User profile */}
        <div className="px-3 py-4 border-t border-white/5">
          <div className="flex items-start gap-3 px-3 py-2 rounded-md">
            <div className="w-7 h-7 rounded-full bg-[var(--color-primary-container)] flex items-center justify-center flex-shrink-0">
              <span className="text-xs font-bold text-white">
                {user.firstName?.[0] ?? "?"}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[var(--color-inverse-on-surface)] truncate">
                {`${user.firstName} ${user.lastName}`}
              </p>
              {/* The role in the active restaurant, and how the person got in
                  when it is not a membership. */}
              <p
                className="text-[11px] leading-snug text-[var(--color-inverse-on-surface-muted)] break-words"
                data-testid="sidebar-role"
              >
                {/* A soft hyphen: the column is too narrow for the word, and
                    without it the line broke before the last letter. */}
                {roleContext.role.replace(/^Organisationsinhaber/, "Organisations\u00ADinhaber")}
                {roleContext.detail && <span className="block">{roleContext.detail}</span>}
              </p>
            </div>
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="-mr-1.5 -mt-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              title="Abmelden"
              aria-label="Abmelden"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
