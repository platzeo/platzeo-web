// How an event's date, time and price are written for a guest. One place for
// the card, the sign-up dialog and the page a guest returns to from the mail
// (/manage), so the three never disagree.

import { DEFAULT_TIMEZONE, dateStrInTz } from "@/lib/dates";

export type EventLang = "de" | "en";

const STRINGS = {
  de: {
    range: (date: string, from: string, to: string) => `${date}, ${from} bis ${to} Uhr`,
    rangeDays: (date: string, from: string, endDate: string, to: string) =>
      `${date}, ${from} Uhr bis ${endDate}, ${to} Uhr`,
    times: (from: string, to: string) => `${from} bis ${to} Uhr`,
    timesDays: (from: string, endDate: string, to: string) => `${from} Uhr bis ${endDate}, ${to} Uhr`,
    perPerson: (price: string) => `${price} pro Person`,
    payOnSite: (price: string) => `${price} pro Person, zahlbar vor Ort`,
  },
  en: {
    range: (date: string, from: string, to: string) => `${date}, ${from} to ${to}`,
    rangeDays: (date: string, from: string, endDate: string, to: string) =>
      `${date}, ${from} to ${endDate}, ${to}`,
    times: (from: string, to: string) => `${from} to ${to}`,
    timesDays: (from: string, endDate: string, to: string) => `${from} to ${endDate}, ${to}`,
    perPerson: (price: string) => `${price} per person`,
    payOnSite: (price: string) => `${price} per person, payable on site`,
  },
} as const;

function localeFor(lang: EventLang): string {
  return lang === "en" ? "en-GB" : "de-DE";
}

// An event takes place on the restaurant's clock; a guest in another time
// zone must not see it shifted to their own.
export function formatEventInstant(iso: string, lang: EventLang, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(localeFor(lang), { timeZone: DEFAULT_TIMEZONE, ...options }).format(new Date(iso));
}

const LONG_DATE: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };
const END_DATE: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" };
export const EVENT_CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

function parts(startsAt: string, endsAt: string, lang: EventLang) {
  const from = formatEventInstant(startsAt, lang, EVENT_CLOCK);
  const to = formatEventInstant(endsAt, lang, EVENT_CLOCK);
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const sameDay = dateStrInTz(start) === dateStrInTz(end);
  // An evening that ends after midnight is still that evening.
  const sameNight = !sameDay && end.getTime() - start.getTime() <= 18 * 3_600_000 && to <= "06:00";
  return { from, to, oneEvening: sameDay || sameNight };
}

/** "Samstag, 17. Oktober 2026, 19:00 bis 23:00 Uhr" */
export function formatEventRange(startsAt: string, endsAt: string, lang: EventLang): string {
  const t = STRINGS[lang];
  const date = formatEventInstant(startsAt, lang, LONG_DATE);
  const { from, to, oneEvening } = parts(startsAt, endsAt, lang);
  if (oneEvening) return t.range(date, from, to);
  return t.rangeDays(date, from, formatEventInstant(endsAt, lang, END_DATE), to);
}

/** The same without the day it starts on: "19:00 bis 23:00 Uhr". */
export function formatEventTimes(startsAt: string, endsAt: string, lang: EventLang): string {
  const t = STRINGS[lang];
  const { from, to, oneEvening } = parts(startsAt, endsAt, lang);
  if (oneEvening) return t.times(from, to);
  return t.timesDays(from, formatEventInstant(endsAt, lang, END_DATE), to);
}

/** "49,90 €"; null for an event without a price. */
export function formatEventPrice(cents: number | null | undefined, lang: EventLang): string | null {
  if (cents == null || cents === 0) return null;
  return new Intl.NumberFormat(localeFor(lang), { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** "49,90 € pro Person" on the card, with "zahlbar vor Ort" where the guest commits. */
export function eventPriceLine(
  cents: number | null | undefined,
  lang: EventLang,
  where: "card" | "commitment",
): string | null {
  const price = formatEventPrice(cents, lang);
  if (!price) return null;
  return where === "card" ? STRINGS[lang].perPerson(price) : STRINGS[lang].payOnSite(price);
}
