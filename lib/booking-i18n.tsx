// Shared between server-rendered booking pages (web/app/[slug]/page.tsx,
// web/app/[slug]/embed/page.tsx) and the client BookingForm so the language
// the restaurant chose in the admin actually flows end-to-end.

import type { ReactNode } from "react";
import {
  BOOKING_ERROR_MESSAGES,
  bookingErrorMessage,
  bookingFieldErrorMessage,
  isBookingErrorCode,
  isBookingFieldErrorCode,
  resolveBookingLang,
  type BookingErrorCode,
  type BookingErrorMessages,
  type BookingErrorParams,
} from "@/lib/booking-errors";

export type { BookingErrorCode, BookingErrorMessages, BookingErrorParams };

export interface BookingStrings {
  bookingTitle: string;
  bookingUnavailable: string;
  /** The same words as `bookingUnavailable` (VB-002); kept for callers that ask for the embed's. */
  embedUnavailable: string;
  phoneAvailable: string;
  /** Closed panel without a phone number: the restaurant's address for mail. */
  emailAvailable: string;
  /** Closed panel without phone and e-mail: where to turn instead. */
  contactRestaurant: string;
  persons: string;
  person: string;
  date: string;
  time: string;
  next: string;
  back: string;
  reserveNow: string;
  sending: string;
  checkingAvailability: string;
  noTimes: string;
  pickAnother: string;
  noAvailability: (n: number) => string;
  tryAnotherSize: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneOptional: string;
  phoneLabel: string;
  occasionOptional: string;
  pleaseSelect: string;
  notesLabel: string;
  notesAdd: string;
  notesPlaceholder: string;
  namePlaceholderFirst: string;
  namePlaceholderLast: string;
  emailPlaceholder: string;
  summaryDate: string;
  summaryTime: string;
  summaryPersons: string;
  summaryName: string;
  summaryEmail: string;
  summaryPhone: string;
  summaryOccasion: string;
  summaryNotes: string;
  confirmTitle: string;
  confirmBodyEmail: (email: string) => ReactNode;
  pendingTitle: string;
  pendingBodyEmail: (email: string) => ReactNode;
  verifyTitle: string;
  verifyBody: (email: string) => ReactNode;
  anotherBooking: string;
  timesUhr: string;
  months: readonly string[];
  /** Monday first, as on German calendars (and ISO 8601). */
  daysShort: readonly string[];
  prevMonth: string;
  nextMonth: string;
  /** Shown under a month without a free day (the calendar stays). */
  noAvailabilityMonth: (n: number) => string;
  /** "Geschlossen: 25.12. (1. Weihnachtstag)", days as [YYYY-MM-DD, name]. */
  closedHolidays: (days: readonly (readonly [string, string])[]) => string;
  fewerPersons: string;
  morePersons: string;
  requiredFirstName: string;
  requiredLastName: string;
  requiredEmail: string;
  requiredPhone: string;
  invalidEmail: string;
  /** Line under a restaurant's own confirmation text: where the mail went. */
  mailSentTo: (email: string) => string;
  stepDateTime: string;
  stepContact: string;
  stepCheck: string;
  acceptTermsPrefix: string;
  acceptTermsLink: string;
  newsletterDefault: string;
  requiredAccept: string;
  requiredField: string;
  /** "Bitte füllen Sie das Feld „X“ aus." – names the field. */
  requiredFieldNamed: (label: string) => string;
  /** "Ändern" link next to the summary / selected slot. */
  change: string;
  /** Fallback when /slots fails without a usable message. */
  slotsLoadError: string;
  /** Fallback when /reserve fails without a usable message. */
  reserveFailed: string;
  impressum: string;
  privacy: string;
  poweredBy: string;
  /** Admin preview: sample answer shown in a text custom field. */
  previewSampleValue: string;
  /** Admin preview: sample "special requests" text. */
  previewSampleNotes: string;
  activitiesHeading: string;
  eventsHeading: string;
  /** The chosen time is taken as a request the restaurant has to accept. */
  requestNotice: string;
  /** Label of the last button for such a request. */
  requestNow: string;
  menuLink: string;
  /** Link under the booking form to the loyalty sign-up page. */
  loyaltyLink: string;
  manageLink: string;
  voucherLink: string;
  statistics: string;
  /** `ads`: one of the services measures ads too, which the guest has to know. */
  statisticsAsk: (services: string, ads: boolean) => string;
  statisticsYes: string;
  statisticsNo: string;
  /** Button under a long welcome text in the hero that shows the rest (G-32). */
  welcomeMore: string;
  /** The same button once the whole text shows. */
  welcomeLess: string;
  /** Screen readers: a step of the form that is finished. */
  stepDone: string;
  /** Server error codes → guest-facing messages (see lib/booking-errors.ts). */
  errors: BookingErrorMessages;
  htmlLang: string;
}

