"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ArchiveImpact } from "@/lib/organisation/archive";
import type { ArchivedLocation } from "@/lib/organisation/overview";

/*
 * Archiving a restaurant and bringing it back, on the organisation's
 * overview. Nothing is deleted: an archived restaurant frees its place in
 * the plan, takes no online booking, and its admin is read-only for the
 * owners (lib/organisation/archive.ts).
 */

const nf = new Intl.NumberFormat("de-DE");
const count = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "include", cache: "no-store", ...init });
  } catch {
    throw new Error("Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(body?.error ?? "Das hat nicht geklappt. Bitte versuchen Sie es erneut.");
    (error as Error & { code?: string }).code = typeof body?.code === "string" ? body.code : undefined;
    throw error;
  }
  return body as T;
}

type Impact = { impact: ArchiveImpact };

/** What lies ahead for the restaurant, as one sentence, or null. */
function aheadSentence(impact: ArchiveImpact): string | null {
  const parts = [
    impact.upcomingReservations > 0
      ? count(impact.upcomingReservations, "Reservierung", "Reservierungen")
      : null,
    impact.upcomingEventSignups > 0
      ? count(impact.upcomingEventSignups, "Anmeldung zu Veranstaltungen", "Anmeldungen zu Veranstaltungen")
      : null,
    impact.upcomingActivityBookings > 0
      ? count(impact.upcomingActivityBookings, "Buchung einer Aktivität", "Buchungen von Aktivitäten")
      : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} und ${parts[parts.length - 1]}`;
  const total = impact.upcomingReservations + impact.upcomingEventSignups + impact.upcomingActivityBookings;
  return `${list} ${total === 1 ? "liegt" : "liegen"} noch vor. ${total === 1 ? "Sie bleibt" : "Sie bleiben"} gültig: Erinnerungen gehen weiter hinaus, und Gäste können über ihren Link stornieren. Wenn das Restaurant nicht mehr öffnet, sagen Sie diesen Gästen bitte selbst ab.`;
}

function teamSentence(impact: ArchiveImpact): string {
  const staff =
    impact.staffClosedOut > 0
      ? `${count(impact.staffClosedOut, "Person", "Personen")} aus dem Team ${impact.staffClosedOut === 1 ? "verliert" : "verlieren"} den Zugang`
      : "Das Team verliert den Zugang";
  const devices =
    impact.devices > 0
      ? `, ${impact.devices === 1 ? "das gekoppelte Gerät" : `die ${nf.format(impact.devices)} gekoppelten Geräte`} der Staff App ${impact.devices === 1 ? "zeigt" : "zeigen"} nur noch den Hinweis, dass das Restaurant archiviert ist`
      : "";
  return `${staff}${devices}. Sie selbst können weiterhin alles ansehen.`;
}

/**
 * The quiet "Archivieren" action below a location, and the question it opens.
 * `onDone` is called after the restaurant was archived.
 */
export function ArchiveAction({
  restaurant,
  disabled,
  onDone,
}: {
  restaurant: { id: string; name: string };
  disabled?: boolean;
  onDone: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [impact, setImpact] = useState<ArchiveImpact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    setOpen(true);
    setError(null);
    setImpact(null);
    try {
      const data = await request<Impact>(`/api/platform/restaurants/${restaurant.id}/archive`);
      setImpact(data.impact);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Angaben konnten nicht geladen werden.");
    }
  }

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      const done = await request<{ backOnline: string[] }>(`/api/platform/restaurants/${restaurant.id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      setOpen(false);
      onDone(
        done.backOnline.length > 0
          ? `${restaurant.name} ist archiviert. Der Platz im Tarif ist frei; ${done.backOnline.length === 1 ? "ein Restaurant, das" : `${nf.format(done.backOnline.length)} Restaurants, die`} wegen des Tariflimits offline ${done.backOnline.length === 1 ? "war, ist" : "waren, sind"} wieder online.`
          : `${restaurant.name} ist archiviert. Der Platz im Tarif ist frei.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das Restaurant konnte nicht archiviert werden.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={ask}
        disabled={disabled}
        aria-label={`Restaurant archivieren: ${restaurant.name}`}
        className="-mx-1.5 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)] disabled:cursor-default disabled:opacity-50"
      >
        Archivieren
      </button>
    );
  }

  const ahead = impact ? aheadSentence(impact) : null;
  return (
    <div
      role="group"
      aria-label={`${restaurant.name} archivieren`}
      className="mt-4 w-full max-w-xl pl-4"
      style={{ borderLeft: "4px solid var(--color-status-pending)" }}
    >
      <p className="text-sm font-semibold text-[var(--color-on-surface)]">{restaurant.name} archivieren?</p>
      <div className="mt-1.5 space-y-1.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        <p>
          Nichts wird gelöscht. Das Restaurant nimmt online keine Buchungen mehr an: Buchungsseite,
          eingebettetes Formular, Veranstaltungen und Aktivitäten zeigen den Hinweis, dass online nicht
          gebucht werden kann. Sein Platz in Ihrem Tarif wird frei.
        </p>
        {impact ? (
          <>
            <p>{teamSentence(impact)}</p>
            {ahead && <p className="text-[var(--color-on-surface)]">{ahead}</p>}
          </>
        ) : (
          !error && <p>Einen Moment …</p>
        )}
        <p>Sie können es jederzeit wiederherstellen, solange Ihr Tarif einen freien Platz hat.</p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm leading-relaxed text-[var(--color-error)]">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="destructive" size="sm" disabled={busy || !impact} onClick={archive}>
          {busy ? "Wird archiviert …" : "Restaurant archivieren"}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>
          Abbrechen
        </Button>
      </div>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Europe/Berlin",
});

/** The archived restaurants of the organisation, with the way back. */
export function ArchivedRestaurants({
  archived,
  mayRestore,
  busy,
  onView,
  onRestored,
  onBilling,
}: {
  archived: ArchivedLocation[];
  mayRestore: boolean;
  /** Key of the restaurant that is being opened right now, if any. */
  busy: string | null;
  onView: (id: string) => void;
  onRestored: (message: string) => void;
  /** Opens the billing page; null when there is no restaurant to open it in. */
  onBilling: (() => void) | null;
}) {
  const [restoring, setRestoring] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string; limit: boolean } | null>(null);

  if (archived.length === 0) return null;

  async function restore(location: ArchivedLocation) {
    setRestoring(location.id);
    setError(null);
    try {
      const done = await request<{ status: string; bookingPageActive: boolean }>(
        `/api/platform/restaurants/${location.id}/restore`,
        { method: "POST" },
      );
      onRestored(
        done.status === "setup"
          ? `${location.name} ist wiederhergestellt und wieder in Einrichtung.`
          : done.bookingPageActive
            ? `${location.name} ist wiederhergestellt. Die Buchungsseite ist wieder eingeschaltet.`
            : `${location.name} ist wiederhergestellt. Die Buchungsseite ist ausgeschaltet, wie vor dem Archivieren.`,
      );
    } catch (err) {
      setError({
        id: location.id,
        text: err instanceof Error ? err.message : "Das Restaurant konnte nicht wiederhergestellt werden.",
        limit: (err as { code?: string } | null)?.code === "RESTAURANT_LIMIT_REACHED",
      });
    } finally {
      setRestoring(null);
    }
  }

  return (
    <section aria-labelledby="org-archived-heading" data-testid="org-archived">
      <h2
        id="org-archived-heading"
        className="font-display text-base font-semibold text-[var(--color-on-surface)]"
      >
        Archiviert
      </h2>
      <p className="mt-1 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        Archivierte Restaurants belegen keinen Platz im Tarif und nehmen online keine Buchungen an. Ihre Daten
        sind vollständig vorhanden.
      </p>
      <ul className="mt-4 max-w-3xl">
        {archived.map((location) => (
          <li
            key={location.id}
            data-slug={location.slug}
            className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0"
          >
            <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">{location.name}</p>
            <p className="break-words text-sm text-[var(--color-on-surface-variant)]">
              {location.city ? `${location.city}, ` : ""}
              {location.archivedAt ? `archiviert am ${DAY.format(new Date(location.archivedAt))}` : "archiviert"}
            </p>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
              {mayRestore && (
                <button
                  type="button"
                  onClick={() => restore(location)}
                  disabled={restoring !== null || busy !== null}
                  aria-label={`Restaurant wiederherstellen: ${location.name}`}
                  className="-mx-1.5 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
                >
                  {restoring === location.id ? "Wird wiederhergestellt …" : "Wiederherstellen"}
                </button>
              )}
              <button
                type="button"
                onClick={() => onView(location.id)}
                disabled={restoring !== null || busy !== null}
                aria-label={`Archiviertes Restaurant ansehen: ${location.name}`}
                className="-mx-1.5 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
              >
                {busy === location.id ? "Wird geöffnet …" : "Ansehen"}
              </button>
            </div>
            {error?.id === location.id && (
              <p role="alert" className="mt-2 max-w-prose text-sm leading-relaxed text-[var(--color-error)]">
                {error.text}
                {error.limit && onBilling && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={onBilling}
                      className="cursor-pointer font-medium underline underline-offset-2"
                    >
                      Abrechnung öffnen
                    </button>
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
