// Error codes + guest-facing messages for the public booking API
// (app/api/booking/[slug]/**). Every error response is
// `{ error: <message in the restaurant's bookingLanguage>, code, params? }`
// so the client can either show `error` verbatim or re-translate by `code`
// via lib/booking-i18n (translateBookingError).
//
// This module is intentionally dependency-free so it can be imported from
// route handlers, lib/availability and client components alike.

export type BookingLang = "de" | "en";

export const BOOKING_ERROR_CODES = [
  // generic / request
  "RESTAURANT_NOT_FOUND",
  "BOOKING_DISABLED",
  "RATE_LIMITED",
  "INVALID_JSON",
  "VALIDATION_FAILED",
  "MISSING_PARAMETERS",
  "INVALID_PARAMETERS",
  "INTERNAL_ERROR",
  // date / party size
  "INVALID_DATE",
  "DATE_IN_PAST",
  "INVALID_PARTY_SIZE",
  "PARTY_SIZE_TOO_LARGE",
  "TOO_SOON",
  "TOO_FAR_AHEAD",
  // slot
  "RESTAURANT_CLOSED",
  "OUTSIDE_OPENING_HOURS",
  "SLOT_NOT_AVAILABLE",
  "NO_TABLES_AVAILABLE",
  "NO_TABLES_FOR_PARTY_SIZE",
  "EVENT_BLOCKED",
  "CUSTOM_FIELD_REQUIRED",
  // manage / verify
  "TOKEN_REQUIRED",
  "TOKEN_INVALID",
  "TOKEN_EXPIRED",
  "ALREADY_VERIFIED",
  "RESERVATION_NOT_FOUND",
  "INVALID_ACTION",
  "ALREADY_CANCELLED",
  "CANCELLATION_NOT_ALLOWED",
  "CANCELLATION_TOO_LATE",
  // resources (activities)
  "RESOURCE_NOT_FOUND",
  "RESOURCE_CLOSED",
  "RESOURCE_INVALID_RANGE",
  "RESOURCE_DURATION_OUT_OF_RANGE",
  "RESOURCE_PARTY_SIZE_TOO_LARGE",
  "RESOURCE_SLOT_TAKEN",
  "RESOURCE_BLOCKED",
  "RESOURCE_LINKED_RESERVATION_INVALID",
  // events
  "EVENT_NOT_FOUND",
  "EVENT_SIGNUP_DISABLED",
  "EVENT_SIGNUP_CLOSED",
  "EVENT_SOLD_OUT",
] as const;

export type BookingErrorCode = (typeof BOOKING_ERROR_CODES)[number];

export type BookingErrorParams = Record<string, string | number>;

export type BookingErrorMessage = string | ((p: BookingErrorParams) => string);

export type BookingErrorMessages = Record<BookingErrorCode, BookingErrorMessage>;

const num = (v: string | number | undefined, fallback = 0): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const str = (v: string | number | undefined): string => (v == null ? "" : String(v));

