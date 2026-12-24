"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Settings, LogOut } from "lucide-react";
import { useState } from "react";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";

export function BottomNav({ lang }: { lang: GuestLang }) {
  const t = getLoyaltyStrings(lang).my;
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/my/auth/logout", { method: "POST" });
    } finally {
      // A full load: nothing of the signed-in pages may stay in the browser.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/my/login";
    }
  }

  const items = [
    {
      href: "/my",
      label: t.navCardsShort,
      icon: CalendarDays,
      active: pathname === "/my" || pathname.startsWith("/my/cards"),
    },
    {
      href: "/my/settings",
      label: t.navSettings,
      icon: Settings,
      active: pathname === "/my/settings",
    },
  ];

  return (
    <nav className="fixed bottom-0 inset-x-0 z-20 bg-[var(--color-surface-container-lowest)] shadow-[0_-1px_0_var(--color-surface-container)] sm:hidden">
      <div className="flex items-stretch h-16 pb-[env(safe-area-inset-bottom)]">
        {items.map(({ href, label, icon: Icon, active }) => (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors ${
              active
                ? "text-[var(--color-primary)]"
                : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
            }`}
          >
            <Icon className="w-5 h-5" strokeWidth={active ? 2.5 : 1.75} />
            {label}
          </Link>
        ))}

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="flex-1 flex flex-col items-center justify-center gap-1 text-xs font-medium text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-40"
        >
          <LogOut className="w-5 h-5" strokeWidth={1.75} />
          {t.logout}
        </button>
      </div>
    </nav>
  );
}
