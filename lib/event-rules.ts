/**
 * Rules for events (Veranstaltungen) that the admin API and the admin page
 * share: what counts as a date, which dates fit together, which image
 * addresses are accepted, and which address to offer when one is taken.
 * Pure functions, no database.
 */
import { fromDateTimeLocalValue } from "@/lib/dates";

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/**
 * The instant an event date names, or null when it names none. Accepted: an
 * ISO date with a zone ("2026-10-30T18:00:00.000Z") and the value of a
 * date-time field ("2026-10-30T19:00"), which is read on the restaurant's
 * clock and not on the server's.
 */
export function parseEventInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  let d: Date | null = null;
  if (ISO_WITH_ZONE.test(value)) {
    d = new Date(value);
  } else if (LOCAL_DATE_TIME.test(value)) {
    d = fromDateTimeLocalValue(value);
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  // A typo in the year ("0202") is a mistake, not a date for an event.
  const year = d.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return d;
}

export const EVENT_DATE_MESSAGE = "Bitte ein gültiges Datum mit Uhrzeit eingeben.";
export const EVENT_IMAGE_MESSAGE =
  "Bitte eine Bildadresse eingeben, die mit https:// beginnt.";
/** `events.signup_capacity` is a smallint; more seats than this is a typo. */
export const EVENT_MAX_CAPACITY = 10_000;
export const EVENT_CAPACITY_MESSAGE = "Höchstens 10.000 Plätze sind möglich.";
/** Cents in an integer column: bounded so a typo cannot overflow it. */
export const EVENT_MAX_PRICE_CENTS = 1_000_000;
export const EVENT_PRICE_MESSAGE = "Der Preis darf höchstens 10.000 € betragen.";
export const EVENT_SLUG_TAKEN_MESSAGE =
  "Diese Adresse ist schon vergeben. Bitte wählen Sie eine andere.";

/**
 * An image the booking page can show: an `https://` address, or a path this
 * app serves itself ("/uploads/…"). `http://` is blocked there by the content
 * security policy, anything else is not an image address at all.
 */
export function isEventImageUrl(value: string): boolean {
  const v = value.trim();
  if (v === "" || /\s/.test(v)) return false;
  if (v.startsWith("/")) return !v.startsWith("//") && !v.includes("\\");
  if (!/^https:\/\//i.test(v)) return false;
  try {
    return new URL(v).hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * What is wrong between the dates of an event, per field. The sign-up
 * deadline has to lie before the end: afterwards nobody can come any more.
 */
export function eventDateErrors(event: {
  startsAt: Date;
  endsAt: Date;
  signupClosesAt?: Date | null;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (event.endsAt.getTime() <= event.startsAt.getTime()) {
    errors.endsAt = "Das Ende muss nach dem Beginn liegen.";
  }
  if (event.signupClosesAt && event.signupClosesAt.getTime() >= event.endsAt.getTime()) {
    errors.signupClosesAt = "Der Anmeldeschluss muss vor dem Ende der Veranstaltung liegen.";
  }
  return errors;
}

/**
 * A free address for an event whose own one is taken: first with the year
 * of the event ("weinabend-2027"), then counted ("weinabend-2", "-3", …).
 */
export function suggestEventSlug(
  slug: string,
  taken: Iterable<string>,
  year?: number | null,
  maxLength = 120,
): string {
  const used = new Set(taken);
  const join = (suffix: string) => `${slug.slice(0, maxLength - suffix.length - 1).replace(/-+$/, "")}-${suffix}`;
  if (year && !slug.endsWith(`-${year}`)) {
    const withYear = join(String(year));
    if (!used.has(withYear)) return withYear;
  }
  for (let n = 2; n < 1000; n++) {
    const counted = join(String(n));
    if (!used.has(counted)) return counted;
  }
  return join(String(Date.now()));
}

/** Seats taken: the persons of every sign-up that is not cancelled. */
export function signedUpPersons(signups: readonly { partySize: number; status: string }[]): number {
  return signups.reduce((sum, s) => (s.status === "cancelled" ? sum : sum + s.partySize), 0);
}
