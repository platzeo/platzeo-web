"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccess } from "@/components/access-provider";

/**
 * Above every admin page of an archived restaurant, for the people who can
 * still open it (its owners, and platform staff inside it): what "archived"
 * means, and the way back. Everybody else never gets this far; they see the
 * page of components/admin/no-restaurant.tsx.
 */
export function ArchivedBanner() {
  const { overview, canAccount } = useAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; billing: boolean } | null>(null);

  const restaurant = overview.restaurant;
  if (!restaurant || restaurant.archived !== "read_only") return null;

  // The organisation's owner and the platform; a restaurant owner who does
  // not own the organisation can look but not restore.
  const mayRestore = canAccount("org.restaurants.create") || canAccount("platform.restaurants.manage");

  async function restore() {
    if (!restaurant) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/platform/restaurants/${restaurant.id}/restore`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError({
          text: body?.error ?? "Das Restaurant konnte nicht wiederhergestellt werden.",
          billing: body?.code === "RESTAURANT_LIMIT_REACHED",
        });
        setBusy(false);
        return;
      }
      // A full load: the layout reads the restaurant's state on the server.
      window.location.reload();
    } catch {
      setError({
        text: "Das Restaurant konnte nicht wiederhergestellt werden. Bitte prüfen Sie Ihre Internetverbindung.",
        billing: false,
      });
      setBusy(false);
    }
  }

  return (
    <div
      role="status"
      data-testid="archived-banner"
      className="flex-shrink-0 bg-[var(--color-surface-container-low)] px-4 py-3 text-sm leading-relaxed text-[var(--color-on-surface)] sm:px-8"
      style={{ borderLeft: "4px solid var(--color-status-pending)" }}
    >
      <p>
        <span className="font-semibold">{restaurant.name} ist archiviert.</span> Sie können alles ansehen, aber
        nichts ändern. Gäste können online nicht buchen. Bestehende Reservierungen bleiben gültig: Erinnerungen
        gehen weiter hinaus, und Gäste können über ihren Link stornieren. Das Team und die Geräte der Staff
        App haben keinen Zugang.
      </p>
      {mayRestore ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          <button
            type="button"
            onClick={restore}
            disabled={busy}
            className="-mx-1.5 cursor-pointer rounded-[4px] px-1.5 py-1 font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container)] disabled:cursor-default disabled:opacity-50"
          >
            {busy ? "Wird wiederhergestellt …" : "Restaurant wiederherstellen"}
          </button>
          <span className="text-[var(--color-on-surface-variant)]">
            Dafür braucht Ihr Tarif einen freien Platz.
          </span>
        </p>
      ) : (
        <p className="mt-1.5 text-[var(--color-on-surface-variant)]">
          Wiederherstellen kann es die Inhaberin oder der Inhaber Ihrer Organisation.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-[var(--color-error)]">
          {error.text}
          {error.billing && (
            <>
              {" "}
              <Link href="/admin/billing" className="whitespace-nowrap font-medium underline underline-offset-2">
                Zur Abrechnung
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
