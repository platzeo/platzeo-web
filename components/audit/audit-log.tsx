"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ACTOR_VIA_LABELS, AUDIT_AREAS, type AuditArea } from "@/lib/events/catalogue";
import { fieldLabel, formatChangeValue } from "@/lib/events/labels";

/**
 * The audit log as a page body: filters, entries grouped by day, the diff of
 * an entry on demand, and "load older" paging. Used by /admin/activity (one
 * restaurant) and /platform/activity (everything, with a restaurant and
 * organisation filter).
 */

type Change = { field: string; from: unknown; to: unknown };

type Entry = {
  id: number;
  createdAt: string;
  area: string;
  action: string;
  actorKind: string;
  actorName: string;
  actorVia: string | null;
  summary: string;
  changes: Change[] | null;
  restaurantName?: string | null;
  organisationName?: string | null;
};

type Person = { id: string; name: string };
type Targets = {
  restaurants: { id: string; name: string; organisationId: string | null }[];
  organisations: { id: string; name: string }[];
};

type Filters = {
  q: string;
  area: string;
  person: string;
  from: string;
  to: string;
  restaurant: string;
  organisation: string;
};

const EMPTY: Filters = { q: "", area: "", person: "", from: "", to: "", restaurant: "", organisation: "" };

const TZ = "Europe/Berlin";
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

function dayHeading(iso: string, todayKey: string, yesterdayKey: string): string {
  const key = dayKeyFormat.format(new Date(iso));
  const label = dayFormat.format(new Date(iso));
  if (key === todayKey) return `Heute, ${label}`;
  if (key === yesterdayKey) return `Gestern, ${label}`;
  return label;
}

function actorLine(entry: Entry): string {
  const via = entry.actorVia ? ACTOR_VIA_LABELS[entry.actorVia] : undefined;
  switch (entry.actorKind) {
    case "device":
      return `Gerät ${entry.actorName}`;
    case "guest":
      return entry.actorName === "Gast" ? "Gast" : `Gast ${entry.actorName}`;
    case "user":
      return via ? `${entry.actorName} (${via})` : entry.actorName;
    default:
      return entry.actorName;
  }
}

const fieldClass =
  "input-underline w-full bg-transparent py-2 text-sm pointer-coarse:min-h-11 pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]";
const labelClass = "text-xs text-[var(--color-on-surface-variant)]";

