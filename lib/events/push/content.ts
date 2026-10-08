/**
 * What a push notification says. German, short, and no more personal data
 * than a name and a time: a notification is shown on a lock screen. Pure.
 */
import type { PushKind } from "../record";

export type PushPayload = { guestName: string; date: string; time: string; partySize: number };

export type PushContent = {
  title: string;
  body: string;
  /** What the app needs to open the right screen. */
  data: Record<string, string>;
  collapseKey: string;
};

const WEEKDAYS = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."];

/** "Fr., 12.10." from "2026-10-12"; "heute" when it is `today`. */
export function pushDate(date: string, today: string): string {
  if (date === today) return "heute";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return "";
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
  return `${weekday}, ${m[3]}.${m[2]}.`;
}

function persons(n: number): string {
  return n === 1 ? "1 Person" : `${n} Personen`;
}

const TITLES: Record<PushKind, string> = {
  "reservation.created": "Neue Reservierung",
  "reservation.cancelled": "Reservierung storniert",
  "reservation.arrived": "Gast ist da",
};

export function pushContent(
  kind: PushKind,
  payload: PushPayload,
  ids: { reservationId: string; restaurantId: string },
  today: string,
): PushContent {
  const time = `${payload.time.slice(0, 5)} Uhr`;
  const name = payload.guestName || "Gast";
  const when = pushDate(payload.date, today);
  const body =
    kind === "reservation.arrived"
      ? `${name} · ${time} · ${persons(payload.partySize)}`
      : `${name} · ${when ? `${when}, ` : ""}${time} · ${persons(payload.partySize)}`;
  return {
    title: TITLES[kind],
    body,
    data: {
      type: kind,
      reservationId: ids.reservationId,
      restaurantId: ids.restaurantId,
      date: payload.date,
      time: payload.time.slice(0, 5),
    },
    // A later notification about the same reservation replaces the earlier one.
    collapseKey: `reservation-${ids.reservationId}`,
  };
}

/** Preference that switches a kind of notification on or off. */
export const PREFERENCE_FOR_KIND = {
  "reservation.created": "newReservation",
  "reservation.cancelled": "cancellation",
  "reservation.arrived": "guestArrival",
} as const satisfies Record<PushKind, string>;
