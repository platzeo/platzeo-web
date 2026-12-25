// Error codes + guest-facing messages for the public booking API
// (app/api/booking/[slug]/**). Every error response is
// `{ error: <message in the restaurant's bookingLanguage>, code, params? }`
// so the client can either show `error` verbatim or re-translate by `code`
// via lib/booking-i18n (translateBookingError).
//
// This module imports only the names of the public holidays (pure, too), so
// it can be imported from route handlers, lib/availability and client
// components alike.

import { holidayName } from "@/lib/holidays";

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
  "PARTY_SIZE_TOO_SMALL",
  "PARTY_SIZE_TOO_LARGE",
  "SAME_DAY_CLOSED",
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
  // payment
  "GUARANTEE_REQUIRED",
  "PAYMENTS_NOT_CONFIGURED",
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
  // change by the guest
  "CHANGE_NOT_ALLOWED",
  "CHANGE_TOO_LATE",
  "CHANGE_HAS_PAYMENT",
  "CHANGE_NOTHING",
  "CHANGE_STALE",
  // waitlist
  "WAITLIST_DISABLED",
  "WAITLIST_TABLE_FREE",
  "WAITLIST_OVER",
  "OFFER_EXPIRED",
  // resources (activities)
  "RESOURCE_NOT_FOUND",
  "RESOURCE_CLOSED",
  "RESOURCE_OUTSIDE_HOURS",
  "RESOURCE_INVALID_RANGE",
  "RESOURCE_DURATION_OUT_OF_RANGE",
  "RESOURCE_DURATION_NOT_OFFERED",
  "RESOURCE_PARTY_SIZE_TOO_LARGE",
  "RESOURCE_SLOT_TAKEN",
  "RESOURCE_BLOCKED",
  "RESOURCE_LINKED_RESERVATION_INVALID",
  // events
  "EVENT_NOT_FOUND",
  "EVENT_SIGNUP_DISABLED",
  "EVENT_SIGNUP_CLOSED",
  "EVENT_SOLD_OUT",
  "TICKETS_UNAVAILABLE",
  "VOUCHER_LETTERS",
  "VOUCHER_WORDS_LONG",
  "EVENT_NOT_ENOUGH_SEATS",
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
  PARTY_SIZE_TOO_SMALL: (p) =>
    p.min != null
      ? `Online sind Reservierungen ab ${num(p.min)} Personen möglich`
      : "Die gewählte Personenzahl ist zu klein",
  SAME_DAY_CLOSED: (p) =>
    p.time && p.time !== "00:00"
      ? `Für heute waren Online-Reservierungen bis ${str(p.time)} Uhr möglich – bitte wählen Sie einen anderen Tag`
      : "Für heute sind online keine Reservierungen mehr möglich – bitte wählen Sie einen anderen Tag",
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

  RESTAURANT_CLOSED: (p) => {
    const holiday = holidayName(p.holiday, "de");
    return `An diesem Tag ist das Restaurant geschlossen${holiday ? ` (${holiday})` : ""}`;
  },
  OUTSIDE_OPENING_HOURS: "Zu dieser Uhrzeit ist keine Reservierung möglich",
  SLOT_NOT_AVAILABLE: "Diese Uhrzeit ist leider nicht mehr verfügbar",
  NO_TABLES_AVAILABLE: "Für diese Uhrzeit ist leider kein Tisch mehr frei",
  NO_TABLES_FOR_PARTY_SIZE: "Für diese Personenanzahl ist kein Tisch verfügbar",
  EVENT_BLOCKED: "Zu dieser Zeit findet eine Veranstaltung statt",
  GUARANTEE_REQUIRED: "Für diese Reservierung braucht das Restaurant eine Karte oder eine Anzahlung",
  PAYMENTS_NOT_CONFIGURED: "Zahlungen sind hier nicht eingerichtet",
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
  CHANGE_NOT_ALLOWED: "Diese Reservierung kann online nicht geändert werden. Bitte rufen Sie das Restaurant an.",
  CHANGE_TOO_LATE: (p) =>
    num(p.hours) > 0
      ? `Online können Sie bis ${num(p.hours)} ${num(p.hours) === 1 ? "Stunde" : "Stunden"} vor dem Termin ändern. Bitte rufen Sie das Restaurant an.`
      : "Eine Änderung ist online nicht mehr möglich. Bitte rufen Sie das Restaurant an.",
  CHANGE_HAS_PAYMENT:
    "Zu dieser Reservierung gehört eine Karte oder eine Anzahlung. Bitte rufen Sie das Restaurant an, um sie zu ändern.",
  CHANGE_NOTHING: "So ist Ihre Reservierung schon eingetragen",
  CHANGE_STALE: "Ihre Reservierung wurde inzwischen geändert. Bitte sehen Sie sich den neuen Stand an.",

  WAITLIST_DISABLED: "Dieses Restaurant führt online keine Warteliste",
  WAITLIST_TABLE_FREE: "In dieser Zeit ist noch ein Tisch frei. Sie können ihn direkt reservieren.",
  WAITLIST_OVER: "Dieser Eintrag auf der Warteliste besteht nicht mehr",
  OFFER_EXPIRED: "Das Angebot ist abgelaufen",

  RESOURCE_NOT_FOUND: "Aktivität nicht verfügbar",
  RESOURCE_CLOSED: "An diesem Tag ist keine Buchung möglich",
  RESOURCE_OUTSIDE_HOURS: "Zu dieser Uhrzeit ist keine Buchung möglich",
  RESOURCE_INVALID_RANGE: "Ungültiger Zeitraum",
  RESOURCE_DURATION_OUT_OF_RANGE: (p) =>
    `Die Dauer muss zwischen ${num(p.min)} und ${num(p.max)} Minuten liegen`,
  RESOURCE_DURATION_NOT_OFFERED: (p) =>
    p.step != null && num(p.step) > 0
      ? `Diese Dauer wird nicht angeboten – buchbar sind ${num(p.min)} Minuten und länger in Schritten von ${num(p.step)} Minuten`
      : "Diese Dauer wird nicht angeboten",
  RESOURCE_PARTY_SIZE_TOO_LARGE: (p) =>
    `Maximal ${num(p.max)} ${num(p.max) === 1 ? "Person" : "Personen"}`,
  RESOURCE_SLOT_TAKEN: "Dieser Zeitraum ist bereits belegt",
  RESOURCE_BLOCKED: "Dieser Zeitraum ist gesperrt",
  RESOURCE_LINKED_RESERVATION_INVALID: "Ungültige verknüpfte Reservierung",

  EVENT_NOT_FOUND: "Veranstaltung nicht gefunden",
  EVENT_SIGNUP_DISABLED: "Für diese Veranstaltung ist keine Anmeldung möglich",
  EVENT_SIGNUP_CLOSED: "Der Anmeldeschluss ist bereits erreicht",
  EVENT_SOLD_OUT: "Diese Veranstaltung ist ausgebucht",
  TICKETS_UNAVAILABLE: "Hier kann zurzeit nicht bezahlt werden. Bitte versuchen Sie es später noch einmal oder rufen Sie das Restaurant an",
  VOUCHER_LETTERS: (p) => `Diese Zeichen können wir nicht drucken: ${str(p.letters)}`,
  VOUCHER_WORDS_LONG: "Ihre Worte haben zu viele Zeilen für den Gutschein. Bitte fassen Sie sie kürzer",
  EVENT_NOT_ENOUGH_SEATS: (p) =>
    num(p.seats) === 1 ? "Es ist nur noch 1 Platz frei" : `Es sind nur noch ${num(p.seats)} Plätze frei`,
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
  PARTY_SIZE_TOO_SMALL: (p) =>
    p.min != null
      ? `Online reservations are possible for ${num(p.min)} guests or more`
      : "The selected party size is too small",
  SAME_DAY_CLOSED: (p) =>
    p.time && p.time !== "00:00"
      ? `Online reservations for today closed at ${str(p.time)} – please choose another day`
      : "Online reservations for today are closed – please choose another day",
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

  RESTAURANT_CLOSED: (p) => {
    const holiday = holidayName(p.holiday, "en");
    return `The restaurant is closed on this day${holiday ? ` (${holiday})` : ""}`;
  },
  OUTSIDE_OPENING_HOURS: "Reservations are not possible at this time",
  SLOT_NOT_AVAILABLE: "This time is no longer available",
  NO_TABLES_AVAILABLE: "Unfortunately no table is available at this time",
  NO_TABLES_FOR_PARTY_SIZE: "No table is available for this party size",
  EVENT_BLOCKED: "An event is taking place at this time",
  GUARANTEE_REQUIRED: "The restaurant needs a card or a deposit for this reservation",
  PAYMENTS_NOT_CONFIGURED: "Payments are not set up here",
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
  CHANGE_NOT_ALLOWED: "This reservation cannot be changed online. Please call the restaurant.",
  CHANGE_TOO_LATE: (p) =>
    num(p.hours) > 0
      ? `Online changes are possible up to ${num(p.hours)} ${num(p.hours) === 1 ? "hour" : "hours"} before your visit. Please call the restaurant.`
      : "Changes are no longer possible online. Please call the restaurant.",
  CHANGE_HAS_PAYMENT:
    "A card or a deposit belongs to this reservation. Please call the restaurant to change it.",
  CHANGE_NOTHING: "This is what your reservation already says",
  CHANGE_STALE: "Your reservation has been changed in the meantime. Please look at the new details.",

  WAITLIST_DISABLED: "This restaurant has no online waitlist",
  WAITLIST_TABLE_FREE: "There is still a table free at this time. You can book it right away.",
  WAITLIST_OVER: "This waitlist entry no longer exists",
  OFFER_EXPIRED: "The offer has expired",

  RESOURCE_NOT_FOUND: "Activity not available",
  RESOURCE_CLOSED: "Bookings are not possible on this day",
  RESOURCE_OUTSIDE_HOURS: "Bookings are not possible at this time",
  RESOURCE_INVALID_RANGE: "Invalid time range",
  RESOURCE_DURATION_OUT_OF_RANGE: (p) =>
    `The duration must be between ${num(p.min)} and ${num(p.max)} minutes`,
  RESOURCE_DURATION_NOT_OFFERED: (p) =>
    p.step != null && num(p.step) > 0
      ? `This duration is not offered – you can book ${num(p.min)} minutes or longer in steps of ${num(p.step)} minutes`
      : "This duration is not offered",
  RESOURCE_PARTY_SIZE_TOO_LARGE: (p) =>
    `Maximum ${num(p.max)} ${num(p.max) === 1 ? "guest" : "guests"}`,
  RESOURCE_SLOT_TAKEN: "This time slot is already booked",
  RESOURCE_BLOCKED: "This time slot is not available",
  RESOURCE_LINKED_RESERVATION_INVALID: "Invalid linked reservation",

  EVENT_NOT_FOUND: "Event not found",
  EVENT_SIGNUP_DISABLED: "Sign-up is not available for this event",
  EVENT_SIGNUP_CLOSED: "The sign-up deadline has passed",
  EVENT_SOLD_OUT: "This event is sold out",
  TICKETS_UNAVAILABLE: "Payment is not possible here right now. Please try again later or call the restaurant",
  VOUCHER_LETTERS: (p) => `We can't print these characters: ${str(p.letters)}`,
  VOUCHER_WORDS_LONG: "Your words have too many lines for the voucher. Please shorten them",
  EVENT_NOT_ENOUGH_SEATS: (p) =>
    num(p.seats) === 1 ? "Only 1 seat is left" : `Only ${num(p.seats)} seats are left`,
};

