"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import type { AdminRestaurant, ShiftRow } from "@/lib/api-types";
import { overruledDays, type SpecialHours } from "@/lib/calendar-closures";
import { dayOfWeekStr, todayStr } from "@/lib/dates";
import { hoursText } from "@/lib/events/hours";
import { FEDERAL_STATES, FEDERAL_STATE_CODES, stateOfRestaurant } from "@/lib/federal-state";
import { holidayName, holidaysOfYear } from "@/lib/holidays";
import { getShiftsForDate } from "@/lib/opening-hours";
import { HoursRows, hoursPayload, nextShift, toHoursRow, validateHours, type HoursErrors, type HoursRow } from "./hours-rows";
import { adminErrorMessage } from "@/lib/admin-errors";

/**
 * The days whose opening differs from the week, in one list: closed days,
 * days with hours of their own, and the public holidays of this and next
 * year as an offer. Saved on their own, one day at a time, independent of the
 * weekly hours above.
 */

interface Entry {
  id: string;
  startDate: string;
  endDate: string;
  hours: SpecialHours[] | null;
  note: string | null;
}

/** One line: an entry, or a holiday nothing was entered for. */
interface Line {
  key: string;
  startDate: string;
  endDate: string;
  /** Name of the public holiday, "" on other days. */
  holiday: string;
  entry: Entry | null;
}

type Choice = "usual" | "closed" | "hours";

const CHOICES: Record<Choice, string> = { usual: "Wie immer", closed: "Geschlossen", hours: "Eigene Zeiten" };
const optionsOf = (...choices: Choice[]) => choices.map((value) => ({ value, label: CHOICES[value] }));

/** Holidays shown before "Alle Feiertage" is asked for. */
const HOLIDAYS_AT_FIRST = 4;

const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

function formatDay(date: string): string {
  const [y, m, d] = date.split("-");
  return `${WEEKDAYS[dayOfWeekStr(date)].slice(0, 2)}, ${d}.${m}.${y}`;
}

const formatRange = (l: { startDate: string; endDate: string }) =>
  l.startDate === l.endDate ? formatDay(l.startDate) : `${formatDay(l.startDate)} bis ${formatDay(l.endDate)}`;

async function send<T>(method: string, query = "", body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/shifts/closures${query}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error || res.statusText, data ?? {});
  return data as T;
}

