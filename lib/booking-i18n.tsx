// Shared between server-rendered booking pages (web/app/[slug]/page.tsx,
// web/app/[slug]/embed/page.tsx) and the client BookingForm so the language
// the restaurant chose in the admin actually flows end-to-end.

import type { ReactNode } from "react";

export interface BookingStrings {
  bookingTitle: string;
  bookingUnavailable: string;
  embedUnavailable: string;
  phoneAvailable: string;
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
  daysShort: readonly string[];
  stepDateTime: string;
  stepContact: string;
  stepConfirm: string;
  acceptTermsPrefix: string;
  acceptTermsLink: string;
  newsletterDefault: string;
  requiredAccept: string;
  requiredField: string;
  htmlLang: string;
}

const STRINGS: Record<"de" | "en", BookingStrings> = {
  de: {
    bookingTitle: "Tisch reservieren",
    bookingUnavailable: "Buchung derzeit nicht verfügbar",
    embedUnavailable: "Buchung nicht verfügbar",
    phoneAvailable: "Telefonisch erreichbar:",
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
    tryAnotherSize: "Bitte versuchen Sie eine andere Personenanzahl.",
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phoneOptional: "Telefon (optional)",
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
    daysShort: ["So","Mo","Di","Mi","Do","Fr","Sa"],
    stepDateTime: "Datum & Zeit",
    stepContact: "Kontakt",
    stepConfirm: "Bestätigung",
    acceptTermsPrefix: "Ich akzeptiere die ",
    acceptTermsLink: "AGB",
    newsletterDefault: "Ich möchte den Newsletter erhalten",
    requiredAccept: "Bitte stimmen Sie den AGB zu.",
    requiredField: "Dieses Feld ist erforderlich.",
    htmlLang: "de",
  },
  en: {
    bookingTitle: "Reserve a table",
    bookingUnavailable: "Booking currently unavailable",
    embedUnavailable: "Booking unavailable",
    phoneAvailable: "Reach us by phone:",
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
      <>Confirmation sent to <strong>{email}</strong>. We can't wait to host you!</>
    ),
    pendingTitle: "Request sent!",
    pendingBodyEmail: (email: string) => (
      <>Your request has been sent. You'll receive a confirmation at <strong>{email}</strong>.</>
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
    daysShort: ["Su","Mo","Tu","We","Th","Fr","Sa"],
    stepDateTime: "Date & Time",
    stepContact: "Contact",
    stepConfirm: "Confirmation",
    acceptTermsPrefix: "I accept the ",
    acceptTermsLink: "terms",
    newsletterDefault: "I would like to receive the newsletter",
    requiredAccept: "Please accept the terms.",
    requiredField: "This field is required.",
    htmlLang: "en",
  },
};

export type BookingLang = keyof typeof STRINGS;

export function getBookingStrings(lang: string | null | undefined): BookingStrings {
  return lang === "en" ? STRINGS.en : STRINGS.de;
}

export function formatBookingDate(dateStr: string, lang: BookingLang): string {
  const s = STRINGS[lang] ?? STRINGS.de;
  const [year, month, day] = dateStr.split("-").map(Number);
  if (lang === "en") {
    return `${s.months[month - 1]} ${day}, ${year}`;
  }
  return `${day}. ${s.months[month - 1]} ${year}`;
}
