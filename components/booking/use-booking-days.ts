"use client";

/**
 * The free and full days of a month and the times of a day, for the forms
 * next to the booking form (a change, a request for a group). Asks a moment
 * after the last change, so tapping "+" three times asks once.
 */
import { useEffect, useState } from "react";
import { bookingApi, type BookingDaysFilter } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import { getBookingStrings, translateBookingError, type BookingLang } from "@/lib/booking-i18n";
import { addDaysStr, isDateStr, todayStr } from "@/lib/dates";

export interface OfferedTime {
  time: string;
  available: boolean;
  requestMode: boolean;
}

const PAUSE_MS = 200;
const indexOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

export function useBookingDays({
  slug,
  lang,
  partySize,
  date,
  maxAdvanceDays,
  token,
  group,
}: {
  slug: string;
  lang: BookingLang;
  partySize: number;
  /** The chosen day, "" for none yet. */
  date: string;
  maxAdvanceDays: number | null;
  /** The manage token of the reservation that moves. */
  token?: string;
  /** Above the online maximum: the restaurant decides, so nothing is taken. */
  group: boolean;
}) {
  const [index, setIndex] = useState(() => indexOf(isDateStr(date) ? date : todayStr()));
  const [days, setDays] = useState<{ free: ReadonlySet<string>; full: ReadonlySet<string> } | null>(null);
  const [times, setTimes] = useState<{ key: string; list: OfferedTime[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const year = Math.floor(index / 12);
  const month = index % 12;

  useEffect(() => {
    let cancelled = false;
    const filter: BookingDaysFilter = { token, group: group ? "1" : undefined };
    const id = window.setTimeout(() => {
      api.booking
        .getAvailability(slug, year, month + 1, partySize, filter)
        .then((data) => {
          if (cancelled) return;
          setDays({ free: new Set(data.availableDays), full: new Set(data.fullDays ?? []) });
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setDays({ free: new Set(), full: new Set() });
          setError(err instanceof ApiError ? translateBookingError(err, lang) : getBookingStrings(lang).slotsLoadError);
        });
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [slug, token, group, year, month, partySize, lang]);

  const key = date ? `${date} ${partySize}` : "";
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const filter: BookingDaysFilter = { token, group: group ? "1" : undefined };
    const id = window.setTimeout(() => {
      api.booking
        .getSlots(slug, date, partySize, filter)
        .then((data) => !cancelled && setTimes({ key, list: data.slots ?? [] }))
        .catch(() => !cancelled && setTimes({ key, list: [] }));
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [slug, token, group, date, partySize, key]);

  const today = todayStr();
  return {
    error,
    /** null while the times of the chosen day are on their way. */
    times: times?.key === key ? times.list : null,
    busy: !days,
    /** For MonthCalendar. */
    calendar: {
      year,
      month,
      onPage: (delta: number) => setIndex((i) => i + delta),
      canPageBack: index > indexOf(today),
      canPageForward: maxAdvanceDays === null || index < indexOf(addDaysStr(today, maxAdvanceDays)),
      available: days?.free ?? NONE,
      full: days?.full ?? NONE,
    },
  };
}

const NONE: ReadonlySet<string> = new Set();