const DE: BookingErrorMessages = {
  RESTAURANT_NOT_FOUND: "Restaurant nicht gefunden",
  BOOKING_DISABLED: "Online-Reservierungen sind derzeit nicht möglich",
  RATE_LIMITED: "Zu viele Anfragen – bitte versuchen Sie es in Kürze erneut",
  INVALID_JSON: "Ungültige Anfrage",
  VALIDATION_FAILED: "Bitte überprüfen Sie Ihre Eingaben",
  MISSING_PARAMETERS: "Erforderliche Angaben fehlen",
  INVALID_PARAMETERS: "Ungültige Angaben",
  INTERNAL_ERROR: "Ein unerwarteter Fehler ist aufgetreten – bitte versuchen Sie es erneut",

  INVALID_DATE: "Ungültiges Datum",
  DATE_IN_PAST: "Das gewählte Datum liegt in der Vergangenheit",
  INVALID_PARTY_SIZE: "Ungültige Personenanzahl",
  PARTY_SIZE_TOO_LARGE: (p) =>
    p.max != null
      ? `Maximal ${num(p.max)} ${num(p.max) === 1 ? "Person" : "Personen"} pro Reservierung`
      : "Die gewählte Personenzahl ist zu groß",
  TOO_SOON: (p) =>
    p.hours != null && num(p.hours) > 0
      ? `Reservierungen sind nur bis ${num(p.hours)} ${num(p.hours) === 1 ? "Stunde" : "Stunden"} im Voraus möglich – bitte wählen Sie eine spätere Zeit`
      : "Diese Uhrzeit liegt zu kurzfristig – bitte wählen Sie eine spätere Zeit",
  TOO_FAR_AHEAD: (p) =>
    p.days != null
      ? `Reservierungen sind maximal ${num(p.days)} ${num(p.days) === 1 ? "Tag" : "Tage"} im Voraus möglich`
      : "Das gewählte Datum liegt zu weit in der Zukunft",

  RESTAURANT_CLOSED: "An diesem Tag ist das Restaurant geschlossen",
  OUTSIDE_OPENING_HOURS: "Zu dieser Uhrzeit ist keine Reservierung möglich",
  SLOT_NOT_AVAILABLE: "Diese Uhrzeit ist leider nicht mehr verfügbar",
  NO_TABLES_AVAILABLE: "Für diese Uhrzeit ist leider kein Tisch mehr frei",
  NO_TABLES_FOR_PARTY_SIZE: "Für diese Personenanzahl ist kein Tisch verfügbar",
  EVENT_BLOCKED: "Zu dieser Zeit findet eine Veranstaltung statt",
  CUSTOM_FIELD_REQUIRED: (p) => `Bitte füllen Sie das Feld „${str(p.label)}“ aus`,

  TOKEN_REQUIRED: "Kein Token angegeben",
  TOKEN_INVALID: "Dieser Link ist ungültig oder abgelaufen",
  TOKEN_EXPIRED: "Dieser Link ist abgelaufen",
  ALREADY_VERIFIED: "Diese Reservierung wurde bereits bestätigt",
  RESERVATION_NOT_FOUND: "Reservierung nicht gefunden",
  INVALID_ACTION: "Ungültige Aktion",
  ALREADY_CANCELLED: "Diese Reservierung wurde bereits storniert",
  CANCELLATION_NOT_ALLOWED: "Diese Reservierung kann nicht mehr storniert werden",
  CANCELLATION_TOO_LATE: (p) =>
    p.hours != null
      ? `Eine Stornierung ist nur bis ${num(p.hours)} ${num(p.hours) === 1 ? "Stunde" : "Stunden"} vor dem Termin möglich`
      : "Eine Stornierung ist zu diesem Zeitpunkt nicht mehr möglich",

  RESOURCE_NOT_FOUND: "Aktivität nicht verfügbar",
  RESOURCE_CLOSED: "An diesem Tag ist keine Buchung möglich",
  RESOURCE_INVALID_RANGE: "Ungültiger Zeitraum",
  RESOURCE_DURATION_OUT_OF_RANGE: (p) =>
    `Die Dauer muss zwischen ${num(p.min)} und ${num(p.max)} Minuten liegen`,
  RESOURCE_PARTY_SIZE_TOO_LARGE: (p) =>
    `Maximal ${num(p.max)} ${num(p.max) === 1 ? "Person" : "Personen"}`,
  RESOURCE_SLOT_TAKEN: "Dieser Zeitraum ist bereits belegt",
  RESOURCE_BLOCKED: "Dieser Zeitraum ist gesperrt",
  RESOURCE_LINKED_RESERVATION_INVALID: "Ungültige verknüpfte Reservierung",

  EVENT_NOT_FOUND: "Veranstaltung nicht gefunden",
  EVENT_SIGNUP_DISABLED: "Für diese Veranstaltung ist keine Anmeldung möglich",
  EVENT_SIGNUP_CLOSED: "Der Anmeldeschluss ist bereits erreicht",
  EVENT_SOLD_OUT: "Diese Veranstaltung ist ausgebucht",
};

