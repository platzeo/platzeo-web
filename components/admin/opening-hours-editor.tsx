"use client";

import { useState } from "react";
import { Plus, Trash2, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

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

interface DraftShift {
  tempId: string;
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  capacity: number;
  isActive: boolean;
}

type AnyShift = (Shift | DraftShift) & { _deleted?: boolean };

function hasId(s: AnyShift): s is Shift & { _deleted?: boolean } {
  return "id" in s;
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Check if endTime is an extended time (past midnight, hours 24-29) */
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

function shiftsOverlap(a: AnyShift, b: AnyShift): boolean {
  if (a._deleted || b._deleted) return false;
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  const aStart = timeToMinutes(a.startTime);
  const aEnd = timeToMinutes(a.endTime);
  const bStart = timeToMinutes(b.startTime);
  const bEnd = timeToMinutes(b.endTime);
  return aStart < bEnd && bStart < aEnd;
}

interface ValidationErrors {
  [key: string]: string;
}

function validate(shifts: AnyShift[]): ValidationErrors {
  const errors: ValidationErrors = {};
  const active = shifts.filter(s => !s._deleted);

  for (const s of active) {
    const key = hasId(s) ? s.id : (s as DraftShift).tempId;

    if (!s.name.trim()) {
      errors[`${key}.name`] = "Name ist erforderlich";
    }
    if (!s.startTime) {
      errors[`${key}.startTime`] = "Erforderlich";
    }
    if (!s.endTime) {
      errors[`${key}.endTime`] = "Erforderlich";
    }
    if (s.startTime && s.endTime) {
      const startH = parseInt(s.startTime.split(":")[0]) || 0;
      if (startH > 23) {
        errors[`${key}.startTime`] = "Max. 23:59";
      }
      const endMin = timeToMinutes(s.endTime);
      const startMin = timeToMinutes(s.startTime);
      if (endMin <= startMin) {
        errors[`${key}.endTime`] = "Muss nach Startzeit liegen";
      }
    }
    if (s.capacity < 1) {
      errors[`${key}.capacity`] = "Min. 1";
    }

    for (const other of active) {
      if (s === other) continue;
      if (shiftsOverlap(s, other)) {
        errors[`${key}.overlap`] = "Überschneidung mit anderer Schicht";
        break;
      }
    }
  }

  return errors;
}

function TimeInput({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (time: string) => void;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <input
        type="time"
        value={value || "00:00"}
        onChange={e => onChange(e.target.value)}
        className={cn(
          "input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent",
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

interface OpeningHoursEditorProps {
  initialShifts: Shift[];
  capacityUnit?: "covers" | "tables";
  onSaved?: (shifts: Shift[]) => void;
}

export function OpeningHoursEditor({ initialShifts, capacityUnit = "covers", onSaved }: OpeningHoursEditorProps) {
  const [shifts, setShifts] = useState<AnyShift[]>(() =>
    initialShifts.map(s => ({ ...s }))
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<ValidationErrors>({});

  function getKey(s: AnyShift): string {
    return hasId(s) ? s.id : (s as DraftShift).tempId;
  }

  function dayShifts(day: number) {
    return shifts.filter(s => s.dayOfWeek === day && !s._deleted);
  }

  function isDayOpen(day: number) {
    return dayShifts(day).length > 0;
  }

  function toggleDay(day: number) {
    if (isDayOpen(day)) {
      // Mark all shifts for this day as deleted
      setShifts(prev =>
        prev.map(s => (s.dayOfWeek === day ? { ...s, _deleted: true } : s))
      );
    } else {
      // Add a default shift
      addShift(day);
    }
    setErrors({});
  }

  function addShift(day: number) {
    const draft: DraftShift & { _deleted?: boolean } = {
      tempId: `new-${nextTempId++}`,
      dayOfWeek: day,
      name: "",
      startTime: "11:00",
      endTime: "14:00",
      capacity: 30,
      isActive: true,
    };
    setShifts(prev => [...prev, draft]);
    setErrors({});
  }

  function removeShift(key: string) {
    setShifts(prev =>
      prev.map(s => (getKey(s) === key ? { ...s, _deleted: true } : s))
    );
    setErrors({});
  }

  function updateShift(key: string, field: string, value: string | number) {
    setShifts(prev =>
      prev.map(s => (getKey(s) === key ? { ...s, [field]: value } : s))
    );
    // Clear errors for this field
    setErrors(prev => {
      const next = { ...prev };
      delete next[`${key}.${field}`];
      delete next[`${key}.overlap`];
      return next;
    });
  }

  async function save() {
    const validationErrors = validate(shifts);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const payload = shifts
        .filter(s => !s._deleted)
        .map(s => ({
          dayOfWeek: s.dayOfWeek,
          name: s.name,
          startTime: s.startTime,
          endTime: s.endTime,
          capacity: s.capacity,
          isActive: s.isActive,
        }));

      const updated = await api.admin.updateShifts(payload);
      setShifts(updated.map((s: Shift) => ({ ...s })));
      onSaved?.(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: any) {
      setSaveError(err.message || "Fehler beim Speichern");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="max-w-2xl">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
        Öffnungszeiten
      </h3>

      <div className="space-y-1">
        {DAY_NAMES.map((dayLabel, dayIndex) => {
          const open = isDayOpen(dayIndex);
          const dayEntries = dayShifts(dayIndex);

          return (
            <div
              key={dayIndex}
              className="py-4 border-b border-[var(--color-surface-container-low)] last:border-0"
            >
              {/* Day header */}
              <div className="flex items-center gap-3 mb-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={open}
                  aria-label={`${dayLabel} ${open ? "geöffnet" : "geschlossen"}`}
                  onClick={() => toggleDay(dayIndex)}
                  className={cn(
                    "relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors",
                    open
                      ? "bg-[var(--color-primary)]"
                      : "bg-[var(--color-outline-variant)]"
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                      open ? "translate-x-4" : "translate-x-0.5"
                    )}
                  />
                </button>
                <span className="w-28 text-sm font-medium text-[var(--color-on-surface)]">
                  {dayLabel}
                </span>
                {!open && (
                  <span className="text-sm text-[var(--color-outline)] italic">
                    Geschlossen
                  </span>
                )}
              </div>

              {/* Shifts */}
              {open && (
                <div className="ml-12 space-y-3">
                  {dayEntries.length > 0 && (
                    <div className="grid grid-cols-[1fr_100px_100px_80px] gap-2 pr-9">
                      {(["Bezeichnung", "Von", "Bis", capacityUnit === "tables" ? "Tische" : "Plätze"] as const).map(h => (
                        <span
                          key={h}
                          className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]"
                        >
                          {h}
                        </span>
                      ))}
                    </div>
                  )}
                  {dayEntries.map(shift => {
                    const key = getKey(shift);
                    const endNextDay = isNextDay(shift.endTime);
                    return (
                      <div key={key} className="flex items-start gap-3">
                        <div className="flex-1 grid grid-cols-[1fr_100px_100px_80px] gap-2 items-start">
                          <Input
                            placeholder="z.B. Mittagstisch"
                            value={shift.name}
                            onChange={e => updateShift(key, "name", e.target.value)}
                            error={errors[`${key}.name`]}
                          />
                          <TimeInput
                            value={shift.startTime}
                            onChange={v => updateShift(key, "startTime", v)}
                            error={errors[`${key}.startTime`]}
                          />
                          <div className="flex flex-col gap-1">
                            <TimeInput
                              value={toDisplayTime(shift.endTime)}
                              onChange={v => updateShift(key, "endTime", toStorageTime(v, endNextDay))}
                              error={errors[`${key}.endTime`] || errors[`${key}.overlap`]}
                            />
                            <label className="flex items-center gap-1 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={endNextDay}
                                onChange={e => {
                                  const display = toDisplayTime(shift.endTime);
                                  updateShift(key, "endTime", toStorageTime(display, e.target.checked));
                                }}
                                className="w-3 h-3 rounded accent-[var(--color-primary)]"
                              />
                              <span className="text-[10px] text-[var(--color-outline)]">+1 Tag</span>
                            </label>
                          </div>
                          <Input
                            type="number"
                            min={1}
                            value={shift.capacity}
                            onChange={e => updateShift(key, "capacity", parseInt(e.target.value) || 0)}
                            error={errors[`${key}.capacity`]}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeShift(key)}
                          className="mt-2 p-1 text-[var(--color-outline)] hover:text-[var(--color-error)] transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => addShift(dayIndex)}
                    className="flex items-center gap-1.5 text-sm text-[var(--color-primary)] hover:underline"
                  >
                    <Plus className="w-4 h-4" />
                    Schicht hinzufügen
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {saveError && (
        <p className="text-sm text-[var(--color-error)] mt-4">{saveError}</p>
      )}

      <div className="mt-6">
        <Button
          onClick={save}
          disabled={saved || saving}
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
      </div>
    </section>
  );
}
