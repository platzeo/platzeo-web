/**
 * Opening hours as an audit entry shows them: one change per weekday that
 * differs, e.g. Montag: "11:30–14:30, 17:30–22:00" → "17:30–22:00".
 * Used for the restaurant's shifts and for the hours of an activity. Pure.
 *
 * Day index 0 = Monday, as in `shifts` and `resource_opening_hours`.
 */
import { change, type Change } from "./diff";

export const WEEKDAY_NAMES = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
] as const;

const CLOSED = "geschlossen";

export type HoursRow = {
  dayOfWeek: number;
  startTime: string;
  /** May run past midnight: "25:30" is 01:30 on the next day. */
  endTime: string;
  isActive?: boolean | null;
  name?: string | null;
  guestsPerStart?: number | null;
};

function clock(time: string): string {
  const [h, m] = time.slice(0, 5).split(":");
  const hour = Number(h);
  if (!Number.isFinite(hour) || hour < 24) return time.slice(0, 5);
  return `${String(hour - 24).padStart(2, "0")}:${m} (+1 Tag)`;
}

function range(row: HoursRow): string {
  return `${clock(row.startTime)}–${clock(row.endTime)}`;
}

function sorted(rows: readonly HoursRow[]): HoursRow[] {
  return [...rows].sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime),
  );
}

/** "11:30–14:30, 17:30–22:00", or "geschlossen" without an active entry. */
function compact(rows: readonly HoursRow[]): string {
  const open = sorted(rows.filter((r) => r.isActive !== false));
  return open.length > 0 ? open.map(range).join(", ") : CLOSED;
}

/** The hours of a single date: "11:00–14:00, 17:00–22:00". */
export function hoursText(rows: readonly Omit<HoursRow, "dayOfWeek">[]): string {
  return compact(rows.map((r) => ({ ...r, dayOfWeek: 0 })));
}

/** The same with name, limit and inactive entries, for when only those differ. */
function detailed(rows: readonly HoursRow[]): string {
  if (rows.length === 0) return CLOSED;
  return sorted(rows)
    .map((r) => {
      const name = r.name?.trim() ? `${r.name.trim()} ` : "";
      const limit = r.guestsPerStart != null ? `, höchstens ${r.guestsPerStart} Gäste je Startzeit` : "";
      const inactive = r.isActive === false ? ", inaktiv" : "";
      return `${name}${range(r)}${limit}${inactive}`;
    })
    .join("; ");
}

export function hoursChanges(
  before: readonly HoursRow[],
  after: readonly HoursRow[],
): Change[] {
  const out: Change[] = [];
  WEEKDAY_NAMES.forEach((weekday, day) => {
    const b = before.filter((r) => r.dayOfWeek === day);
    const a = after.filter((r) => r.dayOfWeek === day);
    let from = compact(b);
    let to = compact(a);
    if (from === to) {
      from = detailed(b);
      to = detailed(a);
    }
    out.push(...change(weekday, from, to));
  });
  return out;
}
