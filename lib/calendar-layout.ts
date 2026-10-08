/**
 * Layout rules of the admin calendars (day, week, month, occupancy).
 *
 * Pure: no React, no DOM, no clock, so the unit tests can exercise them.
 *
 * Two questions are answered here.
 *
 *  1. Which hours does the time axis show? The opening hours of the range
 *     plus every reservation in it. A reservation that staff entered outside
 *     the shifts (a breakfast for a regular, a party after closing time) has
 *     to be on the screen like any other.
 *
 *  2. How are the reservations of one day placed next to each other? Entries
 *     that overlap in time share the width of the day in columns, as long as
 *     the columns stay wide enough to read. A busy evening needs more columns
 *     than fit; such a group is "stacked" instead: every entry becomes one
 *     line at its start time and gives way to the next entry below it, and
 *     entries that start at the same moment and find no free column are
 *     counted ("+2") instead of drawn.
 */

export const DEFAULT_DURATION_MINUTES = 90;

const DAY_MINUTES = 24 * 60;

/** "HH:MM" or "HH:MM:SS" as minutes since midnight. */
export function timeToMinutes(t: string | null | undefined): number {
  const parts = (t ?? "").split(":");
  return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
}

export interface TimedEntry {
  id: string;
  time: string;
  durationMinutes?: number | null;
}

export interface AxisShift {
  startTime: string;
  endTime: string;
  isActive?: boolean;
}

export function entryStart(e: TimedEntry): number {
  return timeToMinutes(e.time);
}

/** Planned end in minutes of the day; may lie past midnight (> 1440). */
export function entryEnd(e: TimedEntry): number {
  return entryStart(e) + (e.durationMinutes || DEFAULT_DURATION_MINUTES);
}

export interface AxisRange {
  /** First hour on the axis, 0 to 23. */
  startHour: number;
  /** Hour at which the axis ends, at most 24. */
  endHour: number;
}

/**
 * The hours a time axis has to span: the active shifts, `padHours` of air on
 * both sides, and every entry from its start to its planned end. Without an
 * active shift the `fallback` hours are used. The axis never leaves the day:
 * a party that stays past midnight is cut off at 24:00.
 */
export function axisRange(
  shifts: readonly AxisShift[],
  entries: readonly TimedEntry[],
  opts: { padHours?: number; fallback?: AxisRange } = {},
): AxisRange {
  const pad = opts.padHours ?? 1;
  let { startHour, endHour } = opts.fallback ?? { startHour: 8, endHour: 22 };

  const active = shifts.filter((s) => s.isActive !== false);
  if (active.length > 0) {
    let min = DAY_MINUTES;
    let max = 0;
    for (const s of active) {
      const start = timeToMinutes(s.startTime);
      let end = timeToMinutes(s.endTime);
      // A shift that runs past midnight ends with the day on this axis.
      if (end <= start) end = DAY_MINUTES;
      min = Math.min(min, start);
      max = Math.max(max, end);
    }
    startHour = Math.floor(min / 60) - pad;
    endHour = Math.ceil(max / 60) + pad;
  }

  for (const e of entries) {
    startHour = Math.min(startHour, Math.floor(entryStart(e) / 60));
    endHour = Math.max(endHour, Math.ceil(entryEnd(e) / 60));
  }

  startHour = Math.min(Math.max(startHour, 0), 23);
  endHour = Math.min(Math.max(endHour, startHour + 1), 24);
  return { startHour, endHour };
}

export interface PlacedEntry<T> {
  entry: T;
  /** Column inside its group of overlapping entries, 0-based. */
  lane: number;
  /** Number of columns the group is divided into. */
  lanes: number;
  /** Columns the entry covers; a stacked entry widens into free neighbours. */
  span: number;
  /** Start in minutes of the day. */
  start: number;
  /**
   * Minute at which the drawn block ends: the planned end, or in a stacked
   * group the start of the next entry in the same column.
   */
  end: number;
  /** True in a stacked group: the entry is one line, not a full block. */
  stacked: boolean;
  /** Entries of the same moment that are not drawn; shown as "+n". */
  more: number;
}

export interface LayoutOptions {
  /** How many full blocks are still readable side by side. */
  maxColumns: number;
  /**
   * Columns a stacked group may use. Entries beyond that are counted in
   * `more` of the entry they hide behind. `Infinity` draws every entry.
   */
  stackedLanes: number;
  /** Minutes on the time axis that one line of a stacked entry needs. */
  titleMinutes: number;
}

