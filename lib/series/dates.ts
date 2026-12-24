/** The days of a series. Pure: calendar days only, so a change of the clocks moves nothing. */
import { addDaysStr } from "@/lib/dates";

export const SERIES_INTERVALS = [1, 2, 4] as const;
export type SeriesInterval = (typeof SERIES_INTERVALS)[number];

/** How far ahead the dates of a series are made: half a year. */
export const SERIES_AHEAD_DAYS = 182;

/** Every date of the series in [from, to], counted from `startDate`. */
export function seriesDates(startDate: string, intervalWeeks: number, from: string, to: string): string[] {
  const dates: string[] = [];
  for (let date = startDate; date <= to; date = addDaysStr(date, intervalWeeks * 7)) {
    if (date >= from) dates.push(date);
  }
  return dates;
}

/** The last day to make now: half a year ahead of today, or the end of the series. */
export function seriesHorizon(today: string, until: string | null): string {
  const ahead = addDaysStr(today, SERIES_AHEAD_DAYS);
  return until && until < ahead ? until : ahead;
}
