"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Loader2, X } from "lucide-react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { CalendarPicker } from "@/components/admin/calendar-picker";
import { ExportReservations } from "@/components/admin/export-reservations";
import { PrintDay } from "@/components/admin/print-day";
import { WaitlistDay } from "@/components/admin/waitlist-day";
import { GuestFacts } from "@/components/admin/guest-facts";
import { Button } from "@/components/ui/button";
import { SectionSelect } from "@/components/ui/section-select";
import { StatusLabel } from "@/components/ui/status-label";
import { useAdminStore, mapApiReservation } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { matchesSearch, parseSearch } from "@/lib/search";
import { addDaysStr, todayStr } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { Reservation, ReservationStatus } from "@/lib/types";
import { paymentShort } from "@/lib/payments/words";
import { specialStatusLabel } from "@/lib/reservation-status";
import {
  SOURCE_LABELS,
  germanDate,
  guestEmail,
  guestName,
  tableNames,
  tableWords,
} from "@/components/admin/reservation-format";

const ALL_STATUSES: ReservationStatus[] = [
  "pending", "confirmed", "seated", "completed", "cancelled", "no_show",
];

const statusFilterLabel: Record<ReservationStatus, string> = {
  pending:   "Anfragen",
  confirmed: "Bestätigt",
  seated:    "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show:   "No-Show",
};

/** Columns of the wide layout; the guest column takes what is left. */
const GRID_DAY = "@3xl:grid @3xl:grid-cols-[4.5rem_minmax(0,1fr)_5rem_minmax(4rem,8rem)_8.5rem_5rem] @3xl:gap-x-4";
/** The same with room for the date in the first column (search over all days). */
const GRID_ALL = "@3xl:grid @3xl:grid-cols-[11rem_minmax(0,1fr)_5rem_minmax(4rem,8rem)_8.5rem_5rem] @3xl:gap-x-4";

/** "von gestern" or "vom 08.10.": the day of a reservation still at its table. */
function earlierDayLabel(date: string, day: string): string {
  if (date === addDaysStr(day, -1)) return "von gestern";
  const [, month, dayOfMonth] = date.split("-");
  return `vom ${dayOfMonth}.${month}.`;
}

