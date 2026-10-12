"use client";

import { useState } from "react";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";

export function LogoutButton({ lang }: { lang: GuestLang }) {
  const t = getLoyaltyStrings(lang).my;
  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    setLoading(true);
    try {
      await fetch("/api/my/auth/logout", { method: "POST" });
    } finally {
      // Always navigate to login - even on network error - so the user
      // visibly leaves the authenticated shell. A full load, so nothing of
      // the signed-in pages stays in the browser.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/my/login";
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="px-2 h-10 pointer-coarse:h-11 text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-50"
    >
      {loading ? t.loggingOut : t.logout}
    </button>
  );
}