const EN: BookingErrorMessages = {
  RESTAURANT_NOT_FOUND: "Restaurant not found",
  BOOKING_DISABLED: "Online reservations are currently not available",
  RATE_LIMITED: "Too many requests – please try again in a moment",
  INVALID_JSON: "Invalid request",
  VALIDATION_FAILED: "Please check your details",
  MISSING_PARAMETERS: "Required details are missing",
  INVALID_PARAMETERS: "Invalid details",
  INTERNAL_ERROR: "Something went wrong – please try again",

  INVALID_DATE: "Invalid date",
  DATE_IN_PAST: "The selected date is in the past",
  INVALID_PARTY_SIZE: "Invalid party size",
  PARTY_SIZE_TOO_LARGE: (p) =>
    p.max != null
      ? `Maximum ${num(p.max)} ${num(p.max) === 1 ? "guest" : "guests"} per reservation`
      : "The selected party size is too large",
  TOO_SOON: (p) =>
    p.hours != null && num(p.hours) > 0
      ? `Reservations must be made at least ${num(p.hours)} ${num(p.hours) === 1 ? "hour" : "hours"} in advance – please choose a later time`
      : "This time is too soon – please choose a later time",
  TOO_FAR_AHEAD: (p) =>
    p.days != null
      ? `Reservations can be made up to ${num(p.days)} ${num(p.days) === 1 ? "day" : "days"} in advance`
      : "The selected date is too far in the future",

  RESTAURANT_CLOSED: "The restaurant is closed on this day",
  OUTSIDE_OPENING_HOURS: "Reservations are not possible at this time",
  SLOT_NOT_AVAILABLE: "This time is no longer available",
  NO_TABLES_AVAILABLE: "Unfortunately no table is available at this time",
  NO_TABLES_FOR_PARTY_SIZE: "No table is available for this party size",
  EVENT_BLOCKED: "An event is taking place at this time",
  CUSTOM_FIELD_REQUIRED: (p) => `Please fill in the field “${str(p.label)}”`,

  TOKEN_REQUIRED: "No token provided",
  TOKEN_INVALID: "This link is invalid or has expired",
  TOKEN_EXPIRED: "This link has expired",
  ALREADY_VERIFIED: "This reservation has already been confirmed",
  RESERVATION_NOT_FOUND: "Reservation not found",
  INVALID_ACTION: "Invalid action",
  ALREADY_CANCELLED: "This reservation has already been cancelled",
  CANCELLATION_NOT_ALLOWED: "This reservation can no longer be cancelled",
  CANCELLATION_TOO_LATE: (p) =>
    p.hours != null
      ? `Cancellations are only possible up to ${num(p.hours)} ${num(p.hours) === 1 ? "hour" : "hours"} before the reservation`
      : "Cancellation is no longer possible at this point",

  RESOURCE_NOT_FOUND: "Activity not available",
  RESOURCE_CLOSED: "Bookings are not possible on this day",
  RESOURCE_INVALID_RANGE: "Invalid time range",
  RESOURCE_DURATION_OUT_OF_RANGE: (p) =>
    `The duration must be between ${num(p.min)} and ${num(p.max)} minutes`,
  RESOURCE_PARTY_SIZE_TOO_LARGE: (p) =>
    `Maximum ${num(p.max)} ${num(p.max) === 1 ? "guest" : "guests"}`,
  RESOURCE_SLOT_TAKEN: "This time slot is already booked",
  RESOURCE_BLOCKED: "This time slot is not available",
  RESOURCE_LINKED_RESERVATION_INVALID: "Invalid linked reservation",

  EVENT_NOT_FOUND: "Event not found",
  EVENT_SIGNUP_DISABLED: "Sign-up is not available for this event",
  EVENT_SIGNUP_CLOSED: "The sign-up deadline has passed",
  EVENT_SOLD_OUT: "This event is sold out",
};

export const BOOKING_ERROR_MESSAGES: Record<BookingLang, BookingErrorMessages> = {
  de: DE,
  en: EN,
};

export function isBookingErrorCode(value: unknown): value is BookingErrorCode {
  return typeof value === "string" && (BOOKING_ERROR_CODES as readonly string[]).includes(value);
}

/** `restaurants.bookingLanguage` → "de" | "en" (default "de"). */
export function resolveBookingLang(lang: string | null | undefined): BookingLang {
  return lang === "en" ? "en" : "de";
}

export function bookingErrorMessage(
  code: BookingErrorCode,
  lang: string | null | undefined,
  params?: BookingErrorParams,
): string {
  const table = BOOKING_ERROR_MESSAGES[resolveBookingLang(lang)];
  const entry = table[code] ?? DE[code];
  return typeof entry === "function" ? entry(params ?? {}) : entry;
}

export interface BookingErrorBody {
  error: string;
  code: BookingErrorCode;
  params?: BookingErrorParams;
}

/** `{ error, code, params? }` – the body every booking API error carries. */
export function bookingError(
  code: BookingErrorCode,
  lang: string | null | undefined,
  params?: BookingErrorParams,
): BookingErrorBody {
  const body: BookingErrorBody = { error: bookingErrorMessage(code, lang, params), code };
  if (params && Object.keys(params).length > 0) body.params = params;
  return body;
}

/**
 * JSON error response. `extra` is merged into the body (e.g. `errors` for
 * field errors, `valid: false`, `slots: []`) and never overrides `error`/`code`.
 */
export function bookingErrorResponse(
  code: BookingErrorCode,
  status: number,
  lang: string | null | undefined,
  params?: BookingErrorParams,
  headers?: HeadersInit,
  extra?: Record<string, unknown>,
): Response {
  return Response.json(
    { ...(extra ?? {}), ...bookingError(code, lang, params) },
    headers ? { status, headers } : { status },
  );
}
