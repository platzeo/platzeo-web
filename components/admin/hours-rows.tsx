"use client";

import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { cn } from "@/lib/utils";
import { parseNumberInput } from "@/lib/number-input";

/**
 * The opening times of one day as editable rows: used for the weekdays and
 * for single dates, so both are entered the same way.
 */

/** A shift in the editor. `key` is stable while editing (id or a temp id). */
export interface HoursRow {
  key: string;
  name: string;
  startTime: string;
  /** Past midnight with 24 hours added: "25:30". */
  endTime: string;
  /** Guests that may arrive online at one start time, as typed; "" for no limit. */
  limit: string;
  /** False = paused: kept, but the day offers no slots from it. */
  isActive: boolean;
}

/** A stored shift, of the week or of a single date. */
export interface StoredHours {
  name?: string;
  startTime: string;
  endTime: string;
  guestsPerStart?: number | null;
  isActive?: boolean;
}

export type HoursErrors = Record<string, string>;

const LIMIT_RULE = { min: 1, max: 1000 } as const;

let nextTempId = 1;
const tempKey = () => `new-${nextTempId++}`;

export function toHoursRow(s: StoredHours, key: string = tempKey()): HoursRow {
  return {
    key,
    name: s.name ?? "",
    startTime: s.startTime,
    endTime: s.endTime,
    limit: s.guestsPerStart == null ? "" : String(s.guestsPerStart),
    isActive: s.isActive ?? true,
  };
}

/** The same rows for another day. */
export function copyHours(rows: readonly HoursRow[]): HoursRow[] {
  return rows.map((r) => ({ ...r, key: tempKey() }));
}

