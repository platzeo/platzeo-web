"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CreditCard, Settings, LogOut } from "lucide-react";
import { useState } from "react";

export function BottomNav() {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/my/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/my/login";
    }
  }

  const items = [
    {
      href: "/my",
      label: "Karten",
      icon: CreditCard,
      active: pathname === "/my" || pathname.startsWith("/my/cards"),
    },
    {
      href: "/my/settings",
      label: "Einstellungen",
      icon: Settings,
      active: pathname === "/my/settings",
    },
  ];

  return (
    <nav className="fixed bottom-0 inset-x-0 z-20 bg-[var(--color-surface)] border-t border-[var(--color-surface-container)] sm:hidden">
      <div className="flex items-stretch h-16 pb-[env(safe-area-inset-bottom)]">
        {items.map(({ href, label, icon: Icon, active }) => (
          <Link
            key={href}
            href={href}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
              active
                ? "text-[var(--color-primary)]"
                : "text-[var(--color-outline)] hover:text-[var(--color-on-surface)]"
            }`}
          >
            <Icon
              className={`w-5 h-5 transition-transform ${active ? "scale-110" : ""}`}
              strokeWidth={active ? 2.5 : 1.75}
            />
            {label}
          </Link>
        ))}

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="flex-1 flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--color-outline)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-40"
        >
          <LogOut className="w-5 h-5" strokeWidth={1.75} />
          Abmelden
        </button>
      </div>
    </nav>
  );
}