// Heading of the "not bookable online" panel: one wording for the booking
// page and the embed (VB-002).
const UNAVAILABLE = {
  de: "Buchung derzeit nicht verfügbar",
  en: "Booking currently unavailable",
} as const;

const STRINGS: Record<"de" | "en", BookingStrings> = {
  de: {
    bookingTitle: "Tisch reservieren",
    bookingUnavailable: UNAVAILABLE.de,
    embedUnavailable: UNAVAILABLE.de,
    phoneAvailable: "Telefonisch erreichbar:",
    emailAvailable: "Per E-Mail erreichbar:",
    contactRestaurant: "Bitte wenden Sie sich direkt an das Restaurant.",
    persons: "Personen",
    person: "Person",
    date: "Datum",
    time: "Uhrzeit",
    next: "Weiter",
    back: "Zurück",
    reserveNow: "Jetzt reservieren",
    sending: "Wird gesendet…",
    checkingAvailability: "Verfügbarkeit wird geprüft…",
    noTimes: "Keine verfügbaren Zeiten für dieses Datum.",
    pickAnother: "Bitte wählen Sie ein anderes Datum.",
    noAvailability: (n: number) =>
      `Leider sind keine Termine für ${n} ${n === 1 ? "Person" : "Personen"} verfügbar.`,
    tryAnotherSize: "Bitte versuchen Sie eine andere Personenzahl.",
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phoneOptional: "Telefon (optional)",
    phoneLabel: "Telefon",
    occasionOptional: "Anlass (optional)",
    pleaseSelect: "Bitte wählen",
    notesLabel: "Besondere Wünsche",
    notesAdd: "+ Besondere Wünsche hinzufügen",
    notesPlaceholder: "Allergien, besondere Wünsche…",
    namePlaceholderFirst: "Maria",
    namePlaceholderLast: "Müller",
    emailPlaceholder: "maria@beispiel.de",
    summaryDate: "Datum",
    summaryTime: "Zeit",
    summaryPersons: "Personen",
    summaryName: "Name",
    summaryEmail: "E-Mail",
    summaryPhone: "Telefon",
    summaryOccasion: "Anlass",
    summaryNotes: "Wünsche",
    confirmTitle: "Reservierung bestätigt!",
    confirmBodyEmail: (email: string) => (
      <>Bestätigung gesendet an <strong>{email}</strong>. Wir freuen uns auf Sie!</>
    ),
    pendingTitle: "Anfrage gesendet!",
    pendingBodyEmail: (email: string) => (
      <>Ihre Anfrage wurde gesendet. Sie erhalten eine Bestätigung an <strong>{email}</strong>.</>
    ),
    verifyTitle: "E-Mail bestätigen",
    verifyBody: (email: string) => (
      <>Wir haben Ihnen eine E-Mail an <strong>{email}</strong> gesendet. Bitte bestätigen Sie Ihre Reservierung innerhalb von 30 Minuten.</>
    ),
    anotherBooking: "Weitere Reservierung",
    timesUhr: "Uhr",
    months: [
      "Januar","Februar","März","April","Mai","Juni",
      "Juli","August","September","Oktober","November","Dezember",
    ],
    daysShort: ["Mo","Di","Mi","Do","Fr","Sa","So"],
    prevMonth: "Vorheriger Monat",
    nextMonth: "Nächster Monat",
    closedHolidays: (days) =>
      `Geschlossen: ${days.map(([d, name]) => `${Number(d.slice(8))}.${Number(d.slice(5, 7))}. (${name})`).join(", ")}`,
    noAvailabilityMonth: (n: number) =>
      `In diesem Monat ist für ${n} ${n === 1 ? "Person" : "Personen"} kein Termin frei. Bitte blättern Sie weiter oder ändern Sie die Personenzahl.`,
    fewerPersons: "Eine Person weniger",
    morePersons: "Eine Person mehr",
    requiredFirstName: "Vorname ist erforderlich",
    requiredLastName: "Nachname ist erforderlich",
    requiredEmail: "E-Mail ist erforderlich",
    requiredPhone: "Telefon ist erforderlich",
    invalidEmail: "E-Mail-Adresse ist ungültig",
    mailSentTo: (email: string) => `Eine E-Mail dazu geht an ${email}.`,
    stepDateTime: "Datum & Zeit",
    stepContact: "Kontakt",
    stepCheck: "Prüfen",
    acceptTermsPrefix: "Ich akzeptiere die ",
    acceptTermsLink: "AGB",
    newsletterDefault: "Ich möchte den Newsletter erhalten",
    requiredAccept: "Bitte stimmen Sie den AGB zu.",
    requiredField: "Dieses Feld ist erforderlich.",
    requiredFieldNamed: (label: string) => `Bitte füllen Sie das Feld „${label}“ aus.`,
    change: "Ändern",
    slotsLoadError: "Fehler beim Laden der Zeiten.",
    reserveFailed: "Reservierung fehlgeschlagen. Bitte versuchen Sie es erneut.",
    impressum: "Impressum",
    privacy: "Datenschutz",
    poweredBy: "Powered by platzeo",
    previewSampleValue: "Beispiel",
    previewSampleNotes: "Fensterplatz, wenn möglich",
    activitiesHeading: "Aktivität buchen",
    eventsHeading: "Veranstaltungen",
    requestNotice:
      "Für diese Reservierung senden Sie eine Anfrage. Das Restaurant prüft sie und bestätigt Ihnen den Tisch per E-Mail.",
    requestNow: "Anfrage senden",
    menuLink: "Speisekarte",
    loyaltyLink: "Treuekarte anfordern",
    manageLink: "Reservierung ändern oder absagen",
    voucherLink: "Gutschein verschenken",
    statistics: "Statistik",
    statisticsAsk: (services, ads) =>
      `Dürfen wir mit ${services} zählen, wie diese Seite genutzt wird${ads ? " und ob Anzeigen bei Facebook und Instagram zu Reservierungen führen" : ""}?`,
    statisticsYes: "Ja",
    statisticsNo: "Nein",
    welcomeMore: "mehr",
    welcomeLess: "weniger",
    stepDone: "erledigt",
    errors: BOOKING_ERROR_MESSAGES.de,
    htmlLang: "de",
  },
  en: {
    bookingTitle: "Reserve a table",
    bookingUnavailable: UNAVAILABLE.en,
    embedUnavailable: UNAVAILABLE.en,
    phoneAvailable: "Reach us by phone:",
    emailAvailable: "Reach us by email:",
    contactRestaurant: "Please contact the restaurant directly.",
    persons: "guests",
    person: "guest",
    date: "Date",
    time: "Time",
    next: "Next",
    back: "Back",
    reserveNow: "Book now",
    sending: "Sending…",
    checkingAvailability: "Checking availability…",
    noTimes: "No times available on this date.",
    pickAnother: "Please pick a different date.",
    noAvailability: (n: number) =>
      `No availability for ${n} ${n === 1 ? "guest" : "guests"}.`,
    tryAnotherSize: "Please try a different party size.",
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phoneOptional: "Phone (optional)",
    phoneLabel: "Phone",
    occasionOptional: "Occasion (optional)",
    pleaseSelect: "Please select",
    notesLabel: "Special requests",
    notesAdd: "+ Add special requests",
    notesPlaceholder: "Allergies, special requests…",
    namePlaceholderFirst: "Maria",
    namePlaceholderLast: "Miller",
    emailPlaceholder: "maria@example.com",
    summaryDate: "Date",
    summaryTime: "Time",
    summaryPersons: "Guests",
    summaryName: "Name",
    summaryEmail: "Email",
    summaryPhone: "Phone",
    summaryOccasion: "Occasion",
    summaryNotes: "Requests",
    confirmTitle: "Reservation confirmed!",
    confirmBodyEmail: (email: string) => (
      <>Confirmation sent to <strong>{email}</strong>. We can&apos;t wait to host you!</>
    ),
    pendingTitle: "Request sent!",
    pendingBodyEmail: (email: string) => (
      <>Your request has been sent. You&apos;ll receive a confirmation at <strong>{email}</strong>.</>
    ),
    verifyTitle: "Confirm your email",
    verifyBody: (email: string) => (
      <>We sent an email to <strong>{email}</strong>. Please confirm your reservation within 30 minutes.</>
    ),
    anotherBooking: "Another reservation",
    timesUhr: "",
    months: [
      "January","February","March","April","May","June",
      "July","August","September","October","November","December",
    ],
    daysShort: ["Mo","Tu","We","Th","Fr","Sa","Su"],
    prevMonth: "Previous month",
    nextMonth: "Next month",
    closedHolidays: (days) =>
      `Closed: ${days.map(([d, name]) => `${Number(d.slice(8))} ${STRINGS.en.months[Number(d.slice(5, 7)) - 1].slice(0, 3)} (${name})`).join(", ")}`,
    noAvailabilityMonth: (n: number) =>
      `No dates are available for ${n} ${n === 1 ? "guest" : "guests"} this month. Please try another month or change the party size.`,
    fewerPersons: "One guest fewer",
    morePersons: "One more guest",
    requiredFirstName: "First name is required",
    requiredLastName: "Last name is required",
    requiredEmail: "Email is required",
    requiredPhone: "Phone is required",
    invalidEmail: "This email address is not valid",
    mailSentTo: (email: string) => `We have sent an email to ${email}.`,
    stepDateTime: "Date & Time",
    stepContact: "Contact",
    stepCheck: "Review",
    acceptTermsPrefix: "I accept the ",
    acceptTermsLink: "terms",
    newsletterDefault: "I would like to receive the newsletter",
    requiredAccept: "Please accept the terms.",
    requiredField: "This field is required.",
    requiredFieldNamed: (label: string) => `Please fill in the field “${label}”.`,
    change: "Change",
    slotsLoadError: "Could not load available times.",
    reserveFailed: "Reservation failed. Please try again.",
    impressum: "Legal notice",
    privacy: "Privacy policy",
    poweredBy: "Powered by platzeo",
    previewSampleValue: "Example",
    previewSampleNotes: "Window table, if possible",
    activitiesHeading: "Book an activity",
    eventsHeading: "Events",
    requestNotice:
      "This reservation is a request. The restaurant will review it and confirm your table by email.",
    requestNow: "Send request",
    menuLink: "Menu",
    loyaltyLink: "Get a loyalty card",
    manageLink: "Change or cancel a reservation",
    voucherLink: "Give a voucher",
    statistics: "Statistics",
    statisticsAsk: (services, ads) =>
      `May we use ${services} to count how this page is used${ads ? " and whether ads on Facebook and Instagram lead to reservations" : ""}?`,
    statisticsYes: "Yes",
    statisticsNo: "No",
    welcomeMore: "more",
    welcomeLess: "less",
    stepDone: "done",
    errors: BOOKING_ERROR_MESSAGES.en,
    htmlLang: "en",
  },
};

