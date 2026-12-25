"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOUNDING_PARTNER_DISCOUNT, isPlanId, planName } from "@/lib/billing/plans";
import type { PlatformBilling, PlatformOrganisation } from "@/lib/platform/overview";
import { FailedEventItem, OrganisationDetail } from "@/components/platform/billing/organisation-detail";
import {
  fmtDate,
  fmtDateTime,
  fmtEur,
  nextDateText,
  platformRequest,
  plural,
  statusDot,
  statusText,
} from "@/components/platform/format";
import { Cell, Row, Rows } from "@/components/platform/rows";

type Filter = "all" | "paying" | "trialing" | "past_due" | "stopped" | "exempt";

const FILTERS: { id: Filter; label: string; test: (org: PlatformOrganisation) => boolean }[] = [
  { id: "all", label: "Alle", test: () => true },
  { id: "paying", label: "Zahlend", test: (o) => o.paying },
  { id: "trialing", label: "Testphase", test: (o) => !o.exempt && o.status === "trialing" },
  { id: "past_due", label: "Zahlung offen", test: (o) => !o.exempt && o.status === "past_due" },
  {
    id: "stopped",
    label: "Pausiert oder gekündigt",
    test: (o) => !o.exempt && (o.status === "paused" || o.status === "cancelled"),
  },
  { id: "exempt", label: "Freigestellt", test: (o) => o.exempt },
];

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

export default function BillingPage() {
  // useSearchParams needs a Suspense boundary around it.
  return (
    <Suspense>
      <Billing />
    </Suspense>
  );
}