export const BOOKING_ERROR_MESSAGES: Record<BookingLang, BookingErrorMessages> = {
  de: DE,
  en: EN,
};

// ── Field errors ────────────────────────────────────────────────────
//
// A 400 VALIDATION_FAILED names the fields that are wrong. The validation
// library's own texts are English and technical ("Too big: expected string to
// have <=100 characters"), so they never leave the server: each field gets a
// code, and a message in the restaurant's booking language built from it.
// The body carries both: `errors` (field -> message, what older clients
// show) and `fieldErrors` (field -> { code, params }), which a client can
// translate into its own language with lib/booking-i18n.

export const BOOKING_FIELD_ERROR_CODES = [
  "REQUIRED",
  "TOO_LONG",
  "TOO_SHORT",
  "TOO_SMALL",
  "TOO_LARGE",
  "INVALID_EMAIL",
  "INVALID_PHONE",
  "INVALID_DATE",
  "INVALID_TIME",
  "INVALID",
] as const;

export type BookingFieldErrorCode = (typeof BOOKING_FIELD_ERROR_CODES)[number];

export interface BookingFieldError {
  code: BookingFieldErrorCode;
  params?: BookingErrorParams;
}

const FIELD_DE: Record<BookingFieldErrorCode, BookingErrorMessage> = {
  REQUIRED: "Bitte füllen Sie dieses Feld aus",
  TOO_LONG: (p) => `Höchstens ${num(p.max)} Zeichen`,
  TOO_SHORT: (p) => `Mindestens ${num(p.min)} Zeichen`,
  TOO_SMALL: (p) => `Mindestens ${num(p.min)}`,
  TOO_LARGE: (p) => `Höchstens ${num(p.max)}`,
  INVALID_EMAIL: "Bitte geben Sie eine gültige E-Mail-Adresse ein",
  INVALID_PHONE: "Bitte geben Sie eine gültige Telefonnummer ein",
  INVALID_DATE: "Ungültiges Datum",
  INVALID_TIME: "Ungültige Uhrzeit",
  INVALID: "Ungültige Eingabe",
};

