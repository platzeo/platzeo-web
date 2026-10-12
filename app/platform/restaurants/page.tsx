"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import type { RestaurantFilter, RestaurantPage, RestaurantSummary } from "@/lib/platform/restaurants";
import {
  gateReasonText,
  platformRequest,
  plural,
  restaurantStatusText,
} from "@/components/platform/format";
import { Cell, Row, Rows } from "@/components/platform/rows";

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

const FILTERS: { id: RestaurantFilter; label: string; count: (s: RestaurantSummary) => number }[] = [
  { id: "all", label: "Alle", count: (s) => s.total },
  { id: "open", label: "Online buchbar", count: (s) => s.open },
  { id: "closed", label: "Nicht online buchbar", count: (s) => s.closed },
  { id: "setup", label: "In Einrichtung", count: (s) => s.setup },
  { id: "locked", label: "Gesperrt", count: (s) => s.locked },
  { id: "archived", label: "Archiviert", count: (s) => s.archived },
];

const STATUS_DOT: Record<string, string> = {
  active: "bg-[var(--color-status-confirmed)]",
  trial: "bg-[var(--color-status-confirmed)]",
  setup: "bg-[var(--color-status-seated)]",
  suspended: "bg-[var(--color-status-no-show)]",
  archived: "bg-[var(--color-outline)]",
};

const num = (n: number) => n.toLocaleString("de-DE");

/** What the numbers above the list say, in one paragraph. */
function summarySentences(s: RestaurantSummary): string[] {
  if (s.total === 0) return [];
  const inService = s.total - s.archived;
  const first =
    s.open === inService
      ? `Bei ${inService === 1 ? "dem Restaurant" : `allen ${num(inService)} Restaurants`} können Gäste gerade online buchen.`
      : `Bei ${num(s.open)} von ${num(inService)} ${inService === 1 ? "Restaurant" : "Restaurants"} können Gäste gerade online buchen.`;
  const why = [
    s.setup > 0 ? `${num(s.setup)} in Einrichtung` : null,
    s.locked > 0 ? `${num(s.locked)} gesperrt` : null,
    s.closedByBilling > 0 ? `${num(s.closedByBilling)} wegen des Abonnements der Organisation` : null,
    s.switchedOff > 0 ? `${num(s.switchedOff)} vom Restaurant selbst abgeschaltet` : null,
  ].filter(Boolean);
  const out = [first];
  if (s.closed > 0 && why.length > 0) out.push(`Nicht buchbar: ${why.join(", ")}.`);
  if (s.archived > 0) out.push(`Dazu ${plural(s.archived, "archiviertes Restaurant", "archivierte Restaurants")}.`);
  out.push(
    `${plural(s.countedThisMonth, "Online-Reservierung", "Online-Reservierungen")} im ${s.periodLabel}, ${plural(s.reservations, "Reservierung", "Reservierungen")} insgesamt.`,
  );
  return out;
}

export default function PlatformRestaurantsPage() {
  // useSearchParams needs a Suspense boundary around it.
  return (
    <Suspense>
      <Restaurants />
    </Suspense>
  );
}

