"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { QUOTA_WARNING_SHARE } from "@/lib/billing/plans";
import { ADD_RESTAURANT_PATH } from "@/lib/organisation/landing";
import { ArchiveAction, ArchiveNotice, ArchivedRestaurants, type ArchiveOutcome } from "./archive-restaurant";
import type {
  OrganisationBilling,
  OrganisationLocation,
  OrganisationOverviewData,
  OrganisationStaffMember,
} from "@/lib/organisation/overview";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; data: OrganisationOverviewData }
  /** The account holds no organisation permission (no organisation assigned). */
  | { kind: "no-organisation" }
  | { kind: "error"; message: string };

const SUPPORT_MAIL = "support@platzeo.de";

const nf = new Intl.NumberFormat("de-DE");
const num = (n: number) => nf.format(n);

/** "Donnerstag, 8. Oktober 2026" for a YYYY-MM-DD string. */
function longDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "1. November" for the instant the quota starts again (Berlin time). */
function resetDay(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Berlin",
  }).format(at);
}

const count = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

// ── Booking page state ────────────────────────────────────────────

const CLOSED_REASON: Record<string, string> = {
  archived: "archiviert",
  restaurant_off: "im Restaurant abgeschaltet",
  platform_lock: "von Platzeo gesperrt",
  paused: "Abonnement pausiert",
  over_plan_limit: "über dem Restaurantlimit des Tarifs",
  quota: "Monatskontingent aufgebraucht",
};

function bookingText(location: OrganisationLocation): string {
  if (location.booking.open) return "Buchungsseite geöffnet";
  // A restaurant that was just added: the owner has not gone live yet.
  if (location.booking.reason === "setup") {
    return "In Einrichtung: Die Buchungsseite ist noch nicht eingeschaltet";
  }
  return `Buchungsseite geschlossen: ${CLOSED_REASON[location.booking.reason] ?? "nicht buchbar"}`;
}

/** Colour of the accent line: the state of the booking page, never the only cue. */
function accentOf(location: OrganisationLocation): string {
  if (location.locked) return "var(--color-error)";
  if (location.booking.open) return "var(--color-primary)";
  if (location.booking.reason === "restaurant_off" || location.booking.reason === "setup") {
    return "var(--color-outline-variant)";
  }
  return "var(--color-status-pending)";
}

function statusSentence(location: OrganisationLocation): string {
  const s = location.today.byStatus;
  const active = [
    s.confirmed > 0 ? `${num(s.confirmed)} bestätigt` : null,
    s.pending > 0 ? `${num(s.pending)} angefragt` : null,
    s.seated > 0 ? `${num(s.seated)} am Tisch` : null,
    s.completed > 0 ? `${num(s.completed)} abgeschlossen` : null,
  ].filter(Boolean);
  const out = [
    s.cancelled > 0 ? `${num(s.cancelled)} storniert` : null,
    s.noShow > 0 ? `${num(s.noShow)} nicht erschienen` : null,
  ].filter(Boolean);
  const first = active.length > 0 ? `${active.join(", ")}.` : "Heute keine Reservierungen.";
  return out.length > 0 ? `${first} Nicht mitgezählt: ${out.join(", ")}.` : first;
}

// ── Switching into a restaurant ───────────────────────────────────

function useSwitch() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function open(restaurantId: string, target: string, key: string) {
    setBusy(key);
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
      window.location.assign(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das Restaurant konnte nicht geöffnet werden.");
      setBusy(null);
    }
  }

  return { busy, error, open };
}

// ── Pieces ────────────────────────────────────────────────────────

function Figure({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col-reverse gap-1.5">
      <dt className="text-xs text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="font-display text-[1.75rem] font-semibold leading-none text-[var(--color-on-surface)]">
        {num(value)}
      </dd>
    </div>
  );
}

