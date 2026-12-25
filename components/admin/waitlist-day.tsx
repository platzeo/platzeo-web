"use client";

/** Who waits for a table on the day of the list, and the table to offer (lib/waitlist). */
import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { ErrorLine } from "@/components/admin/error-line";
import { useTableAvailability } from "@/components/admin/table-picker";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { WaitlistAnswer } from "@/lib/api-types";
import { adminErrorMessage } from "@/lib/admin-errors";
import { dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { germanDayMonth } from "@/components/admin/reservation-format";

type Entry = WaitlistAnswer["entries"][number];

const window_ = (e: Entry) => (e.timeFrom === e.timeTo ? e.timeFrom : `${e.timeFrom} bis ${e.timeTo}`);

function untilText(until: string): string {
  const at = new Date(until);
  const day = dateStrInTz(at);
  return `${day === todayStr() ? "" : `${germanDayMonth(day)}, `}${timeStrInTz(at)} Uhr`;
}

/**
 * Seats are free, but no table that fits the whole group: the tables to hold
 * for the offer, or none.
 */
function PickTables({
  entry,
  time,
  disabled,
  onOffer,
  onCancel,
}: {
  entry: Entry;
  time: string;
  disabled: boolean;
  onOffer: (tableIds: string[]) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const { tables, loading } = useTableAvailability({ active: true, date: entry.date, time, partySize: entry.partySize });
  const free = tables.filter((t) => !t.isBooked && t.status !== "maintenance");
  const chosen = free.filter((t) => picked.includes(t.id)).map((t) => t.id);
  return (
    <div className="basis-full space-y-3">
      <fieldset>
        <legend className="text-sm text-[var(--color-on-surface-variant)]">
          Kein Tisch passt für {entry.partySize} Personen. Welche Tische sollen um {time} Uhr gehalten werden?
        </legend>
        <div className="mt-1 flex flex-wrap gap-x-5">
          {free.map((table) => (
            <label key={table.id} className="flex items-center gap-2 min-h-11 text-sm text-[var(--color-on-surface)] cursor-pointer">
              <input
                type="checkbox"
                className="h-5 w-5 flex-shrink-0 accent-[var(--color-primary)]"
                checked={picked.includes(table.id)}
                disabled={disabled}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, table.id] : p.filter((id) => id !== table.id)))}
              />
              {table.name}, {table.maxCapacity} {table.maxCapacity === 1 ? "Platz" : "Plätze"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || loading} onClick={() => onOffer(chosen)}>
          {chosen.length === 0 ? "Ohne Tisch anbieten" : chosen.length === 1 ? "Mit 1 Tisch anbieten" : `Mit ${chosen.length} Tischen anbieten`}
        </Button>
        <Button variant="secondary" disabled={disabled} onClick={onCancel}>Abbrechen</Button>
      </div>
    </div>
  );
}

export function WaitlistDay({ date }: { date: string }) {
  const { reservations, refetchReservations, showNotice } = useAdminStore();
  const { can } = useAccess();
  const [list, setList] = useState<{ date: string; entries: Entry[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** On a phone the entries without a free table are folded away. */
  const [showAll, setShowAll] = useState(false);
  /** Another free time than the suggested one, by entry. */
  const [picked, setPicked] = useState<Record<string, string>>({});
  /** The entry whose tables are being picked. */
  const [picking, setPicking] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.admin
        .getWaitlist(date)
        .then((answer) => setList({ date, entries: answer.entries }))
        // The list of reservations says when the server cannot be reached.
        .catch(() => {}),
    [date],
  );
  // `reservations`: every change of the day can free a table for somebody.
  useEffect(() => {
    void load();
  }, [load, reservations]);

  async function run(entry: Entry, action: () => Promise<unknown>, done: string) {
    setBusy(entry.id);
    setError(null);
    try {
      await action();
      showNotice({ text: done });
      setRemoving(null);
      setPicking(null);
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(null);
      void load();
      void refetchReservations();
    }
  }

  const entries = list?.date === date ? list.entries : [];
  if (entries.length === 0) return null;
  const isFolded = (entry: Entry) => !showAll && !entry.fitsAt;

  return (
    <section aria-labelledby="waitlist-title" className="flex-shrink-0">
      <h2 id="waitlist-title" className="font-display text-sm font-semibold text-[var(--color-on-surface)] mb-2">
        {entries.some(isFolded) ? (
          <>
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="sm:hidden min-h-11 text-[var(--color-primary)] underline underline-offset-2"
            >
              Warteliste ({entries.length})
            </button>
            <span className="hidden sm:inline">Warteliste ({entries.length})</span>
          </>
        ) : (
          `Warteliste (${entries.length})`
        )}
      </h2>
      <ErrorLine>{error}</ErrorLine>
      <ul>
        {entries.map((entry) => {
          const name = `${entry.firstName} ${entry.lastName}`.trim();
          const working = busy === entry.id;
          const time = entry.freeTimes.includes(picked[entry.id]) ? picked[entry.id] : entry.fitsAt;
          const seatsOnly = !!time && entry.seatsOnly.includes(time);
          const offer = (at: string, tableIds?: string[]) =>
            run(
              entry,
              () => api.admin.offerWaitlistTable(entry.id, at, tableIds),
              `${tableIds?.length === 0 ? "Plätze" : "Tisch"} um ${at} Uhr angeboten. ${name} hat eine E-Mail erhalten.`,
            );
          return (
            <li
              key={entry.id}
              className={cn(
                "flex-wrap items-center gap-x-4 gap-y-2 py-3 border-b border-[var(--color-surface-container)] last:border-0",
                isFolded(entry) ? "hidden sm:flex" : "flex",
              )}
            >
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-medium text-[var(--color-on-surface)] break-words">
                  {name}, {entry.partySize} Pers.
                </p>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 break-words">
                  {window_(entry)} Uhr
                  {entry.phone && (
                    <>
                      {", "}
                      <a href={`tel:${entry.phone.replace(/[^0-9+]/g, "")}`} className="underline">{entry.phone}</a>
                    </>
                  )}
                  {entry.missedOffer && entry.status === "waiting" && ", letztes Angebot nicht angenommen"}
                </p>
              </div>
              {removing === entry.id ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="destructive"
                    disabled={working}
                    onClick={() => run(entry, () => api.admin.removeFromWaitlist(entry.id), `${name} steht nicht mehr auf der Warteliste und wurde per E-Mail informiert.`)}
                  >
                    Entfernen
                  </Button>
                  <Button variant="secondary" disabled={working} onClick={() => setRemoving(null)}>Abbrechen</Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  {entry.offer ? (
                    <>
                      <span className="text-sm text-[var(--color-on-surface-variant)]">
                        {entry.offer.time} Uhr angeboten bis {untilText(entry.offer.until)}
                      </span>
                      {can("reservations.cancel") && (
                        <Button
                          variant="secondary"
                          disabled={working}
                          onClick={() =>
                            run(entry, () => api.admin.endWaitlistOffer(entry.id), "Angebot zurückgezogen. Der Gast wurde per E-Mail informiert.")
                          }
                        >
                          Zurückziehen
                        </Button>
                      )}
                    </>
                  ) : time && can("reservations.create") ? (
                    <>
                      {entry.freeTimes.length > 1 && (
                        <select
                          aria-label={`Uhrzeit für ${name}`}
                          value={time}
                          disabled={working}
                          onChange={(e) => setPicked((p) => ({ ...p, [entry.id]: e.target.value }))}
                          className="h-10 pointer-coarse:h-11 rounded-md bg-[var(--color-surface-container)] px-3 text-sm pointer-coarse:text-base text-[var(--color-on-surface)]"
                        >
                          {entry.freeTimes.map((free) => (
                            <option key={free} value={free}>{free}</option>
                          ))}
                        </select>
                      )}
                      {!(seatsOnly && picking === entry.id) && (
                        <Button disabled={working} onClick={() => (seatsOnly ? setPicking(entry.id) : offer(time))}>
                          {entry.freeTimes.length > 1
                            ? `${seatsOnly ? "Plätze" : "Tisch"} anbieten`
                            : `${seatsOnly ? "Plätze" : "Tisch"} um ${time} anbieten`}
                        </Button>
                      )}
                    </>
                  ) : (
                    <span className="text-sm text-[var(--color-on-surface-variant)]">
                      {entry.fitsAt ? `${seatsOnly ? "Plätze" : "Tisch"} frei um ${entry.fitsAt}` : "Kein Tisch frei"}
                    </span>
                  )}
                  {can("reservations.update") && (
                    <button
                      type="button"
                      aria-label={`${name} von der Warteliste entfernen`}
                      disabled={working}
                      onClick={() => setRemoving(entry.id)}
                      className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
              {time && seatsOnly && picking === entry.id && removing !== entry.id && can("reservations.create") && (
                <PickTables
                  key={time}
                  entry={entry}
                  time={time}
                  disabled={working}
                  onOffer={(tableIds) => offer(time, tableIds)}
                  onCancel={() => setPicking(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