function compareEntries(a: TimedEntry, b: TimedEntry): number {
  return (
    entryStart(a) - entryStart(b) ||
    // Longer first: it becomes the left column, as in a paper diary.
    entryEnd(b) - entryEnd(a) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Place the entries of one day. The result holds the drawn entries only. */
export function layoutDay<T extends TimedEntry>(
  entries: readonly T[],
  opts: LayoutOptions,
): PlacedEntry<T>[] {
  const sorted = [...entries].sort(compareEntries);
  const out: PlacedEntry<T>[] = [];

  // A group is a run of entries that are linked by overlaps; a gap in time
  // between two groups lets each use the whole width again.
  let group: T[] = [];
  let groupEnd = -1;
  for (const e of sorted) {
    if (group.length > 0 && entryStart(e) >= groupEnd) {
      out.push(...layoutGroup(group, opts));
      group = [];
      groupEnd = -1;
    }
    group.push(e);
    groupEnd = Math.max(groupEnd, entryEnd(e));
  }
  if (group.length > 0) out.push(...layoutGroup(group, opts));
  return out;
}

function layoutGroup<T extends TimedEntry>(group: readonly T[], opts: LayoutOptions): PlacedEntry<T>[] {
  const maxColumns = Math.max(1, Math.floor(opts.maxColumns));
  const stackedLanes = Math.max(1, Math.floor(opts.stackedLanes));

  // Full blocks: an entry takes the first column that is free again.
  const columnEnds: number[] = [];
  const columns = group.map((e) => {
    let c = columnEnds.findIndex((end) => end <= entryStart(e));
    if (c === -1) c = columnEnds.length;
    columnEnds[c] = entryEnd(e);
    return c;
  });
  if (columnEnds.length <= maxColumns) {
    return group.map((entry, i) => ({
      entry,
      lane: columns[i],
      lanes: columnEnds.length,
      span: 1,
      start: entryStart(entry),
      end: entryEnd(entry),
      stacked: false,
      more: 0,
    }));
  }

  // Stacked: only the line with time and name has to stay free.
  const laneFreeAt: number[] = [];
  const lastInLane: PlacedEntry<T>[] = [];
  const placed: PlacedEntry<T>[] = [];
  for (const entry of group) {
    const start = entryStart(entry);
    let lane = laneFreeAt.findIndex((free) => free <= start);
    if (lane === -1 && laneFreeAt.length < stackedLanes) lane = laneFreeAt.length;
    if (lane === -1) {
      // No room at this moment: count it on the entry at the right edge.
      lastInLane[laneFreeAt.length - 1].more += 1;
      continue;
    }
    const above = lastInLane[lane];
    if (above) above.end = Math.min(above.end, start);
    const p: PlacedEntry<T> = {
      entry,
      lane,
      lanes: 0,
      span: 1,
      start,
      end: entryEnd(entry),
      stacked: true,
      more: 0,
    };
    laneFreeAt[lane] = start + opts.titleMinutes;
    lastInLane[lane] = p;
    placed.push(p);
  }

  const lanes = laneFreeAt.length;
  for (const p of placed) {
    p.lanes = lanes;
    // Use the columns to the right while nothing is drawn there.
    while (
      p.lane + p.span < lanes &&
      !placed.some((q) => q.lane === p.lane + p.span && q.start < p.end && p.start < q.end)
    ) {
      p.span += 1;
    }
  }
  return placed;
}

/** Most columns any group of a day's layout uses (1 for an empty day). */
export function laneCount(placed: readonly PlacedEntry<unknown>[]): number {
  return placed.reduce((max, p) => Math.max(max, p.lanes), 1);
}

/**
 * The tables of a reservation as text: "N1" or, for a combination, "N1 + N2".
 * `tableNames` comes from the week route and lists every table of the
 * reservation; `table` is the first one only.
 */
export function tableLabel(r: {
  table?: { name?: string | null } | null;
  tableNames?: readonly string[] | null;
}): string {
  const names = r.tableNames && r.tableNames.length > 0 ? r.tableNames : r.table?.name ? [r.table.name] : [];
  return names.join(" + ");
}