const FIELD_EN: Record<BookingFieldErrorCode, BookingErrorMessage> = {
  REQUIRED: "Please fill in this field",
  TOO_LONG: (p) => `No more than ${num(p.max)} characters`,
  TOO_SHORT: (p) => `At least ${num(p.min)} characters`,
  TOO_SMALL: (p) => `At least ${num(p.min)}`,
  TOO_LARGE: (p) => `No more than ${num(p.max)}`,
  INVALID_EMAIL: "Please enter a valid e-mail address",
  INVALID_PHONE: "Please enter a valid phone number",
  INVALID_DATE: "Invalid date",
  INVALID_TIME: "Invalid time",
  INVALID: "Invalid input",
};

export const BOOKING_FIELD_ERROR_MESSAGES: Record<
  BookingLang,
  Record<BookingFieldErrorCode, BookingErrorMessage>
> = { de: FIELD_DE, en: FIELD_EN };

export function isBookingFieldErrorCode(value: unknown): value is BookingFieldErrorCode {
  return typeof value === "string" && (BOOKING_FIELD_ERROR_CODES as readonly string[]).includes(value);
}

export function bookingFieldErrorMessage(
  code: BookingFieldErrorCode,
  lang: string | null | undefined,
  params?: BookingErrorParams,
): string {
  const entry = BOOKING_FIELD_ERROR_MESSAGES[resolveBookingLang(lang)][code];
  return typeof entry === "function" ? entry(params ?? {}) : entry;
}