export function hoursPayload(row: HoursRow) {
  const limit = parseNumberInput(row.limit, LIMIT_RULE);
  return {
    name: row.name.trim(),
    startTime: row.startTime,
    endTime: row.endTime,
    // A refused number stays as typed: `validateHours` holds the save back.
    guestsPerStart: limit.ok ? limit.value : row.limit,
  };
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Check if endTime is an extended time (past midnight, hours 24-47) */
function isNextDay(time: string): boolean {
  return (parseInt(time.split(":")[0]) || 0) >= 24;
}

/** Convert extended time (e.g. "25:30") to display time (e.g. "01:30") */
function toDisplayTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (h >= 24) return `${String(h - 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return time;
}

/** Convert display time + next day flag to storage time */
function toStorageTime(displayTime: string, nextDay: boolean): string {
  if (!nextDay) return displayTime;
  const [h, m] = displayTime.split(":").map(Number);
  return `${String(h + 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** What is wrong with the rows of one day, by "<key>.<field>". */
export function validateHours(rows: readonly HoursRow[]): HoursErrors {
  const errors: HoursErrors = {};
  for (const s of rows) {
    if (s.name.trim().length > 100) errors[`${s.key}.name`] = "Höchstens 100 Zeichen";
    if (!s.startTime) errors[`${s.key}.startTime`] = "Erforderlich";
    if (!s.endTime) errors[`${s.key}.endTime`] = "Erforderlich";
    if (s.startTime && s.endTime && timeToMinutes(s.endTime) <= timeToMinutes(s.startTime)) {
      errors[`${s.key}.endTime`] = "Muss nach Startzeit liegen";
    }
    const limit = parseNumberInput(s.limit, LIMIT_RULE);
    if (!limit.ok) errors[`${s.key}.limit`] = limit.message;
    const overlaps = rows.some(
      (o) =>
        o !== s &&
        timeToMinutes(s.startTime) < timeToMinutes(o.endTime) &&
        timeToMinutes(o.startTime) < timeToMinutes(s.endTime),
    );
    if (overlaps) errors[`${s.key}.overlap`] = "Überschneidung mit einer anderen Öffnungszeit";
  }
  return errors;
}

/** A further shift: an hour after the last one, 11:00 to 14:00 as the first. */
export function nextShift(rows: readonly HoursRow[]): HoursRow {
  const last = [...rows].sort((a, b) => timeToMinutes(a.endTime) - timeToMinutes(b.endTime)).pop();
  const afterLast = last ? timeToMinutes(last.endTime) + 60 : 11 * 60;
  const from = afterLast <= 21 * 60 ? afterLast : 11 * 60;
  const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return toHoursRow({ startTime: fmt(from), endTime: fmt(Math.min(from + 180, 23 * 60 + 59)) });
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
      <label htmlFor={id} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
        {label}
      </label>
      <input
        id={id}
        type="time"
        value={value || "00:00"}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        className={cn(
          "input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent disabled:opacity-60",
          error && "border-b-[var(--color-error)] bg-[var(--color-error-container)]/20 px-2",
        )}
      />
      {error && <p className="text-xs text-[var(--color-error)] mt-0.5">{error}</p>}
    </div>
  );
}

const CHECK_LABEL =
  "flex items-center gap-2 min-h-8 pointer-coarse:min-h-11 text-xs text-[var(--color-on-surface-variant)] cursor-pointer select-none";

export function HoursRows({
  rows,
  errors,
  disabled = false,
  day,
  canPause = false,
  onChange,
  onRemove,
  onAdd,
}: {
  rows: readonly HoursRow[];
  errors: HoursErrors;
  disabled?: boolean;
  /** The day the rows belong to, for screen readers: "Montag". */
  day: string;
  /** Offer to pause a shift (the weekly hours). */
  canPause?: boolean;
  onChange: (key: string, patch: Partial<HoursRow>) => void;
  /** Missing for the only row of a day that cannot be empty. */
  onRemove?: (key: string) => void;
  onAdd: () => void;
}) {
  return (
    <div className="space-y-4">
      {rows.map((shift, position) => (
        <ShiftFields
          key={shift.key}
          shift={shift}
          position={position}
          errors={errors}
          disabled={disabled}
          day={day}
          canPause={canPause}
          onChange={(patch) => onChange(shift.key, patch)}
          onRemove={onRemove && !disabled ? () => onRemove(shift.key) : undefined}
        />
      ))}
      {!disabled && (
        <button
          type="button"
          onClick={onAdd}
          className="flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Öffnungszeit hinzufügen
        </button>
      )}
    </div>
  );
}

function ShiftFields({
  shift,
  position,
  errors,
  disabled,
  day,
  canPause,
  onChange,
  onRemove,
}: {
  shift: HoursRow;
  position: number;
  errors: HoursErrors;
  disabled: boolean;
  day: string;
  canPause: boolean;
  onChange: (patch: Partial<HoursRow>) => void;
  onRemove?: () => void;
}) {
  const uid = useId();
  const error = (field: string) => errors[`${shift.key}.${field}`];
  const endNextDay = isNextDay(shift.endTime);
  // What is set, or wrong, is not hidden behind "Mehr".
  const [opened, setOpened] = useState(shift.limit !== "" || !shift.isActive);
  const more = opened || !!error("limit");
  const title = shift.name.trim() || String(position + 1);

  return (
    <div className={cn(position > 0 && "pt-4 border-t border-[var(--color-surface-container-low)]")}>
      {/* Narrow column: name on its own line, then times and delete. Wide
          column: one row. */}
      <div className="grid grid-cols-[1fr_1fr_2.5rem] @xl:grid-cols-[minmax(9rem,1fr)_6.5rem_6.5rem_2.5rem] gap-x-3 gap-y-3 items-start">
        <div className="col-span-3 @xl:col-span-1 min-w-0">
          <Input
            id={`${uid}-name`}
            label="Bezeichnung (optional)"
            placeholder="z.B. Mittagstisch"
            maxLength={100}
            disabled={disabled}
            value={shift.name}
            onChange={(e) => onChange({ name: e.target.value })}
            error={error("name")}
            aria-invalid={error("name") ? true : undefined}
          />
        </div>
        <TimeInput
          id={`${uid}-start`}
          label="Von"
          disabled={disabled}
          value={shift.startTime}
          onChange={(v) => onChange({ startTime: v })}
          error={error("startTime")}
        />
        <TimeInput
          id={`${uid}-end`}
          label="Bis"
          disabled={disabled}
          value={toDisplayTime(shift.endTime)}
          onChange={(v) => onChange({ endTime: toStorageTime(v, endNextDay) })}
          error={error("endTime") || error("overlap")}
        />
        {onRemove ? (
          <button
            type="button"
            aria-label={`Öffnungszeit ${title} am ${day} löschen`}
            title="Öffnungszeit löschen"
            onClick={onRemove}
            className="mt-5 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:text-[var(--color-error)] hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        ) : (
          <span />
        )}
      </div>

      <div className="mt-2 flex items-center gap-x-5 gap-y-1 flex-wrap">
        <label className={CHECK_LABEL}>
          <input
            type="checkbox"
            checked={endNextDay}
            disabled={disabled}
            onChange={(e) => onChange({ endTime: toStorageTime(toDisplayTime(shift.endTime), e.target.checked) })}
            className="w-4 h-4 rounded accent-[var(--color-primary)]"
          />
          Endet am Folgetag
        </label>
        {more && canPause && (
          <label className={CHECK_LABEL}>
            <input
              type="checkbox"
              checked={!shift.isActive}
              disabled={disabled}
              onChange={(e) => onChange({ isActive: !e.target.checked })}
              className="w-4 h-4 rounded accent-[var(--color-primary)]"
            />
            Pausiert, online nicht buchbar
          </label>
        )}
        {!more && (
          <button
            type="button"
            aria-label={`Mehr zu ${title} am ${day}`}
            aria-expanded={false}
            onClick={() => setOpened(true)}
            className="min-h-8 pointer-coarse:min-h-11 text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer"
          >
            Mehr
          </button>
        )}
      </div>

      {more && (
        <div className="mt-2 max-w-[16rem]">
          <NumberInput
            id={`${uid}-limit`}
            label="Online-Gäste je Startzeit"
            placeholder="unbegrenzt"
            {...LIMIT_RULE}
            disabled={disabled}
            text={shift.limit}
            onText={(limit) => onChange({ limit })}
            error={error("limit")}
          />
        </div>
      )}
    </div>
  );
}
