"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus, Trash2, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useOptionalAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";

const DAY_NAMES = [
  "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag",
];

interface Shift {
  id: string;
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  capacity: number;
  isActive: boolean;
}

/** A shift in the editor. `key` is stable while editing (id or a temp id). */
interface Row {
  key: string;
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  capacity: number;
  /** False = paused: kept, but the day offers no slots from it. */
  isActive: boolean;
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Check if endTime is an extended time (past midnight, hours 24-47) */
function isNextDay(time: string): boolean {
  const h = parseInt(time.split(":")[0]) || 0;
  return h >= 24;
}

/** Convert extended time (e.g. "25:30") to display time (e.g. "01:30") */
function toDisplayTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (h >= 24) {
    return `${String(h - 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  return time;
}

/** Convert display time + next day flag to storage time */
function toStorageTime(displayTime: string, nextDay: boolean): string {
  if (!nextDay) return displayTime;
  const [h, m] = displayTime.split(":").map(Number);
  return `${String(h + 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function shiftsOverlap(a: Row, b: Row): boolean {
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  return (
    timeToMinutes(a.startTime) < timeToMinutes(b.endTime) &&
    timeToMinutes(b.startTime) < timeToMinutes(a.endTime)
  );
}

type ValidationErrors = Record<string, string>;

function validate(rows: Row[]): ValidationErrors {
  const errors: ValidationErrors = {};
  for (const s of rows) {
    if (!s.name.trim()) errors[`${s.key}.name`] = "Name ist erforderlich";
    else if (s.name.trim().length > 100) errors[`${s.key}.name`] = "Höchstens 100 Zeichen";
    if (!s.startTime) errors[`${s.key}.startTime`] = "Erforderlich";
    if (!s.endTime) errors[`${s.key}.endTime`] = "Erforderlich";
    if (s.startTime && s.endTime) {
      const startH = parseInt(s.startTime.split(":")[0]) || 0;
      if (startH > 23) errors[`${s.key}.startTime`] = "Max. 23:59";
      if (timeToMinutes(s.endTime) <= timeToMinutes(s.startTime)) {
        errors[`${s.key}.endTime`] = "Muss nach Startzeit liegen";
      }
    }
    if (!Number.isInteger(s.capacity) || s.capacity < 1) errors[`${s.key}.capacity`] = "Min. 1";
    else if (s.capacity > 10000) errors[`${s.key}.capacity`] = "Max. 10000";
    if (rows.some((other) => other !== s && shiftsOverlap(s, other))) {
      errors[`${s.key}.overlap`] = "Überschneidung mit anderer Schicht";
    }
  }
  return errors;
}

/** "Mittwoch, Abendservice: Name ist erforderlich" for the message at the button. */
function describeErrors(rows: Row[], errors: ValidationErrors): string[] {
  const out: string[] = [];
  for (const [key, message] of Object.entries(errors)) {
    const row = rows.find((r) => key.startsWith(`${r.key}.`));
    if (!row) continue;
    const position = rows.filter((r) => r.dayOfWeek === row.dayOfWeek).indexOf(row) + 1;
    const name = row.name.trim() || `Schicht ${position}`;
    out.push(`${DAY_NAMES[row.dayOfWeek]}, ${name}: ${message}`);
  }
  return out;
}

function readableError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.";
    if (err.status === 403) return err.message || "Dafür fehlt Ihnen die Berechtigung.";
    if (err.status >= 500) return "Der Server hat einen Fehler gemeldet. Bitte versuchen Sie es in einem Moment erneut.";
    return err.message || fallback;
  }
  return "Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.";
}

function TimeInput({
  id,
  label,
  value,
  onChange,
  error,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (time: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <label htmlFor={id} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
        {label}
      </label>
      <input
        id={id}
        type="time"
        value={value || "00:00"}
        disabled={disabled}
        onChange={e => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        className={cn(
          "input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent disabled:opacity-60",
          error && "border-b-[var(--color-error)] bg-[var(--color-error-container)]/20 px-2"
        )}
      />
      {error && (
        <p className="text-xs text-[var(--color-error)] mt-0.5">{error}</p>
      )}
    </div>
  );
}

let nextTempId = 1;

function toRows(shifts: Shift[]): Row[] {
  return shifts.map((s) => ({
    key: s.id,
    dayOfWeek: s.dayOfWeek,
    name: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    capacity: s.capacity,
    isActive: s.isActive,
  }));
}

function toPayload(rows: Row[]) {
  return rows.map((s) => ({
    dayOfWeek: s.dayOfWeek,
    name: s.name.trim(),
    startTime: s.startTime,
    endTime: s.endTime,
    capacity: s.capacity,
    isActive: s.isActive,
  }));
}

interface OpeningHoursEditorProps {
  initialShifts: Shift[];
  capacityUnit?: "covers" | "tables";
  onSaved?: (shifts: Shift[]) => void;
}

export function OpeningHoursEditor({ initialShifts, capacityUnit = "covers", onSaved }: OpeningHoursEditorProps) {
  // The server checks every save; this only decides what the page offers.
  const access = useOptionalAccess();
  const canEdit = access ? access.can("settings.hours") : true;

  const [rows, setRows] = useState<Row[]>(() => toRows(initialShifts));
  const [baseline, setBaseline] = useState(() => JSON.stringify(toPayload(toRows(initialShifts))));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const uid = useId();
  const sectionRef = useRef<HTMLElement>(null);

  const dirty = useMemo(() => JSON.stringify(toPayload(rows)) !== baseline, [rows, baseline]);
  const unsaved = useUnsavedChanges(dirty);
  const capacityLabel = capacityUnit === "tables" ? "Tische" : "Plätze";

  function dayRows(day: number) {
    return rows.filter((s) => s.dayOfWeek === day);
  }

  /** A day is open when at least one of its shifts is not paused. */
  function isDayOpen(day: number) {
    return dayRows(day).some((s) => s.isActive);
  }

  // Closing a day pauses its shifts instead of throwing them away: name,
  // times and capacity are back when the day is opened again, also after
  // saving and reloading (paused shifts are stored).
  function toggleDay(day: number) {
    const open = isDayOpen(day);
    if (!open && dayRows(day).length === 0) {
      addShift(day);
      return;
    }
    setRows((prev) => prev.map((s) => (s.dayOfWeek === day ? { ...s, isActive: !open } : s)));
    setErrors({});
  }

  function addShift(day: number) {
    setRows((prev) => {
      // A second shift starts an hour after the day's last one instead of on
      // top of it (11:00 to 14:00 twice was an overlap from the first click).
      const last = prev
        .filter((s) => s.dayOfWeek === day)
        .sort((a, b) => timeToMinutes(a.endTime) - timeToMinutes(b.endTime))
        .pop();
      const afterLast = last ? timeToMinutes(last.endTime) + 60 : 11 * 60;
      const from = afterLast <= 21 * 60 ? afterLast : 11 * 60;
      const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      return [
        ...prev,
        {
          key: `new-${nextTempId++}`,
          dayOfWeek: day,
          name: "",
          startTime: fmt(from),
          endTime: fmt(Math.min(from + 180, 23 * 60 + 59)),
          capacity: last?.capacity ?? 30,
          isActive: true,
        },
      ];
    });
    setErrors({});
  }

  function removeShift(key: string) {
    setRows((prev) => prev.filter((s) => s.key !== key));
    setErrors({});
  }

  function updateShift(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));
    setErrors((prev) => {
      const next = { ...prev };
      for (const field of Object.keys(patch)) delete next[`${key}.${field}`];
      delete next[`${key}.overlap`];
      return next;
    });
  }

  async function save() {
    const validationErrors = validate(rows);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      setSaveError(null);
      // Bring the first marked field into view; the message at the button
      // names it as well.
      requestAnimationFrame(() => {
        const first = sectionRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
        first?.focus({ preventScroll: true });
      });
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const updated: Shift[] = await api.admin.updateShifts(toPayload(rows));
      const fresh = toRows(updated);
      setRows(fresh);
      setBaseline(JSON.stringify(toPayload(fresh)));
      onSaved?.(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setSaveError(readableError(err, "Die Öffnungszeiten konnten nicht gespeichert werden."));
    } finally {
      setSaving(false);
    }
  }

  const errorLines = describeErrors(rows, errors);

  return (
    // `@container`: the layout follows the width of this column, not of the
    // window. On a portrait tablet the column is about 300 px wide although
    // the window is 820 px; the old four-column row left 0 px for the name.
    <section ref={sectionRef} className="@container max-w-2xl">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
        Öffnungszeiten
      </h3>
      {!canEdit && (
        <p className="mb-4 text-sm text-[var(--color-on-surface-variant)]">
          Ihre Rolle darf die Öffnungszeiten ansehen, aber nicht ändern.
        </p>
      )}

      {/* Weekly hours with their save bar. The bar is sticky inside this
          block only, so it does not follow the reader into "Geschlossene Tage". */}
      <div>
      <div>
        {DAY_NAMES.map((dayLabel, dayIndex) => {
          const open = isDayOpen(dayIndex);
          const entries = dayRows(dayIndex);

          return (
            <div
              key={dayIndex}
              className="py-4 border-b border-[var(--color-surface-container)] last:border-0"
            >
              {/* Day header */}
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  role="switch"
                  aria-checked={open}
                  aria-label={`${dayLabel} ${open ? "geöffnet" : "geschlossen"}`}
                  disabled={!canEdit}
                  onClick={() => toggleDay(dayIndex)}
                  // The pseudo-element makes the switch a 44 px touch target.
                  className={cn(
                    "relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors cursor-pointer",
                    "before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']",
                    "disabled:opacity-50 disabled:cursor-not-allowed",
                    open
                      ? "bg-[var(--color-primary)]"
                      : "bg-[var(--color-outline-variant)]"
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                      open ? "translate-x-6" : "translate-x-1"
                    )}
                  />
                </button>
                <span className="text-sm font-medium text-[var(--color-on-surface)]">
                  {dayLabel}
                </span>
                {!open && (
                  <span className="text-sm text-[var(--color-on-surface-variant)]">
                    Geschlossen
                    {entries.length > 0
                      ? ` (${entries.length === 1 ? "1 Schicht" : `${entries.length} Schichten`} gespeichert, beim Öffnen wieder da)`
                      : ""}
                  </span>
                )}
              </div>

              {/* Shifts */}
              {open && (
                <div className="mt-3 @xl:ml-14 space-y-4">
                  {entries.map((shift, position) => {
                    const key = shift.key;
                    const endNextDay = isNextDay(shift.endTime);
                    const fid = (field: string) => `${uid}-${key}-${field}`;
                    return (
                      <div
                        key={key}
                        className={cn(
                          position > 0 && "pt-4 border-t border-[var(--color-surface-container-low)]",
                        )}
                      >
                        {/* Narrow column: name on its own line, then times,
                            capacity and delete. Wide column: one row. */}
                        <div className="grid grid-cols-[1fr_1fr_4.5rem_2.5rem] @xl:grid-cols-[minmax(9rem,1fr)_6.5rem_6.5rem_5rem_2.5rem] gap-x-3 gap-y-3 items-start">
                          <div className="col-span-4 @xl:col-span-1 min-w-0">
                            <Input
                              id={fid("name")}
                              label="Bezeichnung"
                              placeholder="z.B. Mittagstisch"
                              maxLength={100}
                              disabled={!canEdit}
                              value={shift.name}
                              onChange={e => updateShift(key, { name: e.target.value })}
                              error={errors[`${key}.name`]}
                              aria-invalid={errors[`${key}.name`] ? true : undefined}
                            />
                          </div>
                          <TimeInput
                            id={fid("start")}
                            label="Von"
                            disabled={!canEdit}
                            value={shift.startTime}
                            onChange={v => updateShift(key, { startTime: v })}
                            error={errors[`${key}.startTime`]}
                          />
                          <div className="flex flex-col gap-1 min-w-0">
                            <TimeInput
                              id={fid("end")}
                              label="Bis"
                              disabled={!canEdit}
                              value={toDisplayTime(shift.endTime)}
                              onChange={v => updateShift(key, { endTime: toStorageTime(v, endNextDay) })}
                              error={errors[`${key}.endTime`] || errors[`${key}.overlap`]}
                            />
                          </div>
                          <div className="min-w-0">
                            <Input
                              id={fid("capacity")}
                              label={capacityLabel}
                              type="number"
                              inputMode="numeric"
                              min={1}
                              disabled={!canEdit}
                              value={Number.isFinite(shift.capacity) && shift.capacity > 0 ? shift.capacity : ""}
                              onChange={e => updateShift(key, { capacity: parseInt(e.target.value) || 0 })}
                              error={errors[`${key}.capacity`]}
                              aria-invalid={errors[`${key}.capacity`] ? true : undefined}
                            />
                          </div>
                          {canEdit ? (
                            <button
                              type="button"
                              aria-label={`Schicht ${shift.name.trim() || position + 1} am ${dayLabel} löschen`}
                              title="Schicht löschen"
                              onClick={() => removeShift(key)}
                              className="mt-5 w-10 h-10 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:text-[var(--color-error)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <span />
                          )}
                        </div>

                        <div className="mt-2 flex items-center gap-x-5 gap-y-1 flex-wrap">
                          <label className="flex items-center gap-2 min-h-8 text-xs text-[var(--color-on-surface-variant)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={endNextDay}
                              disabled={!canEdit}
                              onChange={e => updateShift(key, { endTime: toStorageTime(toDisplayTime(shift.endTime), e.target.checked) })}
                              className="w-4 h-4 rounded accent-[var(--color-primary)]"
                            />
                            Endet am Folgetag (+1 Tag)
                          </label>
                          <label className="flex items-center gap-2 min-h-8 text-xs text-[var(--color-on-surface-variant)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={!shift.isActive}
                              disabled={!canEdit}
                              onChange={e => updateShift(key, { isActive: !e.target.checked })}
                              className="w-4 h-4 rounded accent-[var(--color-primary)]"
                            />
                            Pausiert
                          </label>
                          {!shift.isActive && (
                            <span className="text-xs text-[var(--color-on-surface)]">
                              Für diese Schicht sind derzeit keine Online-Buchungen möglich.
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => addShift(dayIndex)}
                      className="flex items-center gap-1.5 min-h-10 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Schicht hinzufügen
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Stays at the lower edge, so the button and its message are in view
          wherever the edited day is. */}
      <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 mt-4 border-t border-[var(--color-surface-container)] bg-[var(--color-surface)]">
        {(saveError || errorLines.length > 0) && (
          <div className="mb-2 text-sm text-[var(--color-error)]" role="alert">
            {saveError && <p>{saveError}</p>}
            {errorLines.length > 0 && (
              <>
                <p>Bitte prüfen Sie die markierten Felder:</p>
                {errorLines.slice(0, 4).map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {errorLines.length > 4 && <p>und {errorLines.length - 4} weitere</p>}
              </>
            )}
          </div>
        )}
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            onClick={save}
            disabled={!canEdit || saved || saving || !dirty}
            className={cn("transition-all", saved && "bg-[var(--color-status-confirmed)] opacity-100")}
          >
            {saving ? (
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Speichern…
              </span>
            ) : saved ? (
              <span className="flex items-center gap-2">
                <Check className="w-4 h-4" />
                Gespeichert
              </span>
            ) : (
              "Speichern"
            )}
          </Button>
          {dirty && !saving && (
            <span className="text-xs text-[var(--color-on-surface-variant)]">Ungespeicherte Änderungen</span>
          )}
        </div>
      </div>
      </div>

      <ClosedDays canEdit={canEdit} />

      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Ihre Änderungen an den Öffnungszeiten sind noch nicht gespeichert. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>Auf der Seite bleiben</Button>
          <Button variant="destructive" onClick={unsaved.leave}>Verwerfen und verlassen</Button>
        </div>
      </Modal>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────
   Closed days: single dates or ranges without online booking
   (public holiday, company holiday). Saved on their own, one
   entry at a time, independent of the weekly hours above.
   ────────────────────────────────────────────────────────── */

interface Closure {
  id: string;
  startDate: string;
  endDate: string;
  note: string | null;
}

function formatDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday}, ${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}.${y}`;
}

async function closuresRequest<T>(method: string, query = "", body?: unknown): Promise<T> {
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

function ClosedDays({ canEdit }: { canEdit: boolean }) {
  const [closures, setClosures] = useState<Closure[] | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uid = useId();

  useEffect(() => {
    let cancelled = false;
    closuresRequest<Closure[]>("GET")
      .then((list) => { if (!cancelled) setClosures(list); })
      .catch((err) => { if (!cancelled) { setClosures([]); setError(readableError(err, "Die geschlossenen Tage konnten nicht geladen werden.")); } });
    return () => { cancelled = true; };
  }, []);

  async function add() {
    if (!startDate) {
      setError("Bitte wählen Sie den ersten geschlossenen Tag.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await closuresRequest<Closure>("POST", "", {
        startDate,
        endDate: endDate || startDate,
        note: note.trim() || undefined,
      });
      setClosures((list) => [...(list ?? []), created].sort((a, b) => a.startDate.localeCompare(b.startDate)));
      setStartDate("");
      setEndDate("");
      setNote("");
    } catch (err) {
      setError(readableError(err, "Der Eintrag konnte nicht gespeichert werden."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      await closuresRequest("DELETE", `?id=${encodeURIComponent(id)}`);
      setClosures((list) => (list ?? []).filter((c) => c.id !== id));
    } catch (err) {
      setError(readableError(err, "Der Eintrag konnte nicht gelöscht werden."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-10">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-1">
        Geschlossene Tage
      </h3>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-4">
        Feiertage, Betriebsferien oder eine geschlossene Gesellschaft: An diesen Tagen können Gäste nicht online reservieren.
        Bestehende Reservierungen bleiben erhalten, und Ihr Team kann weiterhin von Hand Reservierungen eintragen.
      </p>

      {closures === null ? (
        <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
      ) : closures.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] mb-4">Es sind keine geschlossenen Tage eingetragen.</p>
      ) : (
        <ul className="mb-4">
          {closures.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2 border-b border-[var(--color-surface-container-low)] last:border-0">
              <div className="min-w-0">
                <p className="text-sm text-[var(--color-on-surface)]">
                  {c.startDate === c.endDate ? formatDay(c.startDate) : `${formatDay(c.startDate)} bis ${formatDay(c.endDate)}`}
                </p>
                {c.note && <p className="text-xs text-[var(--color-on-surface-variant)] break-words">{c.note}</p>}
              </div>
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Geschlossenen Tag ${formatDay(c.startDate)} löschen`}
                  title="Eintrag löschen"
                  disabled={busy}
                  onClick={() => remove(c.id)}
                  className="w-10 h-10 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:text-[var(--color-error)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer flex-shrink-0 disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="grid grid-cols-2 @xl:grid-cols-[9rem_9rem_1fr_auto] gap-3 items-end">
          <Input
            id={`${uid}-from`}
            label="Erster Tag"
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setError(null); }}
          />
          <Input
            id={`${uid}-to`}
            label="Letzter Tag"
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => { setEndDate(e.target.value); setError(null); }}
          />
          <div className="col-span-2 @xl:col-span-1 min-w-0">
            <Input
              id={`${uid}-note`}
              label="Hinweis (nur für Sie)"
              placeholder="z.B. Betriebsferien"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button variant="secondary" onClick={add} disabled={busy} className="col-span-2 @xl:col-span-1">
            Eintragen
          </Button>
        </div>
      )}
      {canEdit && (
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
          Für einen einzelnen Tag reicht das erste Datum.
        </p>
      )}
      {error && <p className="text-sm text-[var(--color-error)] mt-2" role="alert">{error}</p>}
    </div>
  );
}