export function SpecialDays({
  canEdit,
  shifts,
  restaurant,
  onRestaurantSaved,
  onDraft,
}: {
  canEdit: boolean;
  /** The saved weekly hours: what the hours of a date start from. */
  shifts: ShiftRow[];
  restaurant: AdminRestaurant;
  onRestaurantSaved: (updated: AdminRestaurant) => void;
  /** Hours are being entered and not saved yet. */
  onDraft: (open: boolean) => void;
}) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** The message and the line it belongs to; "" for the block as a whole. */
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  /** The line whose hours are being entered, or "new". */
  const [editing, setEditing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const uid = useId();

  const state = stateOfRestaurant(restaurant);
  const today = todayStr();
  const thisYear = Number(today.slice(0, 4));

  useEffect(() => {
    let cancelled = false;
    send<Entry[]>("GET")
      .then((list) => { if (!cancelled) setEntries(list); })
      .catch((err) => {
        if (cancelled) return;
        setEntries([]);
        setError({ key: "", text: adminErrorMessage(err, "Die besonderen Tage konnten nicht geladen werden.") });
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    onDraft(editing !== null);
    return () => onDraft(false);
  }, [editing, onDraft]);

  const { lines, hidden } = useMemo(() => {
    const list = entries ?? [];
    const holidays =
      state === undefined
        ? []
        : [...holidaysOfYear(thisYear, state), ...holidaysOfYear(thisYear + 1, state)].filter((h) => h.date >= today);
    const nameOn = new Map(holidays.map((h) => [h.date, holidayName(h.key, "de")]));
    const own: Line[] = list.map((entry) => ({
      key: entry.id,
      startDate: entry.startDate,
      endDate: entry.endDate,
      holiday: entry.startDate === entry.endDate ? nameOn.get(entry.startDate) ?? "" : "",
      entry,
    }));
    // A holiday inside an entry (the company holiday) is decided by it.
    const open: Line[] = holidays
      .filter((h) => !list.some((e) => e.startDate <= h.date && h.date <= e.endDate))
      .map((h) => ({ key: h.date, startDate: h.date, endDate: h.date, holiday: nameOn.get(h.date)!, entry: null }));
    const shown = showAll ? open : open.slice(0, HOLIDAYS_AT_FIRST);
    return {
      lines: [...own, ...shown].sort((a, b) => a.startDate.localeCompare(b.startDate) || b.endDate.localeCompare(a.endDate)),
      hidden: open.length - shown.length,
    };
  }, [entries, state, thisYear, today, showAll]);

  /** Runs one change; the message of a failed one stands at its line. */
  async function change(key: string, run: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await run();
      setEditing(null);
      return true;
    } catch (err) {
      setError({ key, text: adminErrorMessage(err, "Der Eintrag konnte nicht gespeichert werden.") });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const store = (line: Omit<Line, "key" | "holiday">, hours: SpecialHours[] | null, note: string) => async () => {
    const body = { startDate: line.startDate, endDate: line.endDate, hours, note: note || undefined };
    const saved = line.entry
      ? await send<Entry>("PUT", `?id=${line.entry.id}`, body)
      : await send<Entry>("POST", "", body);
    setEntries((list) => [...(list ?? []).filter((e) => e.id !== saved.id), saved]);
  };

  const remove = (id: string) => async () => {
    await send("DELETE", `?id=${encodeURIComponent(id)}`);
    setEntries((list) => (list ?? []).filter((e) => e.id !== id));
  };

  function choose(line: Line, choice: Choice) {
    setError(null);
    if (choice === "hours") return setEditing(line.key);
    if (choice === "closed") return void change(line.key, store(line, null, line.entry?.note ?? line.holiday));
    if (line.entry) return void change(line.key, remove(line.entry.id));
    setEditing(null);
  }

  async function chooseState(value: string) {
    await change("state", async () => onRestaurantSaved(await api.admin.updateRestaurant({ federalState: value })));
  }

  /** The hours a date starts from: its own, else those of its weekday. */
  function startRows(line: Pick<Line, "startDate" | "entry">): HoursRow[] {
    const from = line.entry?.hours ?? getShiftsForDate(shifts, line.startDate);
    return from.length > 0 ? from.map((h) => toHoursRow({ ...h, isActive: true })) : [nextShift([])];
  }

  const message = (key: string) =>
    error?.key === key ? (
      <p className="text-sm text-[var(--color-error)] mt-2" role="alert">{error.text}</p>
    ) : null;

  return (
    <div className="mt-12">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-1">Besondere Tage</h3>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-4">
        Gilt für Online-Reservierungen. Bestehende Reservierungen bleiben, und Ihr Team kann weiter von Hand eintragen.
      </p>

      {state !== undefined && (
        <div className="max-w-[16rem] mb-4">
          <Select
            id={`${uid}-state`}
            label="Feiertage in"
            value={state ?? ""}
            disabled={!canEdit || busy}
            onChange={(e) => chooseState(e.target.value)}
            options={[
              ...(state ? [] : [{ value: "", label: "Bundesland wählen" }]),
              ...FEDERAL_STATE_CODES.map((code) => ({ value: code, label: FEDERAL_STATES[code] })),
            ]}
          />
          {message("state")}
        </div>
      )}

      {entries === null ? (
        <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
      ) : (
        <ul data-testid="special-days">
          {lines.map((line) => {
            const open = editing === line.key;
            const hours = line.entry?.hours;
            const choice: Choice = open || hours ? "hours" : line.entry ? "closed" : "usual";
            const name = line.holiday || line.entry?.note || "";
            const day = formatRange(line);
            return (
              <li key={line.key} className="py-3 border-b border-[var(--color-surface-container-low)] last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 pt-1.5">
                    <p className="text-sm text-[var(--color-on-surface)]">{day}</p>
                    {name && <p className="text-xs text-[var(--color-on-surface-variant)] break-words">{name}</p>}
                    {hours && !open && (
                      <p className="flex flex-wrap items-center gap-x-3 text-sm text-[var(--color-on-surface)] mt-1">
                        <span>{hoursText(hours)}</span>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Zeiten am ${day} ändern`}
                            disabled={busy}
                            onClick={() => { setError(null); setEditing(line.key); }}
                            className="pointer-coarse:min-h-11 text-[var(--color-primary)] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Ändern
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <div className="w-32">
                      <Select
                        id={`${uid}-${line.key}`}
                        aria-label={`Öffnung am ${day}${name ? ` (${name})` : ""}`}
                        value={choice}
                        disabled={!canEdit || busy}
                        onChange={(e) => choose(line, e.target.value as Choice)}
                        options={line.holiday ? optionsOf("usual", "closed", "hours") : optionsOf("closed", "hours")}
                      />
                    </div>
                    {/* A holiday goes back to "Wie immer"; any other day leaves the list. */}
                    {canEdit && !line.holiday && line.entry ? (
                      <button
                        type="button"
                        aria-label={`Eintrag ${day} löschen`}
                        title="Eintrag löschen"
                        disabled={busy}
                        onClick={() => change(line.key, remove(line.entry!.id))}
                        className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:text-[var(--color-error)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : (
                      <span className="w-10 pointer-coarse:w-11" />
                    )}
                  </div>
                </div>
                {line.entry &&
                  overruledDays(entries, line.entry).map((part) => (
                    <p key={part.startDate} className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                      {part.startDate === part.endDate ? "Am" : "Vom"} {formatRange(part)} gilt stattdessen „{part.by.note || CHOICES[part.by.hours ? "hours" : "closed"]}“
                      {part.by.endDate !== part.endDate || part.by.startDate !== part.startDate ? ` (${formatRange(part.by)})` : ""}.
                    </p>
                  ))}
                {open && (
                  <DayHoursForm
                    day={day}
                    initial={startRows(line)}
                    busy={busy}
                    onCancel={() => { setError(null); setEditing(null); }}
                    onSave={(value) => change(line.key, store(line, value, line.entry?.note ?? line.holiday))}
                  />
                )}
                {message(line.key)}
              </li>
            );
          })}
        </ul>
      )}
      {message("")}

      {entries !== null && (
        <div className="mt-2 flex flex-wrap items-center gap-x-6">
          {canEdit && editing !== "new" && (
            <button
              type="button"
              onClick={() => { setError(null); setEditing("new"); }}
              className="flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tag oder Zeitraum hinzufügen
            </button>
          )}
          {hidden > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="min-h-10 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              Alle Feiertage bis Ende {thisYear + 1}
            </button>
          )}
        </div>
      )}
      {editing === "new" && (
        <NewDay
          busy={busy}
          startRows={(date) => startRows({ startDate: date, entry: null })}
          onCancel={() => { setError(null); setEditing(null); }}
          onError={(text) => setError(text ? { key: "new", text } : null)}
          onSave={(startDate, endDate, hours, note) =>
            change("new", store({ startDate, endDate, entry: null }, hours, note))
          }
        />
      )}
      {message("new")}
    </div>
  );
}

/** The rows of one date with their state and check. */
function useDayRows(initial: () => HoursRow[]) {
  const [rows, setRows] = useState(initial);
  const [errors, setErrors] = useState<HoursErrors>({});
  return {
    setRows,
    /** The hours to send, or null while a field is wrong. */
    read(): SpecialHours[] | null {
      const found = validateHours(rows);
      setErrors(found);
      return Object.keys(found).length > 0 ? null : (rows.map(hoursPayload) as SpecialHours[]);
    },
    fields: {
      rows,
      errors,
      onChange: (key: string, patch: Partial<HoursRow>) => {
        setErrors({});
        setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
      },
      onRemove: rows.length > 1 ? (key: string) => setRows((prev) => prev.filter((r) => r.key !== key)) : undefined,
      onAdd: () => setRows((prev) => [...prev, nextShift(prev)]),
    },
  };
}

function DayHoursForm({
  day,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  day: string;
  initial: HoursRow[];
  busy: boolean;
  onSave: (hours: SpecialHours[]) => void;
  onCancel: () => void;
}) {
  const hours = useDayRows(() => initial);
  return (
    <div className="mt-3">
      <HoursRows {...hours.fields} day={day} />
      <div className="mt-2 flex gap-3">
        <Button disabled={busy} onClick={() => { const value = hours.read(); if (value) onSave(value); }}>
          Speichern
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Abbrechen</Button>
      </div>
    </div>
  );
}

function NewDay({
  busy,
  startRows,
  onSave,
  onCancel,
  onError,
}: {
  busy: boolean;
  startRows: (date: string) => HoursRow[];
  onSave: (startDate: string, endDate: string, hours: SpecialHours[] | null, note: string) => void;
  onCancel: () => void;
  onError: (text: string | null) => void;
}) {
  const uid = useId();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [note, setNote] = useState("");
  const [choice, setChoice] = useState<Choice>("closed");
  const hours = useDayRows(() => []);

  function submit() {
    if (!startDate) return onError("Bitte wählen Sie den ersten Tag.");
    onError(null);
    const value = choice === "hours" ? hours.read() : null;
    if (choice === "hours" && !value) return;
    onSave(startDate, endDate || startDate, value, note.trim());
  }

  return (
    <div className="mt-3">
      <div className="grid grid-cols-2 @xl:grid-cols-[9rem_9rem_1fr_8rem] gap-x-3 gap-y-4 items-end">
        <Input id={`${uid}-from`} label="Erster Tag" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        <Input
          id={`${uid}-to`}
          label="Letzter Tag (optional)"
          type="date"
          value={endDate}
          min={startDate || undefined}
          onChange={(e) => setEndDate(e.target.value)}
        />
        <Input
          id={`${uid}-note`}
          label="Hinweis (nur intern)"
          placeholder="z.B. Betriebsferien"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Select
          id={`${uid}-choice`}
          label="Öffnung"
          value={choice}
          onChange={(e) => {
            const next = e.target.value as Choice;
            setChoice(next);
            if (next === "hours" && hours.fields.rows.length === 0) hours.setRows(startDate ? startRows(startDate) : [nextShift([])]);
          }}
          options={optionsOf("closed", "hours")}
        />
      </div>
      {choice === "hours" && (
        <div className="mt-4">
          <HoursRows {...hours.fields} day="diesem Tag" />
        </div>
      )}
      <div className="mt-4 flex gap-3">
        <Button disabled={busy} onClick={submit}>Eintragen</Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Abbrechen</Button>
      </div>
    </div>
  );
}
