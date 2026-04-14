"use client";

import { useState } from "react";

export function LogoutButton() {
  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    setLoading(true);
    try {
      await fetch("/api/my/auth/logout", { method: "POST" });
    } finally {
      // Always navigate to login — even on network error — so the user
      // visibly leaves the authenticated shell.
      window.location.href = "/my/login";
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="px-2 py-1 text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-50"
    >
      {loading ? "Abmelden..." : "Abmelden"}
    </button>
  );
}
