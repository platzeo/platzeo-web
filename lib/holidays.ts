/**
 * Public holidays per federal state, computed from the date of Easter.
 *
 * Next to the holidays by law the list has the days a restaurant plans like
 * one: Easter Sunday, Whit Sunday, Christmas Eve and New Year's Eve. The
 * list closes nothing; it only offers the days.
 *
 * Left out because they apply in single towns only: Corpus Christi in Saxony
 * and Thuringia, the peace festival of Augsburg. The Assumption is listed for
 * the whole of Bavaria, where most towns have it.
 *
 * Pure: dates are YYYY-MM-DD strings, no clock and no time zone.
 */
import { addDaysStr, dayOfWeekStr } from "@/lib/dates";
import type { FederalState } from "@/lib/federal-state";

const NAMES = {
  new_year: { de: "Neujahr", en: "New Year's Day" },
  epiphany: { de: "Heilige Drei Könige", en: "Epiphany" },
  womens_day: { de: "Internationaler Frauentag", en: "International Women's Day" },
  good_friday: { de: "Karfreitag", en: "Good Friday" },
  easter_sunday: { de: "Ostersonntag", en: "Easter Sunday" },
  easter_monday: { de: "Ostermontag", en: "Easter Monday" },
  labour_day: { de: "Tag der Arbeit", en: "Labour Day" },
  ascension: { de: "Christi Himmelfahrt", en: "Ascension Day" },
  whit_sunday: { de: "Pfingstsonntag", en: "Whit Sunday" },
  whit_monday: { de: "Pfingstmontag", en: "Whit Monday" },
  corpus_christi: { de: "Fronleichnam", en: "Corpus Christi" },
  assumption: { de: "Mariä Himmelfahrt", en: "Assumption Day" },
  childrens_day: { de: "Weltkindertag", en: "World Children's Day" },
  german_unity: { de: "Tag der Deutschen Einheit", en: "German Unity Day" },
  reformation: { de: "Reformationstag", en: "Reformation Day" },
  all_saints: { de: "Allerheiligen", en: "All Saints' Day" },
  repentance: { de: "Buß- und Bettag", en: "Day of Repentance and Prayer" },
  christmas_eve: { de: "Heiligabend", en: "Christmas Eve" },
  christmas_day: { de: "1. Weihnachtstag", en: "Christmas Day" },
  boxing_day: { de: "2. Weihnachtstag", en: "Boxing Day" },
  new_years_eve: { de: "Silvester", en: "New Year's Eve" },
} as const;

export type HolidayKey = keyof typeof NAMES;

export interface Holiday {
  /** YYYY-MM-DD */
  date: string;
  key: HolidayKey;
}

/** The name in the given language, "" for a key that is none. */
export function holidayName(key: unknown, lang: "de" | "en"): string {
  return typeof key === "string" && Object.hasOwn(NAMES, key) ? NAMES[key as HolidayKey][lang] : "";
}

/** Easter Sunday of a year (Gregorian calendar, anonymous algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The states a holiday is limited to; the others apply everywhere. */
const ONLY_IN: Partial<Record<HolidayKey, readonly FederalState[]>> = {
  epiphany: ["BW", "BY", "ST"],
  womens_day: ["BE", "MV"],
  corpus_christi: ["BW", "BY", "HE", "NW", "RP", "SL"],
  assumption: ["BY", "SL"],
  childrens_day: ["TH"],
  reformation: ["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"],
  all_saints: ["BW", "BY", "NW", "RP", "SL"],
  repentance: ["SN"],
};

const cache = new Map<string, Holiday[]>();

/** The holidays of a year in a state, in the order of the year. Without a state: those of the whole country. */
export function holidaysOfYear(year: number, state: FederalState | null): Holiday[] {
  const cached = cache.get(`${year}${state}`);
  if (cached) return cached;
  const easter = easterSunday(year);
  // The Wednesday before 23 November.
  const beforeNov23 = `${year}-11-22`;
  const repentance = addDaysStr(beforeNov23, -((dayOfWeekStr(beforeNov23) - 3 + 7) % 7));
  const all: Holiday[] = [
    { key: "new_year", date: `${year}-01-01` },
    { key: "epiphany", date: `${year}-01-06` },
    { key: "womens_day", date: `${year}-03-08` },
    { key: "good_friday", date: addDaysStr(easter, -2) },
    { key: "easter_sunday", date: easter },
    { key: "easter_monday", date: addDaysStr(easter, 1) },
    { key: "labour_day", date: `${year}-05-01` },
    { key: "ascension", date: addDaysStr(easter, 39) },
    { key: "whit_sunday", date: addDaysStr(easter, 49) },
    { key: "whit_monday", date: addDaysStr(easter, 50) },
    { key: "corpus_christi", date: addDaysStr(easter, 60) },
    { key: "assumption", date: `${year}-08-15` },
    { key: "childrens_day", date: `${year}-09-20` },
    { key: "german_unity", date: `${year}-10-03` },
    { key: "reformation", date: `${year}-10-31` },
    { key: "all_saints", date: `${year}-11-01` },
    { key: "repentance", date: repentance },
    { key: "christmas_eve", date: `${year}-12-24` },
    { key: "christmas_day", date: `${year}-12-25` },
    { key: "boxing_day", date: `${year}-12-26` },
    { key: "new_years_eve", date: `${year}-12-31` },
  ];
  const list = all
    .filter((h) => {
      const states = ONLY_IN[h.key];
      return !states || (state !== null && states.includes(state));
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    // Two on one day (Ascension on 1 May) are one line.
    .filter((h, i, sorted) => i === 0 || sorted[i - 1].date !== h.date);
  cache.set(`${year}${state}`, list);
  return list;
}

/** The holiday on a day, or null. `state` undefined: the country has other holidays, always null. */
export function holidayOn(date: string, state: FederalState | null | undefined): HolidayKey | null {
  if (state === undefined) return null;
  return holidaysOfYear(Number(date.slice(0, 4)), state).find((h) => h.date === date)?.key ?? null;
}
