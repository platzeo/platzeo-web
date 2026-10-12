"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import type { AccessOverview } from "@/lib/permissions/overview";

const SUPPORT_MAIL = "support@platzeo.de";

const BILLING_PATH = "/admin/billing";

/** The part of GET /api/platform/my-organisation used here. */
type OrganisationPlaces = {
  locations?: { id: string; locked?: boolean }[];
  archived?: { id: string }[];
};

/**
 * Billing belongs to the organisation, but its page lives in a restaurant's
 * admin (BU-010). An organisation owner without a membership who opens
 * /admin/billing has no restaurant chosen: open the billing of the oldest
 * restaurant that is not locked, as the button in the organisation overview
 * does (with every restaurant archived, an archived one, for those who may
 * add restaurants). "none" when there is no such restaurant.
 */
function useBillingRedirect(wanted: boolean, mayAdd: boolean): "idle" | "opening" | "none" {
  const [state, setState] = useState<"idle" | "opening" | "none">(wanted ? "opening" : "idle");
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/platform/my-organisation", { credentials: "include", cache: "no-store" });
        if (!res.ok) throw new Error("no organisation");
        const data = (await res.json()) as OrganisationPlaces;
        const target =
          (data.locations ?? []).find((l) => !l.locked) ?? (mayAdd ? ((data.archived ?? [])[0] ?? null) : null);
        if (!target) throw new Error("no restaurant");
        const opened = await fetch("/api/admin/me/restaurant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ restaurantId: target.id }),
        });
        if (!opened.ok) throw new Error("not opened");
        // A full load: the admin reads the active restaurant on the server.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(BILLING_PATH);
      } catch {
        if (!cancelled) setState("none");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wanted, mayAdd]);
  return state;
}

/**
 * Shown instead of the admin when there is no usable active restaurant:
 * nothing chosen and no membership, the chosen one is no longer available,
 * the restaurant is locked, or it was archived and the person holds nothing
 * that still works there. Without this the admin would render its shell and
 * every request would fail.
 */