function Restaurants() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { canAccount } = useAccess();
  const mayCreate = canAccount("platform.restaurants.create");

  const query = params.get("q") ?? "";
  const filterParam = params.get("filter");
  const filter: RestaurantFilter = FILTERS.some((f) => f.id === filterParam) ? (filterParam as RestaurantFilter) : "all";
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [typed, setTyped] = useState(query);
  const [data, setData] = useState<RestaurantPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);

  /** Search, filter and page live in the address, so a result can be linked and reloaded. */
  function go(next: { q?: string; filter?: RestaurantFilter; page?: number }) {
    const search = new URLSearchParams(params.toString());
    const q = next.q ?? query;
    const f = next.filter ?? filter;
    // A new search or filter starts on its first page.
    const p = next.page ?? 1;
    if (q.trim()) search.set("q", q.trim());
    else search.delete("q");
    if (f === "all") search.delete("filter");
    else search.set("filter", f);
    if (p <= 1) search.delete("page");
    else search.set("page", String(p));
    const text = search.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  }

  // Typing searches after a short pause; Enter searches at once.
  useEffect(() => {
    if (typed.trim() === query.trim()) return;
    const timer = setTimeout(() => go({ q: typed }), 300);
    return () => clearTimeout(timer);
    // `go` reads the current address; only what was typed starts a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  useEffect(() => {
    const run = ++latest.current;
    const search = new URLSearchParams({ page: String(page), filter });
    if (query.trim()) search.set("q", query.trim());
    setLoading(true);
    platformRequest<RestaurantPage>(`/api/platform/restaurants?${search.toString()}`)
      .then((body) => {
        // An older answer must not replace a newer one.
        if (run !== latest.current) return;
        setData(body);
        setError(null);
      })
      .catch((err: Error) => {
        if (run === latest.current) setError(err.message);
      })
      .finally(() => {
        if (run === latest.current) setLoading(false);
      });
  }, [query, filter, page]);

  const summary = data?.summary ?? null;
  const searching = query.trim().length > 0 || filter !== "all";

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Restaurants</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {summary ? plural(summary.total, "Restaurant", "Restaurants") : "Alle Restaurants der Plattform"}
          </p>
        </div>
        {mayCreate && (
          <Link href="/platform/restaurants/new">
            <Button size="sm" variant="primary">
              <Plus className="w-3.5 h-3.5" />
              Restaurant erstellen
            </Button>
          </Link>
        )}
      </header>

      {error && !data ? (
        <div className="flex-1 flex items-center justify-center px-4">
          <p role="alert" className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      ) : !data || !summary ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      ) : (
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 min-w-0">
          <div className="max-w-[1240px] space-y-6 sm:space-y-8">
            {summary.total > 0 && (
              <p data-testid="restaurants-summary" className="text-sm leading-relaxed text-[var(--color-on-surface-variant)] max-w-[80ch]">
                {summarySentences(summary).join(" ")}{" "}
                <Link href="/platform/overview#restaurants" className={linkClass}>
                  Zustand aller Buchungsseiten in der Übersicht
                </Link>
              </p>
            )}

            <section aria-labelledby="restaurants-title" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <h2 id="restaurants-title" className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  {searching ? "Treffer" : "Alle Restaurants"}{" "}
                  <span className="font-sans text-sm font-normal text-[var(--color-on-surface-variant)]" data-testid="restaurants-count">
                    {searching ? `${num(data.total)} von ${num(summary.total)}` : num(summary.total)}
                  </span>
                </h2>
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3 w-full sm:w-auto">
                  <form
                    role="search"
                    className="relative w-full sm:w-72"
                    onSubmit={(e) => {
                      e.preventDefault();
                      go({ q: typed });
                    }}
                  >
                    <label htmlFor="restaurant-search" className="sr-only">
                      Restaurants suchen
                    </label>
                    <Search className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-outline)]" aria-hidden />
                    <input
                      id="restaurant-search"
                      type="search"
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      placeholder="Name, Adresse, Ort, Organisation"
                      autoComplete="off"
                      className="input-underline w-full min-h-11 sm:pointer-fine:min-h-0 py-2 pl-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent"
                    />
                  </form>
                  <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                    Anzeigen
                    <select
                      value={filter}
                      onChange={(e) => go({ filter: e.target.value as RestaurantFilter })}
                      className="input-underline min-h-11 sm:pointer-fine:min-h-0 py-1.5 pr-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent cursor-pointer"
                    >
                      {FILTERS.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label} ({num(f.count(summary))})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {summary.total === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[60ch]">
                  Noch kein Restaurant. Sobald sich eines registriert oder Sie eines anlegen, steht es hier.
                </p>
              ) : data.total === 0 ? (
                <p role="status" data-testid="restaurants-empty" className="text-sm text-[var(--color-on-surface-variant)]">
                  {query.trim()
                    ? `Kein Restaurant passt zu „${query.trim()}“${filter !== "all" ? " in dieser Auswahl" : ""}.`
                    : "Kein Restaurant in dieser Auswahl."}{" "}
                  <button
                    type="button"
                    className={`${linkClass} cursor-pointer`}
                    onClick={() => {
                      setTyped("");
                      go({ q: "", filter: "all" });
                    }}
                  >
                    Alle anzeigen
                  </button>
                </p>
              ) : (
                <div aria-busy={loading} className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                  <Rows
                    wide="xl"
                    label="Restaurants"
                    columns="minmax(0,1.5fr) minmax(0,0.8fr) minmax(0,1.2fr) 4.5rem minmax(0,1fr) minmax(0,1.5fr) 6.5rem"
                    head={["Restaurant", "Ort", "Organisation", "Tarif", "Status", "Online-Buchung", "Reservierungen"]}
                  >
                    {data.rows.map((r) => (
                      <Row key={r.id}>
                        <Cell className="break-words">
                          <Link href={`/platform/restaurants/${r.id}`} className={`${linkClass} font-medium`}>
                            {r.name}
                          </Link>
                          <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">
                            {r.slug}.platzeo.de
                          </span>
                        </Cell>
                        <Cell label="Ort" className="break-words">{r.city || "–"}</Cell>
                        <Cell label="Organisation" className="break-words">{r.orgName ?? "keine"}</Cell>
                        <Cell label="Tarif">{r.orgPlanName ?? "–"}</Cell>
                        <Cell label="Status">
                          <span
                            className={`inline-block w-2 h-2 rounded-full mr-2 align-middle ${STATUS_DOT[r.status] ?? "bg-[var(--color-outline)]"}`}
                            aria-hidden
                          />
                          {restaurantStatusText(r.status)}
                        </Cell>
                        <Cell label="Online-Buchung" className="break-words">
                          {r.booking.open ? (
                            // The page is on, but without a table or without
                            // opening hours guests find no free time on it
                            // (finding PF-06).
                            r.tableCount === 0 || !r.hasHours ? (
                              <>
                                offen
                                <span className="text-[var(--color-on-surface-variant)]">
                                  , aber nichts buchbar:{" "}
                                  {r.tableCount === 0 && !r.hasHours
                                    ? "kein Tisch angelegt, keine Öffnungszeiten"
                                    : r.tableCount === 0
                                      ? "kein Tisch angelegt"
                                      : "keine Öffnungszeiten"}
                                </span>
                              </>
                            ) : (
                              "offen"
                            )
                          ) : (
                            <>
                              geschlossen
                              {r.booking.reasons.length > 0 && (
                                <span className="text-[var(--color-on-surface-variant)]">
                                  : {r.booking.reasons.map((reason) => gateReasonText(reason, r.booking.pausedReason)).join(", ")}
                                </span>
                              )}
                            </>
                          )}
                        </Cell>
                        <Cell label="Reservierungen" className="tabular-nums">
                          {num(r.reservationCount)}
                          <span className="block text-xs text-[var(--color-on-surface-variant)]">
                            {num(r.countedThisMonth)} online im {summary.periodLabel}
                          </span>
                        </Cell>
                      </Row>
                    ))}
                  </Rows>
                </div>
              )}

              {data.pages > 1 && (
                <nav aria-label="Seiten" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <Button size="sm" variant="secondary" disabled={data.page <= 1} onClick={() => go({ page: data.page - 1 })}>
                    Zurück
                  </Button>
                  <span className="text-[var(--color-on-surface-variant)]" data-testid="restaurants-page">
                    Seite {data.page} von {data.pages}
                  </span>
                  <Button size="sm" variant="secondary" disabled={data.page >= data.pages} onClick={() => go({ page: data.page + 1 })}>
                    Weiter
                  </Button>
                </nav>
              )}
              {error && (
                <p role="alert" className="text-sm text-[var(--color-error)]">
                  {error}
                </p>
              )}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