export type BookingLang = keyof typeof STRINGS;

export function getBookingStrings(lang: string | null | undefined): BookingStrings {
  return lang === "en" ? STRINGS.en : STRINGS.de;
}

/**
 * Guest-facing message for a failed booking API call.
 *
 * Prefers a known `code` (re-translated into `lang`, using `params` when the
 * message needs them), then the server's own `message`/`error` string, then a
 * generic fallback. Accepts an `ApiError`, a parsed error body, a plain
 * `Error` or a string.
 */
export function translateBookingError(err: unknown, lang: string | null | undefined): string {
  const l = resolveBookingLang(lang);
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    code?: unknown;
    params?: unknown;
    message?: unknown;
    error?: unknown;
  };

  if (isBookingErrorCode(e.code)) {
    const entry = BOOKING_ERROR_MESSAGES[l][e.code];
    if (typeof entry === "string") return entry;
    // Parameterised message: only re-translate when we have the params,
    // otherwise the server's (already localised) message is better.
    if (e.params && typeof e.params === "object") {
      return entry(e.params as BookingErrorParams);
    }
  }

  if (typeof e.message === "string" && e.message.trim()) return e.message;
  if (typeof e.error === "string" && e.error.trim()) return e.error;
  if (typeof err === "string" && err.trim()) return err;
  return bookingErrorMessage("INTERNAL_ERROR", l);
}