export function NoRestaurant({ overview }: { overview: AccessOverview }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const locked = overview.restaurant?.locked === true;
  // Its owners may still take their data out of a locked restaurant
  // (S3B2-03); the export route decides the same way.
  const mayExportLocked =
    locked &&
    (overview.via === "organisation" || (overview.via === "membership" && overview.role === "restaurant_owner"));
  // Archived by the organisation, and this person's role reads nothing there.
  const archived = !locked && overview.restaurant?.archived === "closed";
  const lost = overview.restaurantState === "lost";
  const hasPlatformArea = overview.accountPermissions.length > 0;
  // An organisation owner whose account belongs to no organisation: nobody
  // can add them to a team, only the support can repair the account (BU-018).
  const ownerWithoutOrganisation =
    !hasPlatformArea && overview.user.accountRole === "org_owner" && overview.restaurants.length === 0;
  // Platform staff get into a restaurant for a limited time only.
  const entryEnded =
    lost &&
    overview.accountPermissions.some(
      (p) => p === "platform.impersonate" || p === "platform.support.enter",
    );
  // A locked restaurant stays in the list so the person sees which one it is;
  // the others are the ones worth switching to.
  const choices = overview.restaurants.filter((r) => r.id !== overview.restaurant?.id);

  const pathname = usePathname();
  const organisationOwner = overview.accountPermissions.includes("org.restaurants.enter");
  const billing = useBillingRedirect(
    organisationOwner && overview.restaurantState === "none" && pathname === BILLING_PATH,
    overview.accountPermissions.includes("org.restaurants.create"),
  );

  async function open(restaurantId: string) {
    setBusy(restaurantId);
    setError(null);
    try {
      const res = await fetch("/api/admin/me/restaurant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Das Restaurant konnte nicht geöffnet werden.");
      }
      // A full load: the admin reads the active restaurant on the server.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/admin/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das Restaurant konnte nicht geöffnet werden.");
      setBusy(null);
    }
  }

  if (billing === "opening") {
    return (
      <main
        aria-busy="true"
        className="min-h-screen bg-[var(--color-surface)] flex items-center justify-center px-6 py-16"
      >
        <p className="text-sm text-[var(--color-on-surface-variant)]">Die Abrechnung wird geöffnet …</p>
      </main>
    );
  }

  if (billing === "none") {
    return (
      <main className="min-h-screen bg-[var(--color-surface)] flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-lg">
          <h1 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
            Die Abrechnung kann gerade nicht geöffnet werden
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
            Die Abrechnung Ihrer Organisation öffnet sich in einem ihrer Restaurants. Im Moment gibt es keines, das
            nicht gesperrt ist. In der Übersicht Ihrer Organisation sehen Sie, wie es um Ihre Restaurants steht.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
            <Link
              href="/platform/overview"
              className="inline-flex h-10 pointer-coarse:h-11 items-center rounded-md gradient-primary px-4 font-medium text-white"
            >
              Zur Übersicht der Organisation
            </Link>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] cursor-pointer"
            >
              Abmelden
            </button>
          </div>
        </div>
      </main>
    );
  }

  const title = locked
    ? `${overview.restaurant?.name ?? "Dieses Restaurant"} ist gesperrt`
    : archived
      ? `${overview.restaurant?.name ?? "Dieses Restaurant"} ist archiviert`
    : entryEnded
      ? "Ihr Zugang zu diesem Restaurant ist beendet"
      : lost
        ? "Dieses Restaurant ist für Sie nicht mehr verfügbar"
        : ownerWithoutOrganisation
          ? "Ihr Konto gehört zu keiner Organisation"
          : "Kein Restaurant ausgewählt";

  const text = locked
    ? "Der Zugang zu diesem Restaurant wurde von Platzeo gesperrt. Ihre Daten sind unverändert vorhanden. Bitte wenden Sie sich an den Support, um den Zugang wieder freizuschalten."
    : archived
      ? "Die Inhaberin oder der Inhaber hat dieses Restaurant archiviert. Es nimmt online keine Buchungen mehr an, und mit Ihrer Rolle gibt es dort nichts mehr zu sehen oder zu tun. Alle Daten sind unverändert vorhanden. Wiederherstellen kann es die Inhaberin oder der Inhaber; bitte wenden Sie sich bei Fragen dorthin."
    : entryEnded
      ? "Der Zugang über die Plattform ist zeitlich begrenzt und abgelaufen. Öffnen Sie das Restaurant bei Bedarf erneut aus der Übersicht."
    : lost
      ? "Ihr Zugang zu dem zuletzt geöffneten Restaurant wurde entfernt, oder das Restaurant gibt es nicht mehr."
      : ownerWithoutOrganisation
        ? "Ihr Konto ist für die Inhaberin oder den Inhaber einer Organisation angelegt, aber keiner Organisation zugeordnet. Bitte wenden Sie sich an den Support, damit wir das Konto zuordnen:"
      : hasPlatformArea
        ? "Ihr Konto ist keinem Restaurant direkt zugeordnet. Öffnen Sie ein Restaurant aus der Übersicht."
        : "Ihr Konto ist noch keinem Restaurant zugeordnet. Bitten Sie die Inhaberin oder den Inhaber Ihres Restaurants, Sie zum Team hinzuzufügen.";

  return (
    <main className="min-h-screen bg-[var(--color-surface)] flex items-center justify-center px-6 py-16">
      <div className="w-full max-w-lg">
        <h1 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">{title}</h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          {text}
          {ownerWithoutOrganisation && !locked && !archived && !entryEnded && !lost && (
            <>
              {" "}
              <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] underline underline-offset-2">
                {SUPPORT_MAIL}
              </a>
            </>
          )}
        </p>
        {locked && overview.restaurant?.lockReason && (
          <p
            data-testid="lock-reason"
            className="mt-4 pl-4 text-sm leading-relaxed text-[var(--color-on-surface)] break-words"
            style={{ borderLeft: "4px solid var(--color-error)" }}
          >
            <span className="block text-xs text-[var(--color-on-surface-variant)]">Grund der Sperre</span>
            {overview.restaurant.lockReason}
          </p>
        )}

        {choices.length > 0 && (
          <div className="mt-8">
            <h2 className="text-sm font-medium text-[var(--color-on-surface)]">
              {locked || lost || archived ? "Ein anderes Restaurant öffnen" : "Restaurant öffnen"}
            </h2>
            <ul className="mt-3 space-y-1">
              {choices.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => open(r.id)}
                    disabled={busy !== null}
                    className="w-full flex items-baseline pointer-coarse:items-center pointer-coarse:min-h-11 justify-between gap-4 rounded-md px-3 py-2.5 text-left text-sm transition-colors hover:bg-[var(--color-surface-container-low)] disabled:opacity-60 cursor-pointer"
                  >
                    <span className="font-medium text-[var(--color-on-surface)]">
                      {r.name}
                      {r.city ? (
                        <span className="font-normal text-[var(--color-on-surface-variant)]">, {r.city}</span>
                      ) : null}
                    </span>
                    <span className="text-xs text-[var(--color-on-surface-variant)]">
                      {busy === r.id ? "Wird geöffnet …" : r.roleLabel}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-[var(--color-error)]">
            {error}
          </p>
        )}

        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          {hasPlatformArea && (
            <Link
              href="/platform/restaurants"
              className="inline-flex h-10 pointer-coarse:h-11 items-center rounded-md gradient-primary px-4 font-medium text-white"
            >
              Zur Restaurant-Übersicht
            </Link>
          )}
          {mayExportLocked && (
            <a href="/api/admin/export" download className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] hover:underline">
              Daten exportieren
            </a>
          )}
          {locked && (
            <a href="mailto:support@platzeo.de" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] hover:underline">
              support@platzeo.de
            </a>
          )}
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] cursor-pointer"
          >
            Abmelden
          </button>
        </div>
      </div>
    </main>
  );
}