function Location({
  location,
  busy,
  onOpen,
  onArchived,
}: {
  location: OrganisationLocation;
  busy: string | null;
  onOpen: () => void;
  /** Set for people who may archive the restaurant. */
  onArchived?: (outcome: ArchiveOutcome) => void;
}) {
  return (
    <article
      data-testid="org-location"
      data-slug={location.slug}
      className="border-l-[3px] pl-4 sm:pl-5"
      style={{ borderColor: accentOf(location) }}
    >
      <h3 className="font-display text-lg font-semibold leading-snug text-[var(--color-on-surface)] break-words">
        {location.name}
      </h3>
      <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)] break-words">
        {location.city ? `${location.city}, ` : ""}
        {location.slug}.platzeo.de
      </p>

      <dl className="mt-5 grid grid-cols-3 gap-x-4">
        <Figure value={location.today.reservations} label="Reservierungen" />
        <Figure value={location.today.covers} label="Gäste" />
        <Figure value={location.openRequests} label="Offene Anfragen, ab heute" />
      </dl>

      <p className="mt-4 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        {statusSentence(location)}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--color-on-surface)]">
        {bookingText(location)}
      </p>

      {location.locked ? (
        <p className="mt-4 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          Auch der Zugang zum Restaurant ist gesperrt. Die Daten sind unverändert vorhanden. Fragen
          dazu beantwortet{" "}
          <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] hover:underline">
            {SUPPORT_MAIL}
          </a>
          .
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={onOpen}
            aria-label={`Restaurant öffnen: ${location.name}`}
          >
            {busy === location.id ? "Wird geöffnet …" : "Restaurant öffnen"}
          </Button>
          {onArchived && (
            <ArchiveAction restaurant={location} disabled={busy !== null} onDone={onArchived} />
          )}
        </div>
      )}
    </article>
  );
}

/**
 * Guests per location today as horizontal bars. One series, so one colour and
 * no legend; every value is written at the tip and again in the columns above.
 */
