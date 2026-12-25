import { DEFAULT_TIMEZONE, dateStrInTz } from "@/lib/dates";
import type { PaymentMode } from "@/lib/payments/guarantee";
import type { PaymentBrief } from "@/lib/payments/words";

export interface EventRow {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  published: boolean;
  signupEnabled: boolean;
  signupCapacity: number | null;
  signupClosesAt: string | null;
  signupPriceCents: number | null;
  paymentMode: PaymentMode;
  refundHours: number;
  /** Called off: everybody was told and paid back. */
  cancelledAt: string | null;
  blockEnabled: boolean;
  blockWholeHouse: boolean;
  blockedTableIds: string[];
  /** Sign-ups that are not cancelled. */
  signupCount?: number;
  /** The persons those sign-ups bring: what the capacity counts. */
  signupPersons?: number;
}

export interface SignupRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  partySize: number;
  notes: string | null;
  status: "pending" | "confirmed" | "cancelled";
  /** "payment": the places are held while the guest pays. */
  waitingFor: "payment" | null;
  arrivedAt: string | null;
  payment?: PaymentBrief | null;
  createdAt: string;
}

export const SIGNUP_STATUS_LABEL: Record<SignupRow["status"], string> = {
  confirmed: "Bestätigt",
  pending: "Offen",
  cancelled: "Storniert",
};

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 80)
    .replace(/-+$/, "");
}

// Every date on this page is shown on the restaurant's clock, whatever zone
// the browser is in.
const DAY_TIME: Intl.DateTimeFormatOptions = {
  timeZone: DEFAULT_TIMEZONE,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

const TIME: Intl.DateTimeFormatOptions = {
  timeZone: DEFAULT_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
};

/** "Mi., 14.10.2026, 18:00" */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", DAY_TIME);
}

/** "18:02" */
export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", TIME);

/** "Mi., 14.10.2026, 18:00 – 22:00 Uhr", with the second day when it ends on another one. */
export function formatEventTime(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const sameDay = dateStrInTz(start) === dateStrInTz(end);
  const until = sameDay ? end.toLocaleTimeString("de-DE", TIME) : end.toLocaleString("de-DE", DAY_TIME);
  return `${start.toLocaleString("de-DE", DAY_TIME)} – ${until} Uhr`;
}

export const persons = (n: number) => (n === 1 ? "1 Person" : `${n} Personen`);
export const signupsWord = (n: number) => (n === 1 ? "1 Anmeldung" : `${n} Anmeldungen`);

/** "4 von 20 Plätzen belegt" or, without a capacity, "4 Personen angemeldet". */
export function seatsLine(taken: number, capacity: number | null): string {
  if (capacity == null) return taken === 0 ? "Noch niemand angemeldet" : `${persons(taken)} angemeldet`;
  return `${taken} von ${capacity} ${capacity === 1 ? "Platz" : "Plätzen"} belegt`;
}

export function blockLine(ev: Pick<EventRow, "blockWholeHouse" | "blockedTableIds">): string {
  if (ev.blockWholeHouse) return "Ganzes Haus gesperrt";
  const n = ev.blockedTableIds.length;
  return n === 1 ? "1 Tisch gesperrt" : `${n} Tische gesperrt`;
}

/** "49,90" → 4990. null for no price, NaN for something that is no amount. */
export function parsePrice(text: string): number | null {
  const t = text.trim().replace(/\s|€/g, "");
  if (t === "") return null;
  if (!/^\d{1,12}([.,]\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(parseFloat(t.replace(",", ".")) * 100);
}

export function priceText(cents: number | null): string {
  if (cents == null) return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}