/**
 * Per-field messages of a `VALIDATION_FAILED` answer, in the page language.
 *
 * The server sends `fieldErrors` (field -> { code, params }) and `errors`
 * (field -> message in the restaurant's language). The code is translated
 * here, so an embed that runs in another language than the restaurant's
 * shows its own; an answer without codes falls back to the server's text.
 */
export function translateBookingFieldErrors(
  body: unknown,
  lang: string | null | undefined,
): Record<string, string> {
  const b = (typeof body === "object" && body !== null ? body : {}) as {
    fieldErrors?: unknown;
    errors?: unknown;
  };
  const out: Record<string, string> = {};
  if (b.errors && typeof b.errors === "object") {
    for (const [field, message] of Object.entries(b.errors as Record<string, unknown>)) {
      if (typeof message === "string" && message.trim()) out[field] = message;
    }
  }
  if (b.fieldErrors && typeof b.fieldErrors === "object") {
    for (const [field, value] of Object.entries(b.fieldErrors as Record<string, unknown>)) {
      const entry = (typeof value === "object" && value !== null ? value : {}) as {
        code?: unknown;
        params?: unknown;
      };
      if (!isBookingFieldErrorCode(entry.code)) continue;
      const params =
        entry.params && typeof entry.params === "object" ? (entry.params as BookingErrorParams) : undefined;
      out[field] = bookingFieldErrorMessage(entry.code, lang, params);
    }
  }
  return out;
}

export function formatBookingDate(dateStr: string, lang: BookingLang): string {
  const s = STRINGS[lang] ?? STRINGS.de;
  const [year, month, day] = dateStr.split("-").map(Number);
  if (lang === "en") {
    return `${day} ${s.months[month - 1]} ${year}`;
  }
  return `${day}. ${s.months[month - 1]} ${year}`;
}