/** The parts of a validation issue this module reads (a Zod issue fits). */
export interface ValidationIssueLike {
  path: readonly PropertyKey[];
  code?: string;
  message?: string;
  origin?: string;
  format?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  params?: Record<string, unknown>;
}

function fieldErrorOf(issue: ValidationIssueLike, field: string): BookingFieldError {
  const explicit = issue.params?.code;
  if (isBookingFieldErrorCode(explicit)) return { code: explicit };
  const isText = issue.origin === "string";
  switch (issue.code) {
    case "invalid_type":
      // A missing value is reported as a wrong type ("received undefined").
      return { code: /received (undefined|null)$/.test(issue.message ?? "") ? "REQUIRED" : "INVALID" };
    case "too_small": {
      const min = Number(issue.minimum ?? 0);
      if (isText) return min <= 1 ? { code: "REQUIRED" } : { code: "TOO_SHORT", params: { min } };
      return issue.origin === "number" || issue.origin === "int"
        ? { code: "TOO_SMALL", params: { min } }
        : { code: "INVALID" };
    }
    case "too_big": {
      const max = Number(issue.maximum ?? 0);
      if (isText) return { code: "TOO_LONG", params: { max } };
      return issue.origin === "number" || issue.origin === "int"
        ? { code: "TOO_LARGE", params: { max } }
        : { code: "INVALID" };
    }
    case "invalid_format":
      if (issue.format === "email") return { code: "INVALID_EMAIL" };
      break;
  }
  if (field === "email") return { code: "INVALID_EMAIL" };
  if (field === "phone") return { code: "INVALID_PHONE" };
  if (field === "date") return { code: "INVALID_DATE" };
  if (field === "time") return { code: "INVALID_TIME" };
  return { code: "INVALID" };
}

