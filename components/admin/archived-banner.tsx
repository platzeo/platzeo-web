"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useAccess } from "@/components/access-provider";

/**
 * Above every admin page of an archived restaurant, for everybody who can
 * still open it (its owners, the team, platform staff inside it): what
 * "archived" means, what can still be done (looking after the bookings that
 * exist), and the way back for those who may restore it. A person who holds
 * nothing that works there sees components/admin/no-restaurant.tsx instead.
 *
 * It sits above every page, so on a phone it is two or three lines: that the
 * restaurant is archived and what is left to do. The rest (what guests see,
 * reminders, the way back) opens with "Mehr dazu"; from 640 px on it is all
 * there at once (finding S2CA-3: it took 235 px of a 844 px screen).
 */
export function ArchivedBanner() {
  const { overview, can, canAccount } = useAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; billing: boolean } | null>(null);
  // Phone widths only: the long part is folded away until it is asked for.
  const [more, setMore] = useState(false);
  const moreId = useId();

  const restaurant = overview.restaurant;
  if (!restaurant || restaurant.archived !== "read_only") return null;

  // The organisation's owner and the platform; a restaurant owner who does
  // not own the organisation can look but not restore.
  const mayRestore = canAccount("org.restaurants.create") || canAccount("platform.restaurants.manage");

  // Looking after the bookings that exist is all that is left to change.
  const mayCare =
    can("reservations.cancel") ||
    can("reservations.status") ||
    can("reservations.update") ||
    can("events.signups.manage") ||
    can("resources.bookings.update");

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
        <span className="font-semibold">{restaurant.name} ist archiviert.</span>{" "}
        {mayCare
          ? "Bestehende Buchungen können Sie noch bestätigen, ändern und absagen, alles andere nur ansehen."
          : "Sie können alles ansehen, was Ihre Rolle zeigt, aber nichts ändern."}{" "}
        <span id={moreId} className={more ? undefined : "max-sm:hidden"}>
          Gäste können online nicht buchen, und neue Buchungen lassen sich nicht eintragen. Bestehende Buchungen
          bleiben gültig: Die Gäste werden am Vortag erinnert und können über ihren Link stornieren.{" "}
        </span>
        <button
          type="button"
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore((open) => !open)}
          // 44 px for a finger; the negative margin keeps the line where it is.
          className="-my-2 inline-block cursor-pointer py-3 font-medium text-[var(--color-primary)] underline underline-offset-2 sm:hidden"
        >
          {more ? "Weniger" : "Mehr dazu"}
        </button>
      </p>
      {mayRestore ? (
        <p className={`mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 ${more ? "" : "max-sm:hidden"}`}>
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
        <p className={`mt-1.5 text-[var(--color-on-surface-variant)] ${more ? "" : "max-sm:hidden"}`}>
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
