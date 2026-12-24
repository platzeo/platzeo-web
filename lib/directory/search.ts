/**
 * What a guest looks for: the parameters of the directory's addresses, and
 * the links they lead to. Pure, used on both sides.
 */
import { addDaysStr, dateStrInTz, isDateStr, minuteOfDayInTz } from "@/lib/dates";
import { storedGuestLang, type GuestLang } from "@/lib/guest-language";

export type SearchParams = Record<string, string | string[] | undefined>;

export interface TableSearch {
  /** Town, name or kitchen. */
  query: string;
  date: string;
  time: string;
  partySize: number;
  page: number;
  lang: GuestLang;
}

export const MOST_GUESTS = 20;
const FIRST_TIME = 11 * 60;
const LAST_TIME = 22 * 60;
const DINNER = 19 * 60;
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const TIME_CHOICES = Array.from({ length: (LAST_TIME - FIRST_TIME) / 30 + 1 }, (_, i) => clock(FIRST_TIME + i * 30));

/** Tonight at seven; later in the evening the next half hour, and after ten tomorrow. */
export function defaultMoment(now: Date = new Date()): { date: string; time: string } {
  const today = dateStrInTz(now);
  const next = Math.ceil((minuteOfDayInTz(now) + 1) / 30) * 30;
  if (next > LAST_TIME) return { date: addDaysStr(today, 1), time: clock(DINNER) };
  return { date: today, time: clock(Math.max(DINNER, next)) };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** Whatever the address says, a search that can be answered. */
export function readSearch(params: SearchParams, now: Date = new Date()): TableSearch {
  const standard = defaultMoment(now);
  const date = first(params.datum);
  const time = first(params.zeit);
  const partySize = Number(first(params.personen));
  const page = Number(first(params.seite));
  const dateOk = isDateStr(date) && date >= dateStrInTz(now) && date <= addDaysStr(dateStrInTz(now), 730);
  return {
    query: first(params.suche).slice(0, 80),
    date: dateOk ? date : standard.date,
    time: TIME_CHOICES.includes(time) ? time : dateOk && date !== standard.date ? clock(DINNER) : standard.time,
    partySize: Number.isInteger(partySize) && partySize >= 1 && partySize <= MOST_GUESTS ? partySize : 2,
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
    lang: storedGuestLang(first(params.lang)) ?? "de",
  };
}

/** An address of the directory. Without `search` it is the plain page, in the language alone. */
export function directoryPath(
  path: string,
  { lang, ...search }: Partial<TableSearch> & { lang: GuestLang },
): string {
  const query = new URLSearchParams();
  if (search.query) query.set("suche", search.query);
  if (search.date) query.set("datum", search.date);
  if (search.time) query.set("zeit", search.time);
  if (search.partySize) query.set("personen", String(search.partySize));
  if (search.page && search.page > 1) query.set("seite", String(search.page));
  if (lang !== "de") query.set("lang", lang);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export const restaurantPath = (entry: { slug: string; town: { slug: string } }) =>
  `/restaurants/${entry.town.slug}/${entry.slug}`;

/** The booking page with the table filled in, marked as coming from the directory (`from`). */
export function bookingLink(
  origin: string,
  { date, time, partySize, lang }: { date?: string; time?: string; partySize?: number; lang: GuestLang },
): string {
  const query = new URLSearchParams();
  if (date) query.set("date", date);
  if (time) query.set("time", time);
  if (partySize) query.set("partySize", String(partySize));
  query.set("lang", lang);
  query.set("from", "directory");
  return `${origin}/?${query}`;
}