function CoversChart({ locations }: { locations: OrganisationLocation[] }) {
  const max = Math.max(...locations.map((l) => l.today.covers), 1);
  return (
    <figure className="mt-10 sm:mt-12 max-w-3xl">
      <figcaption className="text-sm font-medium text-[var(--color-on-surface)]">
        Gäste heute im Vergleich
      </figcaption>
      <ul className="mt-4 space-y-3">
        {locations.map((l) => {
          const share = l.today.covers / max;
          return (
            <li
              key={l.id}
              className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:items-center sm:gap-4"
            >
              <span className="text-sm text-[var(--color-on-surface-variant)] sm:truncate">{l.name}</span>
              <span className="flex items-center gap-2 border-l border-[var(--color-outline-variant)]">
                {l.today.covers > 0 && (
                  <svg
                    role="img"
                    aria-label={`${l.name}: ${count(l.today.covers, "Gast", "Gäste")}`}
                    height="14"
                    style={{ width: `calc((100% - 3rem) * ${share})`, minWidth: 6 }}
                    className="flex-shrink-0"
                  >
                    <title>
                      {`${l.name}: ${count(l.today.covers, "Gast", "Gäste")} in ${count(l.today.reservations, "Reservierung", "Reservierungen")}`}
                    </title>
                    {/* Rounded at the data end, square at the baseline. */}
                    <rect width="100%" height="14" rx="4" fill="var(--color-primary)" />
                    <rect width="4" height="14" fill="var(--color-primary)" />
                  </svg>
                )}
                <span
                  className={`text-sm font-medium tabular-nums text-[var(--color-on-surface)] ${l.today.covers > 0 ? "" : "pl-2"}`}
                >
                  {num(l.today.covers)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

/** Quota used against the limit. The sentence next to it says the same. */
function QuotaMeter({ usage }: { usage: OrganisationBilling["usage"] }) {
  const quota = usage.quota ?? 0;
  const share = quota > 0 ? Math.min(1, usage.used / quota) : 0;
  const fill =
    usage.phase === "stopped"
      ? "var(--color-error)"
      : usage.phase !== "plan" || share >= QUOTA_WARNING_SHARE
        ? "var(--color-status-pending)"
        : "var(--color-primary)";
  return (
    <svg
      role="img"
      aria-label={`${num(usage.used)} von ${num(quota)} Online-Reservierungen genutzt`}
      width="100%"
      height="10"
      className="block max-w-md"
    >
      <rect width="100%" height="10" rx="5" fill="var(--color-primary)" fillOpacity="0.12" />
      {usage.used > 0 && (
        <rect width={`${Math.max(share * 100, 2)}%`} height="10" rx="5" fill={fill} />
      )}
    </svg>
  );
}

function quotaSentences(billing: OrganisationBilling, several: boolean): string[] {
  const u = billing.usage;
  const month = u.periodLabel;
  const reset = resetDay(u.resetAt);
  const counted = `${count(u.countedThisMonth, "Online-Reservierung", "Online-Reservierungen")} im ${month}.`;

  if (!u.metered) {
    const why = billing.exempt
      ? "Für Ihre Organisation gilt kein Monatslimit."
      : billing.status === "trialing"
        ? "In der Testphase gilt kein Monatslimit."
        : billing.status === "paused" || billing.status === "cancelled"
          ? "Die Online-Buchung ist pausiert, es wird nichts gezählt."
          : `Der Tarif ${billing.plan.name} hat kein Monatslimit.`;
    const lines = [why, counted];
    if (u.packCredits > 0) {
      lines.push(`Zusatzguthaben: ${count(u.packCredits, "Reservierung", "Reservierungen")}. Es verfällt nicht.`);
    }
    return lines;
  }

  const lines = [
    `${num(u.used)} von ${num(u.quota ?? 0)} Online-Reservierungen im ${month} genutzt${several ? ", gezählt über alle Standorte" : ""}.`,
  ];
  if (u.phase === "plan") {
    lines.push(`Noch ${num(u.planLeft)} frei. Das Kontingent beginnt am ${reset} neu.`);
    if (u.packCredits > 0) {
      lines.push(`Zusatzguthaben: ${count(u.packCredits, "Reservierung", "Reservierungen")}. Es verfällt nicht.`);
    }
  } else if (u.phase === "pack") {
    lines.push(
      `Das Kontingent ist aufgebraucht. Weitere Buchungen gehen vom Zusatzguthaben ab: noch ${count(u.packCredits, "Reservierung", "Reservierungen")}${u.packUsed > 0 ? `, ${num(u.packUsed)} in diesem Monat verbraucht` : ""}.`,
    );
    lines.push(`Das Kontingent beginnt am ${reset} neu.`);
  } else if (u.phase === "over") {
    lines.push("Das Kontingent ist aufgebraucht, Ihre Gäste können trotzdem weiter online reservieren.");
    if (u.monthsOver > 0 && u.used > (u.quota ?? 0)) {
      lines.push("Es reicht den zweiten Monat in Folge nicht: Im nächsten Monat schließt die Online-Buchung am Limit.");
    }
  } else if (u.phase === "grace") {
    lines.push(
      `Das Kontingent reicht seit mehr als zwei Monaten nicht: Noch ${count(u.graceLeft, "Online-Reservierung", "Online-Reservierungen")}, dann ist die Online-Buchung${several ? " für alle Standorte" : ""} bis zum ${reset} geschlossen.`,
    );
  } else {
    lines.push(
      `Das Kontingent reicht seit mehr als zwei Monaten nicht: Die Online-Buchung ist${several ? " für alle Standorte" : ""} bis zum ${reset} geschlossen.`,
    );
    lines.push("Mit einem Reservierungspaket oder einem höheren Tarif öffnet sie sofort wieder.");
  }
  return lines;
}

function restaurantsSentence(billing: OrganisationBilling): string {
  const { count: n, limit, overLimit } = billing.restaurants;
  if (limit == null) return `${count(n, "Restaurant", "Restaurants")}, ohne Begrenzung.`;
  const base = `${num(n)} von ${num(limit)} ${limit === 1 ? "Restaurant" : "Restaurants"} des Tarifs genutzt.`;
  if (overLimit > 0) {
    return `${base} ${overLimit === 1 ? "Ein Restaurant ist" : `${num(overLimit)} Restaurants sind`} deshalb offline und ${overLimit === 1 ? "kommt" : "kommen"} mit einem höheren Tarif zurück.`;
  }
  return base;
}

function Plan({
  billing,
  several,
  target,
  busy,
  onOpen,
}: {
  billing: OrganisationBilling;
  several: boolean;
  /** Restaurant the billing page is opened in; null when there is none. */
  target: { id: string } | null;
  busy: string | null;
  onOpen: () => void;
}) {
  return (
    <section aria-labelledby="org-plan-heading" data-testid="org-plan">
      <h2
        id="org-plan-heading"
        className="font-display text-base font-semibold text-[var(--color-on-surface)]"
      >
        Tarif und Kontingent
      </h2>

      <div className="mt-5 grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-2">
        <div>
          <p className="font-display text-[1.75rem] font-semibold leading-none text-[var(--color-on-surface)]">
            {billing.plan.name}
          </p>
          <p className="mt-3 text-sm font-medium text-[var(--color-on-surface)]">{billing.label}</p>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
            {billing.detail}
          </p>
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
            {restaurantsSentence(billing)}
          </p>
        </div>

        <div>
          {billing.usage.metered && (
            <div className="mb-3">
              <QuotaMeter usage={billing.usage} />
            </div>
          )}
          {quotaSentences(billing, several).map((line, i) => (
            <p
              key={line}
              className={
                i === 0
                  ? "max-w-prose text-sm font-medium leading-relaxed text-[var(--color-on-surface)]"
                  : "mt-1 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]"
              }
            >
              {line}
            </p>
          ))}
        </div>
      </div>

      {target ? (
        <Button
          variant="secondary"
          className="mt-6"
          disabled={busy !== null}
          onClick={onOpen}
        >
          {busy === "billing" ? "Wird geöffnet …" : "Abrechnung öffnen"}
        </Button>
      ) : (
        <p className="mt-6 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          Die Abrechnung öffnet sich in einem Restaurant. Sobald eines angelegt und zugänglich ist,
          erreichen Sie sie von hier.
        </p>
      )}
    </section>
  );
}

function Person({ member }: { member: OrganisationStaffMember }) {
  const name = `${member.firstName} ${member.lastName}`.trim() || member.email;
  return (
    <>
      <span className="block text-sm font-medium text-[var(--color-on-surface)] break-words">{name}</span>
      <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{member.email}</span>
      {member.pendingInvite && (
        <span className="mt-0.5 block text-xs text-[var(--color-status-pending)]">
          Einladung noch nicht angenommen
        </span>
      )}
    </>
  );
}

function Team({
  staff,
  locations,
}: {
  staff: OrganisationStaffMember[];
  locations: OrganisationLocation[];
}) {
  const nameOf = new Map(locations.map((l) => [l.id, l.name]));
  // The matrix needs room for one column per location; beyond four, or with
  // a single location, the list reads better at every width.
  const matrix = locations.length >= 2 && locations.length <= 4;

  return (
    <section aria-labelledby="org-team-heading" data-testid="org-team">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2
          id="org-team-heading"
          className="font-display text-base font-semibold text-[var(--color-on-surface)]"
        >
          Team
        </h2>
        <Link href="/platform/users" className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline">
          Nutzer verwalten
        </Link>
      </div>
      <p className="mt-1 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        {locations.length > 1
          ? "Wer an welchem Standort welche Rolle hat."
          : "Wer in Ihrer Organisation welche Rolle hat."}
      </p>

      {staff.length === 0 ? (
        <p className="mt-5 text-sm text-[var(--color-on-surface-variant)]">Noch niemand im Team.</p>
      ) : (
        <>
          {matrix && (
            <table className="mt-5 hidden w-full table-fixed border-separate border-spacing-0 text-left lg:table">
              <thead>
                <tr>
                  <th scope="col" className="w-[30%] px-3 pb-2 text-xs font-medium text-[var(--color-on-surface-variant)]">
                    Person
                  </th>
                  {locations.map((l) => (
                    <th
                      key={l.id}
                      scope="col"
                      className="px-3 pb-2 align-bottom text-xs font-medium text-[var(--color-on-surface-variant)]"
                    >
                      {l.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {staff.map((member, i) => {
                  const roleAt = new Map(member.memberships.map((m) => [m.restaurantId, m.roleLabel]));
                  const stripe = i % 2 === 0 ? "bg-[var(--color-surface-container-low)]" : "";
                  return (
                    <tr key={member.userId}>
                      <th scope="row" className={`rounded-l-md px-3 py-3 align-top font-normal ${stripe}`}>
                        <Person member={member} />
                      </th>
                      {member.organisationWide ? (
                        <td
                          colSpan={locations.length}
                          className={`rounded-r-md px-3 py-3 align-top text-sm text-[var(--color-on-surface)] ${stripe}`}
                        >
                          {member.organisationRoleLabel}, alle Standorte
                        </td>
                      ) : (
                        locations.map((l, col) => (
                          <td
                            key={l.id}
                            className={`px-3 py-3 align-top text-sm ${col === locations.length - 1 ? "rounded-r-md" : ""} ${stripe}`}
                          >
                            {roleAt.has(l.id) ? (
                              <span className="text-[var(--color-on-surface)]">{roleAt.get(l.id)}</span>
                            ) : (
                              <span className="text-[var(--color-outline)]" aria-label="keine Rolle">
                                –
                              </span>
                            )}
                          </td>
                        ))
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <ul className={`mt-5 ${matrix ? "lg:hidden" : ""}`}>
            {staff.map((member, i) => (
              <li
                key={member.userId}
                className={`grid grid-cols-1 gap-x-8 gap-y-1.5 rounded-md px-3 py-3 sm:grid-cols-2 ${i % 2 === 0 ? "bg-[var(--color-surface-container-low)]" : ""}`}
              >
                <div className="min-w-0">
                  <Person member={member} />
                </div>
                <div className="min-w-0 text-sm text-[var(--color-on-surface)]">
                  {member.organisationWide ? (
                    <p>
                      {member.organisationRoleLabel}
                      {locations.length > 1 ? ", alle Standorte" : ""}
                    </p>
                  ) : (
                    member.memberships.map((m) => (
                      <p key={m.restaurantId} className="break-words">
                        {locations.length > 1 && (
                          <span className="text-[var(--color-on-surface-variant)]">
                            {nameOf.get(m.restaurantId)}:{" "}
                          </span>
                        )}
                        {m.roleLabel}
                      </p>
                    ))
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Shell({ subtitle, children }: { subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="flex-1 flex flex-col">
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Übersicht</h1>
        {subtitle && (
          <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)] break-words">{subtitle}</p>
        )}
      </header>
      {children}
    </div>
  );
}

/** Landing page of the platform area for an organisation owner. */
export function OrganisationOverview() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const { busy, error: switchError, open } = useSwitch();
  // Organisation owners add restaurants themselves (decision B19).
  // Whoever may add a restaurant may also archive and restore one: all three
  // change how many places of the plan are taken.
  const mayAdd = useAccess().canAccount("org.restaurants.create");
  // What archiving or restoring just did, above the locations until it is
  // closed. It brings itself into view (ArchiveNotice).
  const [done, setDone] = useState<ArchiveOutcome | null>(null);

  const load = useCallback(async (isCancelled: () => boolean = () => false) => {
    try {
      const res = await fetch("/api/platform/my-organisation", { credentials: "include", cache: "no-store" });
      if (isCancelled()) return;
      if (res.status === 403 || res.status === 404) {
        setState({ kind: "no-organisation" });
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Die Übersicht konnte nicht geladen werden.");
      }
      const data = (await res.json()) as OrganisationOverviewData;
      if (!isCancelled()) setState({ kind: "ready", data });
    } catch (err) {
      if (!isCancelled()) {
        setState({
          kind: "error",
          message: err instanceof Error ? err.message : "Die Übersicht konnte nicht geladen werden.",
        });
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await load(() => cancelled);
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  /** After archiving or restoring: say it and read the overview again. */
  async function changed(outcome: ArchiveOutcome | string) {
    setDone(typeof outcome === "string" ? { text: outcome, unreached: [], unreachedTotal: 0 } : outcome);
    await load();
  }

  if (state.kind === "loading") {
    return (
      <Shell>
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" aria-label="Wird geladen" />
        </div>
      </Shell>
    );
  }

  if (state.kind === "error") {
    return (
      <Shell>
        <div className="flex-1 flex items-center justify-center px-6">
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {state.message}
          </p>
        </div>
      </Shell>
    );
  }

  if (state.kind === "no-organisation") {
    return (
      <Shell>
        <main className="flex-1 px-4 sm:px-8 py-10 sm:py-16">
          <div className="max-w-lg">
            <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
              Ihr Konto gehört zu keiner Organisation
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
              Diese Übersicht zeigt die Restaurants einer Organisation. Ihrem Konto ist noch keine
              zugeordnet. Bitte wenden Sie sich an{" "}
              <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] hover:underline">
                {SUPPORT_MAIL}
              </a>
              , damit wir das für Sie einrichten.
            </p>
            <Link
              href="/platform/settings"
              className="mt-8 inline-flex h-10 pointer-coarse:h-11 items-center rounded-md bg-[var(--color-surface-container-high)] px-4 text-sm font-medium text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]"
            >
              Zu den Einstellungen
            </Link>
          </div>
        </main>
      </Shell>
    );
  }

  const { data } = state;
  const { locations, billing, staff } = data;
  const archived = data.archived ?? [];
  // The billing page lives in the restaurant admin: open it in the oldest
  // restaurant that is not locked. With every restaurant archived it opens
  // in an archived one, where the subscription can still be managed.
  const billingTarget: { id: string } | null =
    locations.find((l) => !l.locked) ?? (mayAdd ? (archived[0] ?? null) : null);
  const several = locations.length > 1;

  return (
    <Shell subtitle={`${data.organisation.name} · ${longDate(data.today)}`}>
      <main className="flex-1 px-4 sm:px-8 py-8 sm:py-10 flex flex-col gap-12 sm:gap-16">
        <section aria-labelledby="org-locations-heading" data-testid="org-locations">
          {done && <ArchiveNotice outcome={done} onDismiss={() => setDone(null)} />}
          {locations.length === 0 && archived.length > 0 ? (
            <div className="max-w-lg">
              <h2
                id="org-locations-heading"
                className="font-display text-2xl font-semibold text-[var(--color-on-surface)]"
              >
                Kein aktives Restaurant
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                {archived.length === 1
                  ? "Das Restaurant Ihrer Organisation ist archiviert."
                  : "Alle Restaurants Ihrer Organisation sind archiviert."}{" "}
                {mayAdd
                  ? "Stellen Sie eines wieder her, oder legen Sie ein neues an."
                  : "Wiederherstellen kann sie die Inhaberin oder der Inhaber der Organisation."}
              </p>
              {mayAdd && (
                <Link
                  href={ADD_RESTAURANT_PATH}
                  className="mt-6 inline-flex h-10 pointer-coarse:h-11 items-center rounded-[6px] bg-[var(--color-surface-container-high)] px-5 text-sm font-medium text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]"
                >
                  Restaurant anlegen
                </Link>
              )}
            </div>
          ) : locations.length === 0 ? (
            <div className="max-w-lg">
              <h2
                id="org-locations-heading"
                className="font-display text-2xl font-semibold text-[var(--color-on-surface)]"
              >
                Noch kein Restaurant
              </h2>
              {mayAdd ? (
                <>
                  <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                    In Ihrer Organisation ist noch kein Restaurant angelegt. Legen Sie das erste an,
                    danach sehen Sie hier Reservierungen, Gäste und offene Anfragen des Tages.
                  </p>
                  <Link
                    href={ADD_RESTAURANT_PATH}
                    className={buttonClass("primary", "md", "mt-6")}
                  >
                    Restaurant anlegen
                  </Link>
                </>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                  In Ihrer Organisation ist noch kein Restaurant angelegt. Schreiben Sie an{" "}
                  <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] hover:underline">
                    {SUPPORT_MAIL}
                  </a>
                  , wir richten es für Sie ein. Danach sehen Sie hier Reservierungen, Gäste und offene
                  Anfragen des Tages.
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h2
                  id="org-locations-heading"
                  className="font-display text-base font-semibold text-[var(--color-on-surface)]"
                >
                  {several ? "Standorte heute" : "Ihr Restaurant heute"}
                </h2>
                {mayAdd && (
                  <Link href={ADD_RESTAURANT_PATH} className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline">
                    Restaurant hinzufügen
                  </Link>
                )}
              </div>
              <div
                className={
                  several
                    ? `mt-6 grid grid-cols-1 gap-x-10 gap-y-12 lg:grid-cols-2 ${locations.length > 2 ? "xl:grid-cols-3" : ""}`
                    : "mt-6 max-w-xl"
                }
              >
                {locations.map((l) => (
                  <Location
                    key={l.id}
                    location={l}
                    busy={busy}
                    onOpen={() => open(l.id, "/admin/dashboard", l.id)}
                    onArchived={mayAdd ? changed : undefined}
                  />
                ))}
              </div>
              {several && locations.some((l) => l.today.covers > 0) && (
                <CoversChart locations={locations} />
              )}
            </>
          )}
          {switchError && (
            <p role="alert" className="mt-6 text-sm text-[var(--color-error)]">
              {switchError}
            </p>
          )}
        </section>

        <ArchivedRestaurants
          archived={archived}
          mayRestore={mayAdd}
          busy={busy}
          onView={(id) => open(id, "/admin/dashboard", id)}
          onRestored={changed}
          onBilling={billingTarget ? () => open(billingTarget.id, "/admin/billing", "billing") : null}
        />

        <Plan
          billing={billing}
          several={several}
          target={billingTarget}
          busy={busy}
          onOpen={() => billingTarget && open(billingTarget.id, "/admin/billing", "billing")}
        />

        {staff && <Team staff={staff} locations={locations} />}
      </main>
    </Shell>
  );
}
