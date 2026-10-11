/**
 * Lanes for the rows of the occupancy view (AO2-08). A row draws its visits
 * as marks along one line. Two marks that would cover each other go into
 * lanes stacked within the row, so none hides another:
 *  - in the "Ohne Tisch" row, parties without a table whose times overlap;
 *  - in the week and the month, where a day is a few dozen pixels and every
 *    visit is a mark of at least a few pixels, visits close together.
 * A row whose marks do not touch keeps one lane and looks as before.
 */
export interface LaneItem {
  id: string;
  /** Where the mark starts and ends, in pixels along the row. */
  start: number;
  end: number;
}

export interface Lanes {
  /** The lane of each mark, 0 on top. */
  laneOf: Map<string, number>;
  /** How many lanes the row needs (1 when it has no marks). */
  count: number;
}

/**
 * Puts each mark into the first lane where it fits after the last mark
 * there, in the order of their starts. `minWidth` is the narrowest a mark is
 * drawn: a mark covers [start, max(end, start + minWidth)]. Marks that only
 * touch share a lane.
 */
export function stackLanes(items: readonly LaneItem[], minWidth = 0): Lanes {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const laneEnds: number[] = [];
  const laneOf = new Map<string, number>();
  for (const item of sorted) {
    const end = Math.max(item.end, item.start + minWidth);
    // A small tolerance, so marks that meet exactly are not pushed apart by rounding.
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.start + 0.01);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    laneOf.set(item.id, lane);
  }
  return { laneOf, count: Math.max(1, laneEnds.length) };
}