/** The status, and under it what the guest said since. */
function RowStatus({ reservation: r, className }: { reservation: Reservation; className?: string }) {
  const said = r.changeRequest ? "Möchte ändern" : r.status === "confirmed" && r.guestComingAt ? "Hat zugesagt" : null;
  return (
    <div className={className}>
      <StatusLabel status={r.status} label={specialStatusLabel(r)} />
      {said && <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">{said}</p>}
    </div>
  );
}

export default function ReservationsPage() {
  const {
    reservations,
    stillSeated,
    tables,
    areas,
    selectedDate,
    setSelectedDate,
    openReservationDetail,
    loading,
    reservationsError,
    reservationsLoaded,
    refetchReservations,
    openRequests,
    openRequestsError,
    refetchOpenRequests,
    setViewedDate,
  } = useAdminStore();
  const { can } = useAccess();
  const canCreate = can("reservations.create");
  const canSeeOtherDays = can("reservations.read_all");

  const [filterStatus, setFilterStatus] = useState<ReservationStatus | "all">("all");
  const [search, setSearch] = useState("");
  // "day": the selected day. "all": every day, answered by the server.
  const [scope, setScope] = useState<"day" | "all">("day");
  const [found, setFound] = useState<Reservation[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [searchRun, setSearchRun] = useState(0);

  // A link from a mail to the restaurant (/admin/open) names a day and a
  // reservation: show that day and open the reservation once it is loaded.
  const linked = useRef<{ date: string | null; reservationId: string | null } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const date = params.get("date");
    const reservationId = params.get("reservation");
    // The dashboard figure "Offene Anfragen" leads here with the filter set.
    if (params.get("filter") === "requests") setFilterStatus("pending");
    if (!date && !reservationId) return;
    linked.current = { date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, reservationId };
    if (linked.current.date) setSelectedDate(linked.current.date);
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The address names the day on screen, so a reload or a bookmark shows the
  // same day instead of today. It does not keep the reservation of a mail
  // link: a reload should not open the dialog again.
  const arrived = useRef(false);
  useEffect(() => {
    // The first run still sees the day from before the link was read.
    if (!arrived.current) {
      arrived.current = true;
      if (linked.current?.date && linked.current.date !== selectedDate) return;
    }
    const params = new URLSearchParams(window.location.search);
    params.delete("reservation");
    if (selectedDate === todayStr()) params.delete("date");
    else params.set("date", selectedDate);
    const query = params.toString();
    const address = query ? `/admin/reservations?${query}` : "/admin/reservations";
    if (window.location.pathname + window.location.search !== address) {
      window.history.replaceState(window.history.state, "", address);
    }
  }, [selectedDate]);
  // "Neue Reservierung" starts on the day of the list.
  useEffect(() => {
    setViewedDate(selectedDate);
    return () => setViewedDate(null);
  }, [selectedDate, setViewedDate]);
  useEffect(() => {
    const wanted = linked.current;
    if (!wanted?.reservationId || !reservationsLoaded) return;
    if (wanted.date && wanted.date !== selectedDate) return;
    // Right after the day changed the list still holds the old day for a
    // moment, so the link is kept until the reservation shows up.
    if (!reservations.some((r) => r.id === wanted.reservationId)) return;
    linked.current = null;
    openReservationDetail(wanted.reservationId);
  }, [reservations, reservationsLoaded, selectedDate, openReservationDetail]);

  const query = useMemo(() => parseSearch(search), [search]);
  const searchingAllDays = scope === "all" && !query.empty;
  const areaNames = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  // Search over all days: ask the server, a moment after the last keystroke.
  useEffect(() => {
    if (!searchingAllDays) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      api.admin
        .searchReservations(search)
        .then((rows) => {
          if (!cancelled) setFound((rows || []).map((r) => mapApiReservation(r, areaNames)));
        })
        .catch((err) => {
          if (!cancelled) {
            setFound(null);
            setSearchError(adminErrorMessage(err, "Die Suche hat nicht geklappt."));
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // `reservations` and `searchRun`: run again after a change and on retry.
  }, [searchingAllDays, search, areaNames, reservations, searchRun]);

  // "Anfragen" lists every open request from today on, not only those of
  // the selected day: the same list the bell and the dashboard count, so a
  // request for next week is found here without knowing its day.
  const allRequests = filterStatus === "pending" && !searchingAllDays;
  const acrossDays = searchingAllDays || allRequests;
  // Today's list also has the parties that sat down on an earlier day and
  // are still at their tables (a service past midnight), as the dashboard
  // and the tables page do. They come first and are marked; the day's count
  // leaves them out (S2CK-01).
  const showsToday = selectedDate === todayStr();
  const earlierSeated = showsToday ? stillSeated : [];
  const dayRows = earlierSeated.length > 0 ? [...earlierSeated, ...reservations] : reservations;
  const source = searchingAllDays ? found ?? [] : allRequests ? openRequests ?? [] : dayRows;
  const filtered = source
    .filter((r) => {
      const statusMatch =
        filterStatus === "all" || r.status === filterStatus || (filterStatus === "pending" && !!r.changeRequest);
      const searchMatch =
        searchingAllDays ||
        matchesSearch(query, [r.guest.firstName, r.guest.lastName, guestEmail(r)], r.guest.phone);
      return statusMatch && searchMatch;
    })
    .sort((a, b) =>
      // Both lists over several days arrive in their order from the server.
      // The day: an earlier day's party first, then by time; rows of one
      // minute keep the server's order (creation, then id).
      acrossDays ? 0 : a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date),
    );
  const ofEarlierDay = (r: Reservation) => !acrossDays && r.date < selectedDate;
  const filteredOfDay = filtered.filter((r) => !ofEarlierDay(r)).length;
  const filteredEarlier = filtered.length - filteredOfDay;

  const busy = searchingAllDays ? searching : allRequests ? openRequests === null && !openRequestsError : loading;
  const error = searchingAllDays
    ? searchError
    : allRequests
      ? openRequests === null
        ? openRequestsError
        : null
      : reservationsError;
  // "Nothing found" is only true once an answer has arrived.
  const answered = searchingAllDays
    ? found !== null && !searching
    : allRequests
      ? openRequests !== null
      : reservationsLoaded;

  async function retry() {
    setRetrying(true);
    try {
      if (searchingAllDays) setSearchRun((n) => n + 1);
      if (allRequests) await refetchOpenRequests();
      else await refetchReservations();
    } finally {
      setRetrying(false);
    }
  }

  const GRID = acrossDays ? GRID_ALL : GRID_DAY;

  const filterButton = (active: boolean) =>
    cn(
      "px-3 min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-md text-sm font-medium transition-colors",
      active
        ? "bg-[var(--color-primary)] text-white"
        : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
    );

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Reservierungen"
        action={
          canCreate ? (
            // The shared header buttons: finger-sized on touch screens.
            <div className="flex items-center gap-2">
              <QuickWalkInButton />
              <QuickAddButton />
            </div>
          ) : undefined
        }
      />

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* ── Left: Calendar sidebar (hidden on mobile, shown on lg+) ───────────────────────── */}
        {/* Wider on touch screens: seven days of 44 px need 308 px, plus the
            padding of the aside and the picker (AO2-02). */}
        <aside className="hidden lg:block w-64 flex-shrink-0 p-5 border-r border-[var(--color-surface-container)] overflow-y-auto [@media(pointer:coarse)]:w-[21.5rem] [@media(pointer:coarse)]:p-3">
          <CalendarPicker
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
          />
        </aside>

        {/* ── Right: Filters + Reservation list. This column scrolls. ───────────── */}
        <main className="flex-1 min-h-0 min-w-0 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-5 overflow-y-auto overscroll-contain @container">
          {/* Date label + loading */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 flex-shrink-0">
            <h2 className={cn("font-display text-sm font-semibold text-[var(--color-on-surface)]", acrossDays && "max-lg:basis-full")}>
              {searchingAllDays ? (
                "Suche in allen Tagen"
              ) : allRequests ? (
                "Offene Anfragen ab heute"
              ) : (
                // On a phone the field beside it says the day: the weekday is left.
                <>
                  {germanDate(selectedDate).slice(0, 3)}
                  <span className="max-lg:sr-only">{germanDate(selectedDate).slice(3)}</span>
                </>
              )}
            </h2>
            {/* The day on a phone and a tablet; from lg up the calendar at the side. */}
            <div className="lg:hidden flex-1 min-w-40">
              <label htmlFor="reservations-date" className="sr-only">
                Datum
              </label>
              <input
                id="reservations-date"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="w-full min-h-11 rounded-md border border-[var(--color-surface-container-high)] bg-[var(--color-surface-container-lowest)] px-3 py-2 text-base text-[var(--color-on-surface)]"
              />
            </div>
            {busy && (
              <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" aria-label="Lädt" />
            )}
            <div className="flex flex-wrap items-center gap-1 ml-auto -mr-3">
              {!acrossDays && <PrintDay date={selectedDate} />}
              {can("guests.export") && canSeeOtherDays && (
                <ExportReservations
                  day={selectedDate}
                  status={filterStatus === "all" ? null : filterStatus}
                  statusLabel={filterStatus === "all" ? null : statusFilterLabel[filterStatus]}
                  search={search.trim()}
                />
              )}
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-col gap-3 flex-shrink-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div
                className="flex items-center gap-2 bg-[var(--color-surface-container-lowest)] rounded-md px-3 min-h-11 border border-[var(--color-surface-container-high)] flex-1 min-w-[14rem] max-w-md"
              >
                <Search className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, E-Mail oder Telefon…"
                  aria-label="Reservierungen durchsuchen"
                  className="flex-1 min-w-0 self-stretch pointer-coarse:min-h-11 text-base pointer-fine:text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Suche leeren"
                    className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 -mr-2 flex items-center justify-center text-[var(--color-outline)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {canSeeOtherDays && (
                <div className="flex items-center gap-1" role="group" aria-label="Suchbereich">
                  <button type="button" aria-pressed={scope === "day"} onClick={() => setScope("day")} className={filterButton(scope === "day")}>
                    Dieser Tag
                  </button>
                  <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")} className={filterButton(scope === "all")}>
                    Alle Tage
                  </button>
                </div>
              )}
            </div>

            <SectionSelect
              label="Status"
              className="sm:hidden"
              value={filterStatus}
              options={[
                { id: "all", label: "Alle Status" },
                ...ALL_STATUSES.map((s) => ({
                  id: s,
                  label: `${statusFilterLabel[s]}${s === "pending" && openRequests?.length ? ` (${openRequests.length})` : ""}`,
                })),
              ]}
              onChange={setFilterStatus}
            />
            <div className="hidden sm:flex items-center gap-1.5 flex-wrap" role="group" aria-label="Nach Status filtern">
              <button
                type="button"
                aria-pressed={filterStatus === "all"}
                onClick={() => setFilterStatus("all")}
                className={filterButton(filterStatus === "all")}
              >
                Alle
              </button>
              {ALL_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={filterStatus === s}
                  onClick={() => setFilterStatus(s)}
                  className={filterButton(filterStatus === s)}
                >
                  {statusFilterLabel[s]}
                  {s === "pending" && openRequests && openRequests.length > 0 ? ` (${openRequests.length})` : ""}
                </button>
              ))}
            </div>
            {scope === "all" && query.empty && (
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                Geben Sie einen Namen, eine E-Mail-Adresse oder eine Telefonnummer ein, um in allen Tagen zu suchen.
              </p>
            )}
          </div>

          {!acrossDays && <WaitlistDay date={selectedDate} />}

          {/* The list: rows as cards in a narrow column, as a table in a wide one */}
          <div
            className="-mx-4 sm:-mx-6 flex-shrink-0"
          >
            {/* Header of the wide layout */}
            <div className={cn("hidden px-6 py-3 border-b border-[var(--color-surface-container)]", GRID)}>
              {[acrossDays ? "Termin" : "Zeit", "Gast", "Größe", "Tisch", "Status", "Kanal"].map((h) => (
                <span
                  key={h}
                  className="text-xs font-semibold text-[var(--color-on-surface-variant)]"
                >
                  {h}
                </span>
              ))}
            </div>

            {error ? (
              <div role="alert" className="flex flex-col items-center justify-center py-16 px-6 gap-4 text-center">
                <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{error}</p>
                <Button variant="secondary" onClick={retry} disabled={retrying} className="h-11">
                  {retrying ? "Lädt…" : "Erneut versuchen"}
                </Button>
              </div>
            ) : !answered ? (
              <div className="flex items-center justify-center py-20 gap-3 text-sm text-[var(--color-on-surface-variant)]">
                <Loader2 className="w-4 h-4 animate-spin" />
                {searchingAllDays ? "Suche läuft…" : allRequests ? "Anfragen werden geladen…" : "Reservierungen werden geladen…"}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 px-6 gap-2 text-center">
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  {searchingAllDays
                    ? "Keine Reservierung zu dieser Suche gefunden."
                    : allRequests && source.length === 0
                      ? "Es gibt keine offenen Anfragen, weder für heute noch für einen späteren Tag."
                      : source.length === 0
                        ? "Für diesen Tag gibt es keine Reservierungen."
                        : "Keine Reservierung passt zu Suche und Filter."}
                </p>
                {!searchingAllDays && !query.empty && canSeeOtherDays && (
                  <button
                    type="button"
                    onClick={() => setScope("all")}
                    className="min-h-11 px-3 text-sm font-medium text-[var(--color-primary)] underline underline-offset-2"
                  >
                    In allen Tagen suchen
                  </button>
                )}
              </div>
            ) : (
              <ul>
                {filtered.map((r) => {
                  const name = guestName(r);
                  const email = guestEmail(r);
                  const table = tableNames(r, tables);
                  const earlier = ofEarlierDay(r) ? earlierDayLabel(r.date, selectedDate) : null;
                  const when = acrossDays ? `${germanDate(r.date)}, ${r.time}` : r.time;
                  return (
                    <li key={r.id} className="border-b border-[var(--color-surface-container-low)] last:border-0">
                      <button
                        type="button"
                        onClick={() => openReservationDetail(r.id)}
                        className={cn(
                          "w-full px-4 sm:px-6 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left",
                          GRID,
                        )}
                      >
                        {/* Narrow layout */}
                        <div className="@3xl:hidden flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] flex-shrink-0 w-11 pt-px">
                              {r.time}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                                {name}
                              </p>
                              <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 break-words">
                                {acrossDays && `${germanDate(r.date)}, `}
                                {earlier && `Am Tisch, Reservierung ${earlier}, `}
                                {r.partySize} Pers., {table ? tableWords(table) : "kein Tisch"}
                                {r.occasion ? `, ${r.occasion}` : ""}
                                {`, ${SOURCE_LABELS[r.source] ?? r.source}`}
                              </p>
                              <GuestFacts guest={r.guest} className="mt-1" />
                              {r.payment && paymentShort(r.payment) && (
                                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{paymentShort(r.payment)}</p>
                              )}
                            </div>
                          </div>
                          <RowStatus reservation={r} className="flex-shrink-0" />
                        </div>

                        {/* Wide layout */}
                        <span className="hidden @3xl:block font-display text-sm font-semibold text-[var(--color-on-surface)] self-center">
                          {earlier && (
                            <span className="block font-sans text-xs font-normal text-[var(--color-on-surface-variant)]">
                              {earlier}
                            </span>
                          )}
                          {when}
                        </span>
                        <div className="hidden @3xl:block self-center min-w-0">
                          <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                            {name}
                            {r.occasion && (
                              <span className="font-normal text-[var(--color-on-surface-variant)]">, {r.occasion}</span>
                            )}
                          </p>
                          {(email || (r.payment && paymentShort(r.payment))) && (
                            <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                              {[r.payment && paymentShort(r.payment), email].filter(Boolean).join(", ")}
                            </p>
                          )}
                          <GuestFacts guest={r.guest} className="mt-0.5" />
                        </div>
                        <span className="hidden @3xl:block self-center text-sm text-[var(--color-on-surface)] whitespace-nowrap">
                          {r.partySize} <span className="text-xs text-[var(--color-on-surface-variant)]">Pers.</span>
                        </span>
                        <span className="hidden @3xl:block self-center text-sm text-[var(--color-on-surface-variant)] truncate">
                          {table || <span className="text-[var(--color-outline)] italic text-xs">Kein Tisch</span>}
                        </span>
                        <div className="hidden @3xl:block self-center">
                          <RowStatus reservation={r} />
                        </div>
                        <span className="hidden @3xl:block self-center text-sm text-[var(--color-on-surface-variant)]">
                          {SOURCE_LABELS[r.source] ?? r.source}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {answered && !error && (
            <p className="text-xs text-[var(--color-on-surface-variant)] flex-shrink-0 pb-2">
              {allRequests
                ? `${filtered.length} offene ${filtered.length === 1 ? "Anfrage" : "Anfragen"}`
                : `${filteredOfDay} Reservierung${filteredOfDay !== 1 ? "en" : ""}`}
              {!allRequests && filteredEarlier > 0
                ? filteredEarlier === 1
                  ? ", dazu 1 Gruppe, die seit einem früheren Tag am Tisch sitzt"
                  : `, dazu ${filteredEarlier} Gruppen, die seit einem früheren Tag am Tisch sitzen`
                : ""}
              {searchingAllDays && found && found.length >= 60 ? " (die ersten 60 Treffer)" : ""}
            </p>
          )}
        </main>
      </div>
    </div>
  );
}