function Billing() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<PlatformBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(params.get("org"));
  const scrolled = useRef(false);

  const filterParam = params.get("filter");
  const filter: Filter = FILTERS.some((f) => f.id === filterParam) ? (filterParam as Filter) : "all";
  const planParam = params.get("plan");
  const plan = isPlanId(planParam) ? planParam : null;

  const load = useCallback(async () => {
    try {
      setData(await platformRequest<PlatformBilling>("/api/platform/billing"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Daten konnten nicht geladen werden.");
    }
  }, []);

  useEffect(() => {
    // Initial load; `load` only sets state after the request has answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A link from the overview names an organisation: open it and scroll to it once.
  useEffect(() => {
    if (!data || scrolled.current) return;
    scrolled.current = true;
    const target = params.get("org");
    if (target) document.getElementById(`org-${target}`)?.scrollIntoView({ block: "start" });
    else if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [data, params]);

  const setFilter = (next: Filter) => {
    const query = new URLSearchParams(params.toString());
    if (next === "all") query.delete("filter");
    else query.set("filter", next);
    query.delete("plan");
    query.delete("org");
    const text = query.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  // A link from the overview can narrow the list to one plan; this takes
  // that part of the filter away again.
  const clearPlan = () => {
    const query = new URLSearchParams(params.toString());
    query.delete("plan");
    const text = query.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  const onChanged = useCallback(
    (message: string) => {
      setNotice(message || null);
      void load();
    },
    [load],
  );

  const shown = useMemo(() => {
    if (!data) return [];
    const test = FILTERS.find((f) => f.id === filter)!.test;
    return data.organisations.filter(
      // An organisation opened from a link stays visible whatever the filter says.
      (org) => org.id === params.get("org") || (test(org) && (!plan || org.plan.id === plan)),
    );
  }, [data, filter, plan, params]);

  return (
    <div className="flex-1 flex flex-col">
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Billing</h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          {data
            ? `Abonnements der Organisationen · Stand ${fmtDateTime(data.generatedAt)}`
            : "Abonnements der Organisationen"}
        </p>
      </header>

      {error && !data ? (
        <div className="flex-1 flex items-center justify-center px-4">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      ) : !data ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      ) : (
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
          <div className="max-w-[1240px] space-y-8 sm:space-y-10">
            <section aria-labelledby="mrr-title">
              <h2 id="mrr-title" className="text-xs text-[var(--color-on-surface-variant)]">
                Monatlich wiederkehrender Umsatz (MRR)
              </h2>
              <p className="mt-1 font-display text-4xl sm:text-5xl font-semibold text-[var(--color-on-surface)]">
                {fmtEur(data.mrr.cents)}
              </p>
              <p className="mt-2 text-sm text-[var(--color-on-surface-variant)] max-w-[72ch]">
                {data.mrr.subscriptions === 0
                  ? "Noch kein laufendes Abonnement."
                  : `${plural(data.mrr.subscriptions, "zahlendes Abonnement", "zahlende Abonnements")}: ${data.mrr.byPlan
                      .filter((p) => p.subscriptions > 0)
                      .map(
                        (p) =>
                          `${p.subscriptions} × ${p.name} zu ${fmtEur(p.priceCents)}${
                            p.foundingPartners > 0
                              ? ` (davon ${p.foundingPartners} als Gründungspartner ${FOUNDING_PARTNER_DISCOUNT} günstiger)`
                              : ""
                          }`,
                      )
                      .join(", ")}${
                      data.mrr.addonSubscriptions > 0
                        ? `, dazu ${data.mrr.addonSubscriptions} × Treueprogramm (${fmtEur(data.mrr.addonCents)})`
                        : ""
                    }.`}{" "}
                Gezählt werden Organisationen mit laufendem Abonnement, die aktiv sind oder deren Zahlung offen
                ist. Testphasen, freigestellte, pausierte und gekündigte Organisationen zählen nicht.
                Reservierungspakete sind Einmalumsätze und nicht enthalten.
              </p>
            </section>

            {notice && (
              <p role="status" className="text-sm text-[var(--color-primary)]">
                {notice}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-[var(--color-error)]">
                {error}
              </p>
            )}

            <section aria-labelledby="orgs-title" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <h2 id="orgs-title" className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  Organisationen{" "}
                  <span className="font-sans text-sm font-normal text-[var(--color-on-surface-variant)]">
                    {shown.length === data.organisations.length
                      ? data.organisations.length
                      : `${shown.length} von ${data.organisations.length}`}
                  </span>
                </h2>
                <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                  Anzeigen
                  <select
                    value={filter}
                    onChange={(e) => setFilter(e.target.value as Filter)}
                    className="input-underline pointer-coarse:min-h-11 py-1.5 pr-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent cursor-pointer"
                  >
                    {FILTERS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label} ({data.organisations.filter((o) => f.test(o) && (!plan || o.plan.id === plan)).length})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {plan && (
                <p className="text-sm text-[var(--color-on-surface-variant)]" data-testid="plan-filter">
                  Nur Organisationen im Tarif {planName(plan)}.{" "}
                  <button type="button" onClick={clearPlan} className={`${linkClass} cursor-pointer min-h-11 sm:pointer-fine:min-h-0`}>
                    Alle Tarife anzeigen
                  </button>
                </p>
              )}

              {data.organisations.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[60ch]">
                  Noch keine Organisation. Sobald sich ein Restaurant registriert oder Sie eines anlegen, steht
                  es hier mit Tarif, Status und nächster Abbuchung.
                </p>
              ) : shown.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Keine Organisation passt zu dieser Auswahl.
                </p>
              ) : (
                <Rows
                  wide="xl"
                  label="Organisationen"
                  columns="minmax(0,1.3fr) 5rem minmax(0,1.1fr) minmax(0,1.6fr) minmax(0,1fr) 5.5rem 5.5rem 4.5rem 5.5rem"
                  head={[
                    "Organisation",
                    "Tarif",
                    "Status",
                    "Nächste Abbuchung oder Ende",
                    "Treueprogramm",
                    "Guthaben",
                    "Restaurants",
                    "MRR",
                    "",
                  ]}
                >
                  {shown.map((org) => (
                    <OrganisationRow
                      key={org.id}
                      org={org}
                      open={open === org.id}
                      onToggle={() => setOpen(open === org.id ? null : org.id)}
                      periodLabel={data.periodLabel}
                      failed={data.failedEvents.filter((e) => e.orgId === org.id)}
                      onChanged={onChanged}
                    />
                  ))}
                </Rows>
              )}
            </section>

            <section id="stripe-ereignisse" aria-labelledby="events-title" className="scroll-mt-6 space-y-3">
              <h2 id="events-title" className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                Fehlgeschlagene Stripe-Ereignisse
              </h2>
              {data.failedEvents.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Alle Stripe-Ereignisse wurden verarbeitet.
                </p>
              ) : (
                <>
                  <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[72ch]">
                    {plural(data.failedEvents.length, "Ereignis konnte", "Ereignisse konnten")} nicht verarbeitet
                    werden. Der Stand der betroffenen Organisation kann deshalb von Stripe abweichen.
                  </p>
                  <ul className="space-y-4">
                    {data.failedEvents.map((event) => (
                      <FailedEventItem key={event.id} event={event} onChanged={onChanged} showOrganisation />
                    ))}
                  </ul>
                </>
              )}
            </section>

            {data.paymentDifferences && (
              <section aria-labelledby="payments-title" className="space-y-3">
                <h2 id="payments-title" className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  Zahlungen von Gästen
                </h2>
                {data.paymentDifferences.length === 0 ? (
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    Beim letzten Abgleich stimmten alle Zahlungen mit Stripe überein.
                  </p>
                ) : (
                  <ul className="space-y-4">
                    {data.paymentDifferences.map((d) => (
                      <li key={d.id} className="text-sm max-w-[72ch]">
                        <p className="text-[var(--color-error)]">{d.detail}</p>
                        <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                          {d.organisation ?? "Gelöschte Organisation"}, seit {fmtDateTime(String(d.firstSeenAt))}, {d.about} ({d.stripeAccount})
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <p className="text-sm">
              <Link href="/platform/overview" className={cn(linkClass, "inline-flex items-center pointer-coarse:min-h-11")}>
                Zur Übersicht mit Testphasen, Abgängen und Nutzung
              </Link>
            </p>
          </div>
        </main>
      )}
    </div>
  );
}

function OrganisationRow({
  org,
  open,
  onToggle,
  periodLabel,
  failed,
  onChanged,
}: {
  org: PlatformOrganisation;
  open: boolean;
  onToggle: () => void;
  periodLabel: string;
  failed: PlatformBilling["failedEvents"];
  onChanged: (message: string) => void;
}) {
  const over = org.restaurantLimit != null && org.restaurantCount > org.restaurantLimit;
  return (
    <Row id={`org-${org.id}`} className="scroll-mt-6">
      <Cell className="font-medium break-words">
        {org.name}
        {failed.length > 0 && (
          <span className="block text-xs font-normal text-[var(--color-error)]">
            {plural(failed.length, "Stripe-Ereignis", "Stripe-Ereignisse")} fehlgeschlagen
          </span>
        )}
      </Cell>
      <Cell label="Tarif">
        {org.plan.name}
        {org.pendingPlan && (
          <span className="block text-xs text-[var(--color-on-surface-variant)]">
            ab {fmtDate(org.pendingPlan.from)} {org.pendingPlan.name}
          </span>
        )}
      </Cell>
      <Cell label="Status">
        <span className={cn("inline-block w-2 h-2 rounded-full mr-2 align-middle", statusDot(org))} aria-hidden />
        {statusText(org)}
      </Cell>
      <Cell>{nextDateText(org.next)}</Cell>
      <Cell label="Treueprogramm">
        {org.addon.booked
          ? org.addon.endsAt
            ? `gebucht bis ${fmtDate(org.addon.endsAt)}`
            : "gebucht"
          : org.addon.endedAt
            ? `beendet am ${fmtDate(org.addon.endedAt)}`
            : org.exempt || org.status === "trialing"
              ? "inklusive"
              : "nicht gebucht"}
      </Cell>
      <Cell label="Paketguthaben" className="tabular-nums">
        {org.packCredits}
      </Cell>
      <Cell label="Restaurants" className={cn("tabular-nums", over && "text-[var(--color-error)]")}>
        {org.restaurantLimit == null ? `${org.restaurantCount}` : `${org.restaurantCount} von ${org.restaurantLimit}`}
        {over && <span className="block text-xs">über dem Limit</span>}
      </Cell>
      <Cell label="MRR" className="tabular-nums">
        {org.paying ? fmtEur(org.mrrCents) : "–"}
      </Cell>
      <Cell>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={`org-detail-${org.id}`}
          aria-label={`Details zu ${org.name}`}
          className="inline-flex min-h-11 sm:pointer-fine:min-h-0 items-center gap-1 text-sm text-[var(--color-primary)] hover:underline underline-offset-2 cursor-pointer"
        >
          Details
          <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", open && "rotate-180")} />
        </button>
      </Cell>
      {open && (
        <div id={`org-detail-${org.id}`} className="col-span-full w-full pt-4 pb-2">
          <OrganisationDetail org={org} periodLabel={periodLabel} failedEvents={failed} onChanged={onChanged} />
        </div>
      )}
    </Row>
  );
}
