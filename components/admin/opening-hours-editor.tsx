"use client";

import { useMemo, useRef, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import type { AdminRestaurant, ShiftRow } from "@/lib/api-types";
import { cn } from "@/lib/utils";
import { useOptionalAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { Switch } from "@/components/ui/switch";
import {
  HoursRows,
  copyHours,
  hoursPayload,
  nextShift,
  toHoursRow,
  validateHours,
  type HoursErrors,
  type HoursRow,
} from "./hours-rows";
import { SpecialDays } from "./special-days";

const DAY_NAMES = [
  "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag",
];

type Row = HoursRow & { dayOfWeek: number };

function validate(rows: Row[]): HoursErrors {
  return Object.assign({}, ...DAY_NAMES.map((_, day) => validateHours(rows.filter((r) => r.dayOfWeek === day))));
}

/** "Mittwoch, Abendservice: Muss nach Startzeit liegen" for the message at the button. */
function describeErrors(rows: Row[], errors: HoursErrors): string[] {
  const out: string[] = [];
  for (const [key, message] of Object.entries(errors)) {
    const row = rows.find((r) => key.startsWith(`${r.key}.`));
    if (!row) continue;
    const position = rows.filter((r) => r.dayOfWeek === row.dayOfWeek).indexOf(row) + 1;
    const name = row.name.trim() || `Öffnungszeit ${position}`;
    out.push(`${DAY_NAMES[row.dayOfWeek]}, ${name}: ${message}`);
  }
  return out;
}


function toRows(shifts: ShiftRow[]): Row[] {
  return shifts.map((s) => ({ ...toHoursRow(s, s.id), dayOfWeek: s.dayOfWeek }));
}

function toPayload(rows: Row[]) {
  return rows.map((s) => ({ dayOfWeek: s.dayOfWeek, ...hoursPayload(s), isActive: s.isActive }));
}

interface OpeningHoursEditorProps {
  initialShifts: ShiftRow[];
  onSaved?: (shifts: ShiftRow[]) => void;
  /** Where the restaurant is decides about its public holidays. */
  restaurant: AdminRestaurant;
  onRestaurantSaved: (updated: AdminRestaurant) => void;
}

export function OpeningHoursEditor({ initialShifts, onSaved, restaurant, onRestaurantSaved }: OpeningHoursEditorProps) {
  // The server checks every save; this only decides what the page offers.
  const access = useOptionalAccess();
  const canEdit = access ? access.can("settings.hours") : true;

  const [rows, setRows] = useState<Row[]>(() => toRows(initialShifts));
  const [baseline, setBaseline] = useState(() => JSON.stringify(toPayload(toRows(initialShifts))));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<HoursErrors>({});
  /** The weekday whose hours are being copied to others. */
  const [copyFrom, setCopyFrom] = useState<number | null>(null);
  /** Hours of a single date are being entered below and not saved yet. */
  const [specialDraft, setSpecialDraft] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  const dirty = useMemo(() => JSON.stringify(toPayload(rows)) !== baseline, [rows, baseline]);
  const unsaved = useUnsavedChanges(dirty || specialDraft);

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
    setRows((prev) => [...prev, { ...nextShift(prev.filter((s) => s.dayOfWeek === day)), dayOfWeek: day }]);
    setErrors({});
  }

  /** The hours of one weekday replace those of the others. Stored with the week. */
  function copyDay(from: number, to: number[]) {
    setRows((prev) => {
      const source = prev.filter((s) => s.dayOfWeek === from);
      return [
        ...prev.filter((s) => !to.includes(s.dayOfWeek)),
        ...to.flatMap((day) => copyHours(source).map((s) => ({ ...s, dayOfWeek: day }))),
      ];
    });
    setErrors({});
    setCopyFrom(null);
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
      const updated = await api.admin.updateShifts(toPayload(rows));
      const fresh = toRows(updated);
      setRows(fresh);
      setBaseline(JSON.stringify(toPayload(fresh)));
      onSaved?.(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setSaveError(adminErrorMessage(err, "Die Öffnungszeiten konnten nicht gespeichert werden."));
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
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">
        Öffnungszeiten
      </h3>
      {!canEdit && (
        <p className="mb-4 text-sm text-[var(--color-on-surface-variant)]">
          Ihre Rolle darf die Öffnungszeiten ansehen, aber nicht ändern.
        </p>
      )}

      {/* Weekly hours with their save bar. The bar is sticky inside this
          block only, so it does not follow the reader into "Besondere Tage". */}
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
                <Switch
                  checked={open}
                  onChange={() => toggleDay(dayIndex)}
                  disabled={!canEdit}
                  label={`${dayLabel} ${open ? "geöffnet" : "geschlossen"}`}
                  offTrackClassName="bg-[var(--color-outline-variant)]"
                />
                <span className="text-sm font-medium text-[var(--color-on-surface)]">
                  {dayLabel}
                </span>
                {!open && (
                  <span className="text-sm text-[var(--color-on-surface-variant)]">
                    Geschlossen
                    {entries.length > 0
                      ? ` (${entries.length === 1 ? "1 Öffnungszeit" : `${entries.length} Öffnungszeiten`} gespeichert, beim Öffnen wieder da)`
                      : ""}
                  </span>
                )}
                {open && canEdit && (
                  <button
                    type="button"
                    aria-label={`Zeiten von ${dayLabel} auf andere Tage übertragen`}
                    aria-expanded={copyFrom === dayIndex}
                    onClick={() => setCopyFrom(copyFrom === dayIndex ? null : dayIndex)}
                    className="ml-auto flex items-center gap-1.5 min-h-8 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                  >
                    <Copy className="w-4 h-4" />
                    Übertragen
                  </button>
                )}
              </div>

              {copyFrom === dayIndex && open && (
                <CopyTargets from={dayIndex} onCopy={(to) => copyDay(dayIndex, to)} />
              )}

              {/* Shifts */}
              {open && (
                <div className="mt-3 @xl:ml-14">
                  <HoursRows
                    rows={entries}
                    errors={errors}
                    disabled={!canEdit}
                    day={dayLabel}
                    canPause
                    onChange={updateShift}
                    onRemove={removeShift}
                    onAdd={() => addShift(dayIndex)}
                  />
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

      <SpecialDays
        canEdit={canEdit}
        shifts={initialShifts}
        restaurant={restaurant}
        onRestaurantSaved={onRestaurantSaved}
        onDraft={setSpecialDraft}
      />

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

/** The other weekdays to pick, and the step that gives them the hours. */
function CopyTargets({ from, onCopy }: { from: number; onCopy: (to: number[]) => void }) {
  const [to, setTo] = useState<number[]>([]);
  return (
    <div className="mt-3 mb-5 @xl:ml-14 flex flex-wrap items-center gap-2" role="group" aria-label="Tage, die diese Zeiten bekommen">
      {DAY_NAMES.map((name, day) => {
        if (day === from) return null;
        const chosen = to.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-label={name}
            aria-pressed={chosen}
            onClick={() => setTo(chosen ? to.filter((d) => d !== day) : [...to, day])}
            className={cn(
              "w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors cursor-pointer",
              chosen
                ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]",
            )}
          >
            {name.slice(0, 2)}
          </button>
        );
      })}
      <Button variant="secondary" disabled={to.length === 0} onClick={() => onCopy(to)}>
        Übernehmen
      </Button>
    </div>
  );
}