/** The refusal when the restaurant asks for a phone number and none was sent, or null. */
export function phoneMissing(
  restaurant: { phoneVisible: boolean; phoneRequired: boolean },
  phone: string | undefined,
  lang: string | null | undefined,
): ReturnType<typeof bookingFieldErrors> | null {
  if (!restaurant.phoneVisible || !restaurant.phoneRequired || phone?.trim()) return null;
  return bookingFieldErrors({ issues: [{ path: ["phone"], code: "too_small", origin: "string", minimum: 1 }] }, lang);
}

/**
 * Field errors of a failed validation: the first problem of each top-level
 * field, as a code and as a message in `lang`. Spread the result into the
 * `extra` of `bookingErrorResponse("VALIDATION_FAILED", …)`.
 */
export function bookingFieldErrors(
  error: { issues: readonly ValidationIssueLike[] },
  lang: string | null | undefined,
): { errors: Record<string, string>; fieldErrors: Record<string, BookingFieldError> } {
  const errors: Record<string, string> = {};
  const fieldErrors: Record<string, BookingFieldError> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (key === undefined || key === "") continue;
    const field = String(key);
    if (fieldErrors[field]) continue;
    const found = fieldErrorOf(issue, field);
    fieldErrors[field] = found;
    errors[field] = bookingFieldErrorMessage(found.code, lang, found.params);
  }
  return { errors, fieldErrors };
}

export function isBookingErrorCode(value: unknown): value is BookingErrorCode {
  return typeof value === "string" && (BOOKING_ERROR_CODES as readonly string[]).includes(value);
}

/** `restaurants.bookingLanguage` → "de" | "en" (default "de"). */
export function resolveBookingLang(lang: string | null | undefined): BookingLang {
  return lang === "en" ? "en" : "de";
}

/**
 * The language a caller of a public booking route asks for: `?lang=de` or
 * `?lang=en` in the address (any case). Null when the address names none or
 * another one; the route then answers in the restaurant's language, as all
 * of them did before. A form shown in the other language (`/embed?lang=en`,
 * the WordPress plugin on an English website) gets its error sentences and
 * words in that language instead of carrying its own copy of every text.
 */
export function requestedBookingLang(request: Request): BookingLang | null {
  let value: string | null = null;
  try {
    value = new URL(request.url).searchParams.get("lang");
  } catch {
    return null;
  }
  const lang = value?.trim().toLowerCase();
  return lang === "de" || lang === "en" ? lang : null;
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
