"use client";

import { useState } from "react";
import { useAccess } from "@/components/access-provider";

/**
 * Switches the active restaurant (decision R3). Rendered in the admin
 * sidebar for people who can open more than one restaurant.
 */
export function RestaurantSwitcher() {
  const { overview } = useAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (overview.restaurants.length < 2) return null;
  const active = overview.restaurant?.id ?? "";
  // While a platform account is inside a restaurant that is not its own, the
  // list has no entry for it. Show it anyway so the select is truthful.
  const activeIsListed = overview.restaurants.some((r) => r.id === active);

  async function switchTo(restaurantId: string) {
    if (!restaurantId || restaurantId === active) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/me/restaurant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Der Wechsel hat nicht funktioniert.");
      }
      // A full load: every list on screen belongs to the old restaurant.
      window.location.assign("/admin/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Der Wechsel hat nicht funktioniert.");
      setBusy(false);
    }
  }

  return (
    <div className="px-5 pt-3 pb-4 border-b border-white/5">
      <label
        htmlFor="restaurant-switcher"
        className="block text-[11px] text-[var(--color-inverse-on-surface-muted)] mb-1.5"
      >
        Restaurant wechseln
      </label>
      <select
        id="restaurant-switcher"
        value={active}
        disabled={busy}
        onChange={(e) => switchTo(e.target.value)}
        className="w-full h-9 rounded-md bg-white/10 px-2.5 text-sm text-[var(--color-inverse-on-surface)] outline-none focus:bg-white/15 disabled:opacity-60 cursor-pointer"
      >
        {!activeIsListed && overview.restaurant && (
          <option value={overview.restaurant.id} className="text-[var(--color-on-surface)]">
            {overview.restaurant.name}
          </option>
        )}
        {overview.restaurants.map((r) => (
          <option key={r.id} value={r.id} className="text-[var(--color-on-surface)]">
            {r.name}
            {r.city ? `, ${r.city}` : ""} ({r.roleLabel})
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="mt-1.5 text-[11px] text-[var(--color-error-container)]">
          {error}
        </p>
      )}
    </div>
  );
}