export function AuditLog({ scope }: { scope: "restaurant" | "platform" }) {
  const endpoint = scope === "platform" ? "/api/platform/audit" : "/api/admin/audit";

  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [search, setSearch] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const requestNo = useRef(0);
  const askedExtras = useRef(false);

  const query = useCallback(
    (cursor: string | null) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (!value) continue;
        if ((key === "restaurant" || key === "organisation") && scope !== "platform") continue;
        params.set(key, value);
      }
      if (cursor) params.set("cursor", cursor);
      if (!askedExtras.current) params.set(scope === "platform" ? "targets" : "people", "1");
      return `${endpoint}?${params.toString()}`;
    },
    [endpoint, filters, scope],
  );

  // First page, again whenever a filter changes.
  useEffect(() => {
    const no = ++requestNo.current;
    setState("loading");
    fetch(query(null), { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<{
          entries: Entry[];
          nextCursor: string | null;
          people?: Person[];
          targets?: Targets;
        }>;
      })
      .then((data) => {
        if (no !== requestNo.current) return;
        askedExtras.current = true;
        setEntries(data.entries);
        setNextCursor(data.nextCursor);
        if (data.people) setPeople(data.people);
        if (data.targets) setTargets(data.targets);
        setOpen(new Set());
        setState("ready");
      })
      .catch(() => {
        if (no === requestNo.current) setState("error");
      });
  }, [query]);

  // The search field filters after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const res = await fetch(query(nextCursor), { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { entries: Entry[]; nextCursor: string | null };
      if (no !== requestNo.current) return;
      setEntries((current) => [...current, ...data.entries]);
      setNextCursor(data.nextCursor);
    } catch {
      setState("error");
    } finally {
      setLoadingMore(false);
    }
  };

  const set = (key: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((f) => ({ ...f, [key]: e.target.value }));

  const filtered = Object.values(filters).some(Boolean);
  const reset = () => {
    setSearch("");
    setFilters(EMPTY);
  };

  const groups = useMemo(() => {
    const now = new Date();
    const todayKey = dayKeyFormat.format(now);
    const yesterdayKey = dayKeyFormat.format(new Date(now.getTime() - 86_400_000));
    const out: { key: string; heading: string; entries: Entry[] }[] = [];
    for (const entry of entries) {
      const key = dayKeyFormat.format(new Date(entry.createdAt));
      const last = out[out.length - 1];
      if (last && last.key === key) last.entries.push(entry);
      else out.push({ key, heading: dayHeading(entry.createdAt, todayKey, yesterdayKey), entries: [entry] });
    }
    return out;
  }, [entries]);

  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const restaurantOptions = targets
    ? targets.restaurants.filter((r) => !filters.organisation || r.organisationId === filters.organisation)
    : [];

  return (
    <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-[60rem]">
        <form
          role="search"
          aria-label="Protokoll filtern"
          onSubmit={(e) => e.preventDefault()}
          className="space-y-4"
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-outline)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, Tisch oder Aktion suchen"
              aria-label="Im Protokoll suchen"
              className={cn(fieldClass, "pl-7")}
            />
          </div>

          <div className={cn("grid grid-cols-2 gap-x-6 gap-y-4", scope === "platform" ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
            {scope === "platform" && (
              <>
                <label className="max-lg:col-span-2 flex flex-col gap-1">
                  <span className={labelClass}>Organisation</span>
                  <select
                    value={filters.organisation}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, organisation: e.target.value, restaurant: "" }))
                    }
                    className={fieldClass}
                  >
                    <option value="">Alle Organisationen</option>
                    {targets?.organisations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className={labelClass}>Restaurant</span>
                  <select value={filters.restaurant} onChange={set("restaurant")} className={fieldClass}>
                    <option value="">Alle Restaurants</option>
                    {restaurantOptions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Bereich</span>
              <select value={filters.area} onChange={set("area")} className={fieldClass}>
                <option value="">Alle Bereiche</option>
                {(Object.keys(AUDIT_AREAS) as AuditArea[]).map((area) => (
                  <option key={area} value={area}>
                    {AUDIT_AREAS[area]}
                  </option>
                ))}
              </select>
            </label>
            {scope === "restaurant" && (
              <label className="flex flex-col gap-1">
                <span className={labelClass}>Person</span>
                <select value={filters.person} onChange={set("person")} className={fieldClass}>
                  <option value="">Alle Personen</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Von</span>
              <input
                type="date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={set("from")}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Bis</span>
              <input
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={set("to")}
                className={fieldClass}
              />
            </label>
          </div>

          {filtered && (
            <button
              type="button"
              onClick={reset}
              className="text-sm pointer-coarse:min-h-11 text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              Filter zurücksetzen
            </button>
          )}
        </form>

        <div className="mt-8" aria-live="polite" aria-busy={state === "loading"}>
          {state === "loading" && entries.length === 0 && (
            <p className="flex items-center gap-2 py-10 text-sm text-[var(--color-on-surface-variant)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Protokoll wird geladen
            </p>
          )}

          {state === "error" && (
            <p className="py-10 text-sm text-[var(--color-error)]">
              Das Protokoll konnte nicht geladen werden. Bitte laden Sie die Seite neu.
            </p>
          )}

          {state === "ready" && entries.length === 0 && (
            <div className="py-10 max-w-[46ch]">
              <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                {filtered ? "Keine Einträge für diese Auswahl" : "Noch keine Einträge"}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                {filtered
                  ? "Ändern Sie den Zeitraum oder setzen Sie die Filter zurück."
                  : "Sobald jemand eine Reservierung, eine Einstellung oder das Team ändert, steht es hier."}
              </p>
            </div>
          )}

          <div className={cn(state === "loading" && entries.length > 0 && "opacity-60 transition-opacity")}>
            {groups.map((group) => (
              <section key={group.key} className="mb-8">
                <h2 className="mb-1 text-sm font-medium text-[var(--color-on-surface-variant)]">
                  {group.heading}
                </h2>
                <ul>
                  {group.entries.map((entry) => {
                    const isOpen = open.has(entry.id);
                    const changes = entry.changes ?? [];
                    const where =
                      scope === "platform"
                        ? (entry.restaurantName ?? entry.organisationName ?? null)
                        : null;
                    return (
                      <li
                        key={entry.id}
                        className="-mx-2 flex gap-3 rounded-md px-2 py-3 sm:gap-5 hover:bg-[var(--color-surface-container-low)]"
                      >
                        <time
                          dateTime={entry.createdAt}
                          className="w-11 flex-shrink-0 pt-px text-sm tabular-nums text-[var(--color-on-surface-variant)]"
                        >
                          {timeFormat.format(new Date(entry.createdAt))}
                        </time>
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm leading-snug text-[var(--color-on-surface)]">
                            {entry.summary}
                          </p>
                          <p className="mt-1 break-words text-xs leading-snug text-[var(--color-on-surface-variant)]">
                            {actorLine(entry)}
                            {where ? `, ${where}` : ""}
                            {`, ${AUDIT_AREAS[entry.area as AuditArea] ?? entry.area}`}
                          </p>
                          {changes.length > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() => toggle(entry.id)}
                                aria-expanded={isOpen}
                                className="mt-1.5 inline-flex items-center gap-1 pointer-coarse:min-h-11 text-xs pointer-coarse:text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                              >
                                {isOpen
                                  ? "Änderungen ausblenden"
                                  : changes.length === 1
                                    ? "1 Änderung anzeigen"
                                    : `${changes.length} Änderungen anzeigen`}
                                <ChevronDown
                                  className={cn("h-3 w-3 transition-transform", isOpen && "rotate-180")}
                                />
                              </button>
                              {isOpen && (
                                <dl className="mt-2 space-y-2 text-sm">
                                  {changes.map((c, index) => (
                                    <div
                                      key={`${c.field}-${index}`}
                                      className="sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4"
                                    >
                                      <dt className="text-[var(--color-on-surface-variant)]">
                                        {fieldLabel(c.field)}
                                      </dt>
                                      <dd className="break-words text-[var(--color-on-surface)]">
                                        {c.from === null && c.to === "(geändert)" ? (
                                          "geändert"
                                        ) : c.from === null || c.from === undefined ? (
                                          formatChangeValue(c.field, c.to)
                                        ) : (
                                          <>
                                            <span className="text-[var(--color-on-surface-variant)] line-through">
                                              {formatChangeValue(c.field, c.from)}
                                            </span>
                                            <span aria-hidden="true"> → </span>
                                            <span className="sr-only"> geändert in </span>
                                            {formatChangeValue(c.field, c.to)}
                                          </>
                                        )}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>

          {entries.length > 0 && (
            <div className="pb-10">
              {nextCursor ? (
                <Button variant="secondary" size="sm" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Ältere Einträge laden
                </Button>
              ) : (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Das sind alle Einträge{filtered ? " für diese Auswahl" : ""}.
                </p>
              )}
              <p className="mt-6 max-w-[62ch] text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                Einträge zu Gästen (Reservierungen, Anmeldungen, Treuekarten) werden 12 Monate
                aufbewahrt, Anmeldungen am Konto 90 Tage, alle übrigen Einträge 24 Monate. Danach
                werden sie automatisch gelöscht. Einträge lassen sich nicht ändern.
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
