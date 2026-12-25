import {
  BOOKING_FIELD_LIMITS,
  BOOKING_RULE_BOUNDS,
  MAX_VISIT_MINUTES,
  BOOKING_TEXT_LIMITS,
} from "@/lib/booking-fields";
import {
  boundedRule,
  boundedText,
  customFieldAnswersSchema,
  customFieldsConfigSchema,
  optionListSchema,
} from "@/lib/booking-field-schemas";
import { isDateStr } from "@/lib/dates";
import { CUISINE_KEYS, DIRECTORY_LIMITS } from "@/lib/directory/cuisines";
import { FEDERAL_STATE_CODES } from "@/lib/federal-state";
import { z } from "zod";
import { customCssProblem, isBookingFont } from "@/lib/booking-styling";
import { FOREIGN_IMAGE_MESSAGE, isOwnImagePath } from "@/lib/own-image";
import { signupDeadlineError } from "@/lib/event-signup-deadline";
import { impressumSchema } from "@/lib/legal/impressum";
import { REMINDER_SEND_AT_KEYS } from "@/lib/reminder-time";
import { REVIEW_NOTICES } from "@/lib/reviews/rules";
import {
  EVENT_CAPACITY_MESSAGE,
  EVENT_DATE_MESSAGE,
  EVENT_IMAGE_MESSAGE,
  EVENT_MAX_CAPACITY,
  EVENT_MAX_PRICE_CENTS,
  EVENT_PRICE_MESSAGE,
  eventDateErrors,
  isEventImageUrl,
  parseEventInstant,
} from "@/lib/event-rules";

// ── Reusable field schemas ──────────────────────────────────────────

const emailField = z
  .string()
  .min(1, "E-Mail ist erforderlich")
  .email("E-Mail-Adresse ist ungültig");

const phoneField = z
  .string()
  .min(1, "Telefonnummer ist erforderlich");

const timeField = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "Ungültiges Zeitformat (HH:MM)")
  .refine((v) => {
    const [h, m] = v.split(":").map(Number);
    return h >= 0 && h <= 23 && m >= 0 && m <= 59;
  }, "Stunden 00–23, Minuten 00–59");

// The shape alone lets "2026-11-31" through, which the date helpers read as
// 1 December and Postgres refuses (a 500). A date must be a real day.
const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datumsformat")
  .refine(isDateStr, "Dieses Datum gibt es nicht");

/**
 * A phone number as a guest types it: digits with the usual separators, at
 * least five digits. Empty is allowed where the field is optional. Not a
 * check that the number exists, only that it is one.
 */
export function isPhoneNumber(value: string): boolean {
  const v = value.trim();
  if (v === "") return true;
  return /^\+?[0-9 ()\/.\-]+$/.test(v) && v.replace(/\D/g, "").length >= 5;
}

// What the public booking, activity and event forms accept for the guest.
const publicEmailField = z.string().trim().min(1, "email is required").max(254).email("email is invalid");
const publicPhoneField = z.string().trim().max(50).refine(isPhoneNumber, "phone is invalid").optional();

// ── Guest schema ────────────────────────────────────────────────────

export const guestSchema = z.object({
  firstName: z.string().min(1, "Vorname ist erforderlich"),
  lastName: z.string().min(1, "Nachname ist erforderlich"),
  email: emailField,
  phone: phoneField,
});

// ── Booking reservation (public booking form) ───────────────────────

/** Which notice about the review mail the form showed; an unknown one counts as none. */
const reviewNoticeField = z
  .string()
  .optional()
  .catch(undefined)
  .transform((v) => (v && REVIEW_NOTICES.includes(v) ? v : null));

// ── Server-side booking reserve (API) ───────────────────────────────

export const bookingReserveApiSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1, "partySize must be at least 1").max(BOOKING_FIELD_LIMITS.partySize),
  // Trimmed first: a name made of spaces is no name.
  firstName: z.string().trim().min(1, "firstName is required").max(100),
  lastName: z.string().trim().min(1, "lastName is required").max(100),
  email: publicEmailField,
  phone: publicPhoneField,
  occasion: z.string().max(BOOKING_FIELD_LIMITS.optionLength).optional(),
  notes: z.string().max(1000).optional(),
  /** Only tables of this area, where the restaurant lets guests choose. */
  areaId: z.string().uuid().optional(),
  newsletterOptIn: z.boolean().optional(),
  // Limits shared with the admin's field editor (lib/booking-fields.ts).
  customFields: customFieldAnswersSchema.optional(),
  // The terms of the card or deposit the guest accepted (termsId in
  // lib/payments/guarantee.ts), when the restaurant asks for one.
  guarantee: z.string().max(80).optional(),
  // A random value the form keeps in the browser: with it a repeated request
  // gets its own payment again (paymentFromSameBrowser).
  browserKey: z.string().min(20).max(100).optional(),
  // The language the guest saw the form in: the mails for this booking are
  // written in it. Anything else than "de" or "en" counts as not sent (the
  // restaurant's booking language applies), it never fails a booking.
  lang: z.enum(["de", "en"]).optional().catch(undefined),
  reviewNotice: reviewNoticeField,
  /** The guest came from the directory on www.platzeo.de. Never fails a booking. */
  from: z.literal("directory").optional().catch(undefined),
});

// ── What guests do themselves (migration 0084) ──────────────────────

/** Who is asking: the fields every form of the booking page shares. */
const guestContact = {
  partySize: z.number().int().min(1).max(BOOKING_FIELD_LIMITS.partySize),
  firstName: z.string().trim().min(1, "firstName is required").max(100),
  lastName: z.string().trim().min(1, "lastName is required").max(100),
  email: publicEmailField,
  phone: publicPhoneField,
  lang: z.enum(["de", "en"]).optional().catch(undefined),
  reviewNotice: reviewNoticeField,
};

export const waitlistJoinSchema = z
  .object({ ...guestContact, date: dateField, timeFrom: timeField, timeTo: timeField })
  .refine((v) => v.timeFrom <= v.timeTo, { path: ["timeTo"], message: "timeTo is before timeFrom" });

/** A party above the online maximum: a request with a message. */
export const groupRequestSchema = z.object({
  ...guestContact,
  date: dateField,
  time: timeField,
  message: z.string().trim().max(1000).optional(),
});

/** A change through the manage link. `asRequest`: send it to the restaurant when it is not possible at once. */
export const guestChangeSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: guestContact.partySize,
  asRequest: z.boolean().optional(),
  /** Which terms the guest has read, when a card or a deposit is due with the change. */
  terms: z.string().max(80).optional(),
  /** The revision the page showed. */
  revision: z.number().int().min(1).optional(),
});

// ── Server-side admin reservation create (API) ──────────────────────

export const adminReservationApiSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1).max(200),
  // Optional: a caller may leave a name and a phone number only, and a
  // walk-in is anonymous (lib/guest-placeholder.ts). The route asks for one
  // of e-mail and phone unless the source is "walkin".
  guestEmail: z.string().trim().max(254).email().or(z.literal("")).optional(),
  /** A guest the restaurant knows; the other guest fields are then not read. */
  guestId: z.string().uuid().optional(),
  guestFirstName: z.string().trim().min(1, "Bitte geben Sie den Vornamen ein.").max(100).optional(),
  guestLastName: z.string().trim().max(100).optional(),
  guestPhone: z.string().max(50).optional(),
  /** Change the stored profile of a known guest to the name and phone sent. */
  updateGuest: z.boolean().optional(),
  /** false: no confirmation mail to the guest. */
  notifyGuest: z.boolean().optional(),
  tableId: z.string().optional(),
  combinedTableIds: z.array(z.string()).optional(),
  requiredTagIds: z.array(z.string().uuid()).optional(),
  /** Without a table: choose one in this area. */
  areaId: z.string().uuid().optional(),
  durationMinutes: z.number().int().positive().max(MAX_VISIT_MINUTES).optional(),
  bufferMinutes: boundedRule("bufferMinutes").optional(),
  status: z.enum(["pending", "confirmed", "seated", "completed", "cancelled", "no_show"]).optional(),
  occasion: z.string().optional(),
  notes: z.string().optional(),
  source: z.enum(["online", "phone", "walkin", "google", "api", "directory"]).optional(),
});

// ── Restaurant schema (platform create) ─────────────────────────────

export const restaurantCreateSchema = z.object({
  name: z.string().min(1, "Name ist erforderlich"),
  slug: z.string().min(1, "URL-Slug ist erforderlich")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten"),
  city: z.string().min(1, "Stadt ist erforderlich"),
  country: z.string().min(1, "Land ist erforderlich"),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email("E-Mail ist ungültig").or(z.literal("")).optional(),
  ownerFirstName: z.string().min(1, "Vorname ist erforderlich"),
  ownerLastName: z.string().min(1, "Nachname ist erforderlich"),
  ownerEmail: emailField,
  plan: z.enum(["starter", "pro", "kette"]),
  orgId: z.string().optional(),
  confirmationMode: z.enum(["instant", "request"]).optional(),
  slotInterval: z.string().optional(),
  defaultTurnover: z.string().optional(),
  maxPartySize: z.string().optional(),
});

export const restaurantCreateApiSchema = z.object({
  name: z.string("Bitte geben Sie einen Namen an.").min(1, "Bitte geben Sie einen Namen an."),
  slug: z.string("Bitte geben Sie eine Web-Adresse an.").min(1, "Bitte geben Sie eine Web-Adresse an.")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Die Web-Adresse darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten."),
  city: z.string().optional(),
  country: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email("Bitte geben Sie eine gültige E-Mail-Adresse an.").or(z.literal("")).optional(),
  ownerEmail: z.string().email("Bitte geben Sie eine gültige E-Mail-Adresse an.").or(z.literal("")).optional(),
  plan: z.enum(["starter", "pro", "kette"]).optional(),
  orgId: z.string().nullable().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  slotIntervalMinutes: z.number().int().min(5).optional(),
  defaultTurnoverMinutes: z.number().int().min(15).optional(),
  maxPartySize: z.number().int().min(1).optional(),
  confirmationMode: z.enum(["instant", "request"]).optional(),
});

// ── Restaurant update (settings) ────────────────────────────────────

const URL_NEEDS_SCHEME =
  "Bitte die vollständige Adresse mit https:// angeben, z. B. https://www.beispiel.de/impressum";
/** An https address of a real host: no name without a dot, no number, no login in front of it. */
function isHttpsAddress(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const { protocol, username, password, hostname } = new URL(value);
    const host = /^(?:[a-z0-9_-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/;
    return protocol === "https:" && !username && !password && host.test(hostname);
  } catch {
    return false;
  }
}
const MENU_URL_NEEDS_SCHEME = "Bitte die vollständige Adresse mit https:// angeben, z. B. https://www.beispiel.de/speisekarte";
const STEP_LABEL_TOO_LONG = `Eine Schritt-Bezeichnung darf höchstens ${BOOKING_TEXT_LIMITS.stepLabel} Zeichen lang sein`;

// Logo, hero image and share image: an upload or a picture the app ships
// (lib/own-image.ts), or empty for "no image". Any string used to be stored,
// and guests' browsers then fetched `https://other.example/hero.png` from
// that server on every page view.
const ownImage = z
  .string()
  .refine((v) => v === "" || isOwnImagePath(v), { message: FOREIGN_IMAGE_MESSAGE });

const GUARANTEE_AMOUNT = "Bitte einen Betrag von 1 bis 500 € eingeben";

export const restaurantUpdateSchema = z.object({
  // Lengths follow the columns; a longer value used to answer 500.
  name: z.string().trim().min(1, "Name ist erforderlich").max(120, "Der Name darf höchstens 120 Zeichen lang sein").optional(),
  description: z.string().max(2000, "Die Beschreibung darf höchstens 2000 Zeichen lang sein").optional(),
  address: z.string().max(300, "Die Adresse darf höchstens 300 Zeichen lang sein").optional(),
  city: z.string().max(120, "Der Ort darf höchstens 120 Zeichen lang sein").optional(),
  country: z.string().max(2).optional(),
  // Digits with the usual separators, or empty. "abc" used to end up on the
  // booking page as the number to call.
  phone: z.string().max(50, "Die Telefonnummer ist zu lang").regex(/^(?:\+?[0-9][0-9 ()\/.-]{3,})?$/, "Bitte eine Telefonnummer eingeben, z. B. 0611 123456").optional(),
  email: z.string().email("E-Mail ist ungültig").or(z.literal("")).optional(),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Die Web-Adresse darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten").optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Primärfarbe muss ein Hex-Wert wie #14422b sein").or(z.literal("")).optional(),
  logoUrl: ownImage.optional(),
  heroImageUrl: ownImage.optional(),
  // Bounds and messages: BOOKING_RULE_BOUNDS in lib/booking-fields.ts.
  minAdvanceHours: boundedRule("minAdvanceHours").optional(),
  maxAdvanceDays: boundedRule("maxAdvanceDays").optional(),
  slotIntervalMinutes: boundedRule("slotIntervalMinutes").optional(),
  defaultTurnoverMinutes: boundedRule("defaultTurnoverMinutes").optional(),
  // Stay per party size: { "6": 150 } means parties of six stay 150 minutes.
  turnoverByPartySize: z.record(
    z.string().regex(/^[1-9][0-9]{0,2}$/, "Ungültige Personenzahl"),
    boundedRule("defaultTurnoverMinutes"),
  ).refine(
    (v) => Object.keys(v).every((k) => Number(k) <= BOOKING_RULE_BOUNDS.maxPartySize.max),
    { message: `Personenzahl höchstens ${BOOKING_RULE_BOUNDS.maxPartySize.max}` },
  ).optional(),
  bufferMinutes: boundedRule("bufferMinutes").optional(),
  minPartySize: boundedRule("minPartySize").optional(),
  maxPartySize: boundedRule("maxPartySize").optional(),
  requestModeAbovePartySize: boundedRule("maxPartySize").nullable().optional(),
  sameDayCutoff: timeField.nullable().optional(),
  guestChangeHours: boundedRule("guestChangeHours").optional(),
  waitlistEnabled: z.boolean().optional(),
  waitlistOfferMinutes: boundedRule("waitlistOfferMinutes").optional(),
  areaChoiceEnabled: z.boolean().optional(),
  groupRequestsEnabled: z.boolean().optional(),
  federalState: z.enum(FEDERAL_STATE_CODES, "Bitte ein Bundesland wählen").nullable().optional(),
  confirmationMode: z.enum(["instant", "request"]).optional(),
  requireEmailVerification: z.boolean().optional(),
  // No-show protection: a card on file or a deposit (lib/payments/guarantee.ts).
  guaranteeMode: z.enum(["off", "card", "deposit"]).optional(),
  guaranteeCentsPerPerson: z
    .number({ message: GUARANTEE_AMOUNT })
    .int(GUARANTEE_AMOUNT)
    .min(100, GUARANTEE_AMOUNT)
    .max(50_000, GUARANTEE_AMOUNT)
    .optional(),
  guaranteeFromPartySize: boundedRule("guaranteeFromPartySize").optional(),
  guaranteeDeadlineHours: boundedRule("guaranteeDeadlineHours").optional(),
  guaranteePayHours: boundedRule("guaranteePayHours").optional(),
  tableWarningMinutes: boundedRule("tableWarningMinutes").optional(),
  noShowWarnAfter: boundedRule("noShowWarnAfter").optional(),
  noShowAsksFirst: z.boolean().optional(),
  autoNoShowMinutes: boundedRule("autoNoShowMinutes").nullable().optional(),
  reminderSendAt: z.enum(REMINDER_SEND_AT_KEYS, "Bitte wählen Sie eine der Möglichkeiten.").optional(),
  floorPlanElements: z.array(
    z.union([
      // Polyline (wall)
      z.object({
        id: z.string(),
        type: z.literal("wall"),
        points: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
        thickness: z.number().min(0).max(20).optional(),
      }),
      // Polyline (divider)
      z.object({
        id: z.string(),
        type: z.literal("divider"),
        points: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
      }),
      // Door (point + width + angle)
      z.object({
        id: z.string(),
        type: z.literal("door"),
        x: z.number(),
        y: z.number(),
        width: z.number().min(0.1),
        angle: z.number(),
        wallId: z.string().optional(),
      }),
      // Label (point + text)
      z.object({
        id: z.string(),
        type: z.literal("label"),
        x: z.number(),
        y: z.number(),
        text: z.string(),
        // Plan units, as the plan draws them (1 to 4.5, components/admin/
        // floor-plan/geometry.ts). A value stored under the old 4 to 72 is
        // held to that range, so a plan that has one can still be saved (S3FL-03).
        fontSize: z
          .preprocess((v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(4.5, Math.max(1, v)) : v), z.number().min(1).max(4.5))
          .optional(),
        rotation: z.number().optional(),
      }),
      // Area shape (polygon, references an Area)
      z.object({
        id: z.string(),
        type: z.literal("areaShape"),
        areaId: z.string(),
        points: z.array(z.object({ x: z.number(), y: z.number() })).min(3),
        fillColor: z.string().optional(),
      }),
      // Legacy line (still accepted on write so a stale client roundtripping
      // existing data doesn't break — normalised on read in the store).
      z.object({
        id: z.string(),
        type: z.enum(["wall", "divider", "label"]),
        x1: z.number(),
        y1: z.number(),
        x2: z.number(),
        y2: z.number(),
        label: z.string().optional(),
      }),
    ]),
  ).optional(),
  tablePresets: z.array(
    z.object({
      id: z.string(),
      name: z.string().min(1).max(60),
      shape: z.enum(["rect", "round"]),
      size: z.enum(["sm", "md", "lg"]),
      floorWidth: z.number().int().min(3).max(50).nullable(),
      floorHeight: z.number().int().min(3).max(50).nullable(),
      seatLayout: z.object({
        top: z.number().int().min(0).max(20),
        bottom: z.number().int().min(0).max(20),
        left: z.number().int().min(0).max(20),
        right: z.number().int().min(0).max(20),
      }).nullable(),
      minCapacity: z.number().int().min(1),
      maxCapacity: z.number().int().min(1),
      isOnlineBookable: z.boolean(),
      isCombinable: z.boolean(),
    }),
  ).max(50).optional(),
  // Booking page customization
  bookingPageActive: z.boolean().optional(),
  deactivationMessage: boundedText("Die Nachricht", BOOKING_TEXT_LIMITS.deactivationMessage),
  // Design & Layout
  themeMode: z.enum(["light", "dark", "auto"]).optional(),
  fontFamily: z.string().refine(isBookingFont, { message: "Unbekannte Schriftart" }).optional(),
  cornerRadius: z.number().int().min(0).max(24).optional(),
  buttonStyle: z.enum(["filled", "outlined", "soft"]).optional(),
  heroStyle: z.enum(["gradient", "fullwidth", "compact", "sidebyside"]).optional(),
  // The message names what is wrong (customCssProblem), not just "invalid".
  customCss: z.string().nullable().optional().superRefine((v, ctx) => {
    const problem = customCssProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  }),
  // Content & Text
  pageTitle: boundedText("Der Seitentitel", BOOKING_TEXT_LIMITS.pageTitle),
  welcomeText: boundedText("Der Willkommenstext", BOOKING_TEXT_LIMITS.welcomeText),
  formHeading: boundedText("Die Formular-Überschrift", BOOKING_TEXT_LIMITS.formHeading),
  stepLabels: z.object({
    step1: z.string().max(BOOKING_TEXT_LIMITS.stepLabel, STEP_LABEL_TOO_LONG).optional(),
    step2: z.string().max(BOOKING_TEXT_LIMITS.stepLabel, STEP_LABEL_TOO_LONG).optional(),
    step3: z.string().max(BOOKING_TEXT_LIMITS.stepLabel, STEP_LABEL_TOO_LONG).optional(),
  }).nullable().optional(),
  confirmationMsg: boundedText("Die Bestätigungsnachricht", BOOKING_TEXT_LIMITS.confirmationMsg),
  pendingMsg: boundedText("Die Anfrage-Nachricht", BOOKING_TEXT_LIMITS.pendingMsg),
  footerText: boundedText("Die Fußzeile", BOOKING_TEXT_LIMITS.footerText),
  bookingLanguage: z.enum(["de", "en"]).optional(),
  // Form Fields
  phoneVisible: z.boolean().optional(),
  phoneRequired: z.boolean().optional(),
  notesVisible: z.boolean().optional(),
  occasionVisible: z.boolean().optional(),
  // Same limits as the guest route (lib/booking-fields.ts): a chosen occasion
  // travels as `occasion`, a custom field's label and answer as `customFields`.
  occasionOptions: optionListSchema.nullable().optional(),
  customFields: customFieldsConfigSchema.nullable().optional(),
  termsEnabled: z.boolean().optional(),
  termsUrl: z.string().max(2048).regex(/^https?:\/\/\S+$/i, URL_NEEDS_SCHEME).or(z.literal("")).nullable().optional(),
  // Legal footer (booking page + embed)
  impressumUrl: z.string().max(2048).regex(/^https?:\/\/\S+$/i, URL_NEEDS_SCHEME).or(z.literal("")).nullable().optional(),
  privacyUrl: z.string().max(2048).regex(/^https?:\/\/\S+$/i, URL_NEEDS_SCHEME).or(z.literal("")).nullable().optional(),
  // Facts of the generated Impressum (lib/legal/impressum.ts); null clears them.
  impressum: impressumSchema.nullable().optional(),
  newsletterEnabled: z.boolean().optional(),
  newsletterLabel: boundedText("Der Text zum Newsletter", BOOKING_TEXT_LIMITS.newsletterLabel),
  guestCountStyle: z.enum(["buttons", "dropdown", "stepper"]).optional(),
  timeSlotStyle: z.enum(["buttons", "dropdown", "list"]).optional(),
  // Widgets & Social
  ogTitle: boundedText("Der Titel", BOOKING_TEXT_LIMITS.ogTitle),
  ogDescription: boundedText("Die Beschreibung", BOOKING_TEXT_LIMITS.ogDescription),
  ogImageUrl: ownImage.nullable().optional(),
  // The directory on www.platzeo.de (lib/directory)
  directoryListed: z.boolean().optional(),
  cuisines: z
    .array(z.enum(CUISINE_KEYS, "Bitte eine Küche aus der Liste wählen"))
    .max(DIRECTORY_LIMITS.cuisines, `Höchstens ${DIRECTORY_LIMITS.cuisines} Küchen`)
    .transform((keys) => [...new Set(keys)])
    .optional(),
  directoryText: boundedText("Der Satz", DIRECTORY_LIMITS.text),
  directoryImages: z
    .array(ownImage.refine((v) => v !== "", { message: FOREIGN_IMAGE_MESSAGE }))
    .max(DIRECTORY_LIMITS.pictures, `Höchstens ${DIRECTORY_LIMITS.pictures} Bilder`)
    .optional(),
  menuUrl: z.string().max(2048).refine(isHttpsAddress, MENU_URL_NEEDS_SCHEME).or(z.literal("")).nullable().optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: "At least one field must be provided",
});

// ── Table schema ────────────────────────────────────────────────────

// Base object (no refinement) so it can be `.partial()`-ed for PUT.
// Zod v4 throws if `.partial()` is called on a schema carrying refinements.
const tableBaseSchema = z.object({
  name: z.string().min(1, "Name ist erforderlich"),
  areaId: z.string().nullable().optional(),
  minCapacity: z.number().int().min(1, "Min. Kapazität muss mindestens 1 sein"),
  maxCapacity: z.number().int().min(1, "Max. Kapazität muss mindestens 1 sein"),
  isOnlineBookable: z.boolean().optional(),
  isCombinable: z.boolean().optional(),
  tags: z.array(z.string().uuid("Ungültiges Merkmal")).optional(),
  status: z.enum(["free", "reserved", "occupied", "maintenance"]).optional(),
  sortOrder: z.number().int().optional(),
  posX: z.number().int().min(-500).max(500).nullable().optional(),
  posY: z.number().int().min(-500).max(500).nullable().optional(),
  rotation: z.number().int().min(0).max(359).optional(),
  shape: z.enum(["rect", "round"]).optional(),
  size: z.enum(["sm", "md", "lg"]).optional(),
  floorWidth: z.number().int().min(3).max(50).nullable().optional(),
  floorHeight: z.number().int().min(3).max(50).nullable().optional(),
  seatLayout: z.object({
    top: z.number().int().min(0).max(20),
    bottom: z.number().int().min(0).max(20),
    left: z.number().int().min(0).max(20),
    right: z.number().int().min(0).max(20),
  }).nullable().optional(),
  combinableWith: z.array(z.string()).optional(),
  combiSeatsLost: z.record(z.string(), z.number().int().min(0).max(20)).optional(),
});

export const tableSchema = tableBaseSchema.refine((data) => data.maxCapacity >= data.minCapacity, {
  message: "Max. Kapazität muss ≥ Min. Kapazität sein",
  path: ["maxCapacity"],
});

// Partial variant for PUT: every field optional, same per-field rules. The
// min/max cross-check is re-applied by the route when both are present.
export const tableUpdateSchema = tableBaseSchema.partial();

// ── Login schema ────────────────────────────────────────────────────

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Passwort ist erforderlich"),
});

// ── Staff accounts (platform user management + self-service) ────────

// Keep in sync with the `user_role` enum in lib/db/schema.ts.
export const USER_ROLE_VALUES = [
  "platform_admin",
  "org_owner",
  "restaurant_owner",
  "manager",
  "host",
  "accountant",
  "service",
  "viewer",
  "platform_support",
] as const;

const userRoleField = z.enum(USER_ROLE_VALUES, { message: "Unbekannte Rolle" });

// The role of an account above the restaurants, as the platform's user page
// names it. "none": the account acts through its restaurant memberships only.
const accountLevelField = z.enum(["platform_admin", "platform_support", "org_owner", "none"], {
  message: "Unbekannte Rolle auf Konto-Ebene",
});

const normalizedEmailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "E-Mail ist erforderlich")
  .max(254)
  .email("E-Mail-Adresse ist ungültig");

const personNameField = (label: string) =>
  z.string().trim().min(1, `${label} ist erforderlich`).max(100);

export const passwordField = z
  .string()
  .min(8, "Das Passwort muss mindestens 8 Zeichen lang sein")
  .max(200, "Das Passwort ist zu lang");

// "" from a <select> placeholder means "none".
const optionalUuidField = z.preprocess(
  (v) => (v === "" || v === undefined ? null : v),
  z.string().uuid("Ungültige ID").nullable(),
);

export const userInviteApiSchema = z.object({
  firstName: personNameField("Vorname"),
  lastName: personNameField("Nachname"),
  email: normalizedEmailField,
  // Older callers name one role for both; the route sorts it out and never
  // copies one kind of role into the other.
  role: userRoleField.optional(),
  accountRole: accountLevelField.optional(),
  orgId: optionalUuidField.optional(),
  restaurantId: optionalUuidField.optional(),
  restaurantRole: userRoleField.optional(),
  /** A custom role of the named restaurant, instead of `restaurantRole`. */
  customRoleId: optionalUuidField.optional(),
});

export const userUpdateApiSchema = z
  .object({
    firstName: personNameField("Vorname").optional(),
    lastName: personNameField("Nachname").optional(),
    email: normalizedEmailField.optional(),
    role: userRoleField.optional(),
    accountRole: accountLevelField.optional(),
    orgId: optionalUuidField.optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Keine Änderungen" });

export const setPasswordApiSchema = z.object({
  newPassword: passwordField,
});

export const changePasswordApiSchema = z.object({
  currentPassword: z.string().min(1, "Aktuelles Passwort ist erforderlich"),
  newPassword: passwordField,
});

export const accountUpdateApiSchema = z
  .object({
    firstName: personNameField("Vorname").optional(),
    lastName: personNameField("Nachname").optional(),
    email: normalizedEmailField.optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Keine Änderungen" });

export const membershipCreateApiSchema = z.object({
  restaurantId: z.string().uuid("Ungültige Restaurant-ID"),
  role: userRoleField.optional(),
  /** A custom role of that restaurant, instead of `role`. */
  customRoleId: optionalUuidField.optional(),
});

export const membershipRoleApiSchema = z.object({
  role: userRoleField,
});

// ── Shift schema ────────────────────────────────────────────────────

// Extended time field that allows hours beyond 23 for shifts that run past
// midnight (e.g. "25:30" for 01:30 next day). The editor's "+1 Tag" option adds
// 24 to the display hour, so a valid value spans 00:00–47:59 (23:00 + 24h).
const extendedTimeField = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "Ungültiges Zeitformat (HH:MM)")
  .refine((v) => {
    const [h, m] = v.split(":").map(Number);
    return h >= 0 && h <= 47 && m >= 0 && m <= 59;
  }, "Stunden 00–47, Minuten 00–59");

// Name length is the column's (varchar 100): a longer one used to answer 500.
// End after start: the editor always checked that, the API stored 22:00 to
// 18:00 and the day then offered no slots.
const shiftTimes = z.object({
  // Optional: a restaurant with one service a day has nothing to call it.
  name: z.string().trim().max(100, "Der Name darf höchstens 100 Zeichen lang sein").default(""),
  startTime: timeField,
  endTime: extendedTimeField,
  /** Guests that may arrive online at one start time; null for no limit. */
  guestsPerStart: z
    .number("Bitte eine ganze Zahl eingeben")
    .int("Bitte eine ganze Zahl eingeben")
    .min(1, "Mindestens 1 Gast je Startzeit")
    .max(1000, "Höchstens 1000 Gäste je Startzeit")
    .nullable()
    .optional(),
});

const END_AFTER_START = {
  message: "Das Ende einer Öffnungszeit muss nach ihrem Beginn liegen",
  path: ["endTime"],
};

export const shiftSchema = shiftTimes
  .extend({ dayOfWeek: z.number().int().min(0).max(6), isActive: z.boolean().optional() })
  .refine(endsAfterStart, END_AFTER_START);

// Only compares times that are well-formed; a malformed one has its own message.
function isClockTime(time: unknown, maxHour: number): time is string {
  return (
    typeof time === "string" &&
    /^\d{2}:\d{2}$/.test(time) &&
    Number(time.slice(0, 2)) <= maxHour &&
    Number(time.slice(3)) <= 59
  );
}

function shiftMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

type Times = { dayOfWeek?: number; startTime: string; endTime: string };

function endsAfterStart(s: Times): boolean {
  if (!isClockTime(s.startTime, 23) || !isClockTime(s.endTime, 47)) return true;
  return shiftMinutes(s.endTime) > shiftMinutes(s.startTime);
}

/** No two of the shifts run at the same time of the same day. */
function noneOverlap(list: readonly Times[]): boolean {
  return !list.some((a, i) =>
    list.some(
      (b, j) =>
        j > i &&
        a.dayOfWeek === b.dayOfWeek &&
        [a.startTime, b.startTime].every((t) => isClockTime(t, 23)) &&
        [a.endTime, b.endTime].every((t) => isClockTime(t, 47)) &&
        shiftMinutes(a.startTime) < shiftMinutes(b.endTime) &&
        shiftMinutes(b.startTime) < shiftMinutes(a.endTime),
    ),
  );
}

const NO_OVERLAP = { message: "Zwei Öffnungszeiten am selben Tag überschneiden sich" };

export const shiftsUpdateSchema = z.object({
  shifts: z.array(shiftSchema).max(70, "Zu viele Öffnungszeiten").refine(noneOverlap, NO_OVERLAP),
});

/** The opening times of a single date (`restaurant_closures.hours`). */
export const specialHoursSchema = z
  .array(shiftTimes.refine(endsAfterStart, END_AFTER_START), "Die Zeiten fehlen")
  .min(1, "Bitte mindestens eine Zeit eintragen")
  .max(10, "Zu viele Öffnungszeiten")
  .refine(noneOverlap, NO_OVERLAP);

// ── Event schemas ───────────────────────────────────────────────────

// A date with a zone, or the value of a date-time field (restaurant time).
const eventInstantField = z
  .string()
  .refine((v) => parseEventInstant(v) !== null, EVENT_DATE_MESSAGE);

const eventTitleField = z
  .string()
  .trim()
  .min(1, "Bitte geben Sie einen Titel ein.")
  .max(200, "Der Titel darf höchstens 200 Zeichen lang sein.");

const eventSlugField = z
  .string()
  .min(1, "Bitte geben Sie eine Adresse ein.")
  .max(120, "Die Adresse darf höchstens 120 Zeichen lang sein.")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Bitte nur Kleinbuchstaben, Zahlen und Bindestriche verwenden.");

const eventDescriptionField = z
  .string()
  .max(5000, "Die Beschreibung darf höchstens 5000 Zeichen lang sein.");

// Empty means "no image". Otherwise a picture this app serves itself (an
// upload): an address on another server made every guest's browser fetch
// from there (V2G-604).
const eventImageField = z
  .string()
  .max(2000, "Die Bildadresse ist zu lang.")
  .refine((v) => v.trim() === "" || isEventImageUrl(v), EVENT_IMAGE_MESSAGE)
  .refine((v) => v.trim() === "" || !isEventImageUrl(v) || isOwnImagePath(v.trim()), FOREIGN_IMAGE_MESSAGE)
  .nullable()
  .optional();

// smallint in the database.
const eventCapacityField = z
  .number("Bitte eine Zahl eingeben.")
  .int("Bitte eine ganze Zahl eingeben.")
  .min(1, "Mindestens 1 Platz.")
  .max(EVENT_MAX_CAPACITY, EVENT_CAPACITY_MESSAGE)
  .nullable()
  .optional();

// Cents in an integer column: bounded so a typo cannot overflow it.
const eventPriceField = z
  .number("Bitte eine Zahl eingeben.")
  .int("Bitte einen Betrag mit höchstens zwei Nachkommastellen eingeben.")
  .min(0, "Der Preis darf nicht negativ sein.")
  .max(EVENT_MAX_PRICE_CENTS, EVENT_PRICE_MESSAGE)
  .nullable()
  .optional();

/** "online": paid with the booking, on the restaurant's Stripe account (lib/tickets). */
const paymentModeField = z.enum(["on_site", "online"], "Bitte wählen Sie, wie bezahlt wird.");
const refundHoursField = z
  .number("Bitte eine Zahl eingeben.")
  .int("Bitte eine ganze Zahl eingeben.")
  .min(0, "Mindestens 0 Stunden.")
  .max(2160, "Höchstens 2160 Stunden (90 Tage).");

export const eventCreateSchema = z.object({
  title: eventTitleField,
  slug: eventSlugField,
  description: eventDescriptionField.optional().default(""),
  imageUrl: eventImageField,
  startsAt: eventInstantField,
  endsAt: eventInstantField,
  published: z.boolean().optional().default(false),
  signupEnabled: z.boolean().optional().default(false),
  signupCapacity: eventCapacityField,
  signupClosesAt: eventInstantField.nullable().optional(),
  signupPriceCents: eventPriceField,
  paymentMode: paymentModeField.optional(),
  refundHours: refundHoursField.optional(),
  blockEnabled: z.boolean().optional().default(false),
  blockWholeHouse: z.boolean().optional().default(false),
  blockedTableIds: z.array(z.string().uuid()).optional().default([]),
}).superRefine((d, ctx) => {
  const startsAt = parseEventInstant(d.startsAt);
  const endsAt = parseEventInstant(d.endsAt);
  if (!startsAt || !endsAt) return;
  const signupClosesAt = d.signupClosesAt ? parseEventInstant(d.signupClosesAt) : null;
  const errors = eventDateErrors({ startsAt, endsAt, signupClosesAt });
  // Signing up ends when the event starts, at the latest (V2G-502).
  const lateDeadline = signupDeadlineError(startsAt, signupClosesAt);
  if (lateDeadline && !errors.signupClosesAt) errors.signupClosesAt = lateDeadline;
  for (const [field, message] of Object.entries(errors)) {
    ctx.addIssue({ code: "custom", message, path: [field] });
  }
});

// Every key is optional: a key that is missing leaves the value as it is.
// How the dates fit together is checked by the route against the stored row.
export const eventUpdateSchema = z.object({
  title: eventTitleField.optional(),
  slug: eventSlugField.optional(),
  description: eventDescriptionField.optional(),
  imageUrl: eventImageField,
  startsAt: eventInstantField.optional(),
  endsAt: eventInstantField.optional(),
  published: z.boolean().optional(),
  signupEnabled: z.boolean().optional(),
  signupCapacity: eventCapacityField,
  signupClosesAt: eventInstantField.nullable().optional(),
  signupPriceCents: eventPriceField,
  paymentMode: paymentModeField.optional(),
  refundHours: refundHoursField.optional(),
  blockEnabled: z.boolean().optional(),
  blockWholeHouse: z.boolean().optional(),
  blockedTableIds: z.array(z.string().uuid()).optional(),
});

export const eventSignupStatusSchema = z.enum(["pending", "confirmed", "cancelled"], "Diesen Status gibt es nicht.");

// What staff change on a sign-up. `force` confirms going over the capacity,
// `notifyGuest: false` leaves out the mail to the guest.
export const eventSignupUpdateSchema = z.object({
  status: eventSignupStatusSchema.optional(),
  notes: z.string().max(1000, "Die Notiz darf höchstens 1000 Zeichen lang sein.").nullable().optional(),
  notifyGuest: z.boolean().optional(),
  force: z.boolean().optional(),
});

// A sign-up staff enter themselves (taken by phone or at the counter): the
// name and the number of persons are needed, a way to reach the guest is not.
export const eventStaffSignupSchema = z.object({
  firstName: z.string().trim().min(1, "Bitte geben Sie den Vornamen ein.").max(100, "Der Vorname darf höchstens 100 Zeichen lang sein."),
  lastName: z.string().trim().min(1, "Bitte geben Sie den Nachnamen ein.").max(100, "Der Nachname darf höchstens 100 Zeichen lang sein."),
  email: z
    .string()
    .trim()
    .max(255, "Die E-Mail-Adresse ist zu lang.")
    .refine((v) => v === "" || z.string().email().safeParse(v).success, "Bitte eine gültige E-Mail-Adresse eingeben.")
    .nullable()
    .optional(),
  phone: z.string().trim().max(50, "Die Telefonnummer darf höchstens 50 Zeichen lang sein.").nullable().optional(),
  partySize: z
    .number("Bitte eine Zahl eingeben.")
    .int("Bitte eine ganze Zahl eingeben.")
    .min(1, "Mindestens 1 Person.")
    .max(500, "Höchstens 500 Personen in einer Anmeldung."),
  notes: z.string().max(1000, "Die Notiz darf höchstens 1000 Zeichen lang sein.").nullable().optional(),
  notifyGuest: z.boolean().optional(),
  force: z.boolean().optional(),
});

export const eventSignupSchema = z.object({
  // A random key of the browser, for an event that is paid with the sign-up:
  // the same browser gets its payment again.
  browserKey: z.string().min(20).max(100).optional(),
  firstName: z.string().trim().min(1, "Vorname ist erforderlich").max(100),
  lastName: z.string().trim().min(1, "Nachname ist erforderlich").max(100),
  email: publicEmailField,
  phone: publicPhoneField,
  partySize: z.number().int().min(1).max(50).optional().default(1),
  notes: z.string().max(1000).optional(),
  // The language of the form, as in bookingReserveApiSchema: never fails a sign-up.
  lang: z.enum(["de", "en"]).optional().catch(undefined),
});

// ── Resource (Activity) schemas ─────────────────────────────────────

// The keys of a category without defaults. An update parses with this one:
// a key that is missing means "leave as it is", so nothing may be filled in.
const resourceCategoryFields = z.object({
  name: z.string().trim().min(1, "Name ist erforderlich").max(120, "Der Name darf höchstens 120 Zeichen lang sein"),
  slug: z
    .string()
    .min(1, "Kurzname ist erforderlich")
    .max(80, "Der Kurzname darf höchstens 80 Zeichen lang sein")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Nur Kleinbuchstaben, Zahlen und Bindestriche"),
  description: z.string().max(2000, "Die Beschreibung darf höchstens 2000 Zeichen lang sein").optional(),
  icon: z.string().max(40).nullable().optional(),
  sortOrder: z.number().int().min(-32768).max(32767).optional(),
  isActive: z.boolean().optional(),
});

// Creating fills in what was left out.
export const resourceCategorySchema = resourceCategoryFields.extend({
  description: resourceCategoryFields.shape.description.default(""),
  icon: z.string().max(40).optional().default("Gamepad2"),
});

export const resourceCategoryUpdateSchema = resourceCategoryFields.partial();

const resourcePriceModeField = z.enum(["free", "per_hour", "per_booking", "per_person"]);

// Base object (no refinement) so it can be `.partial()`-ed for PATCH/PUT.
// Zod v4 throws if `.partial()` is called on a schema carrying refinements.
// No key has a default here: an update parses with the partial of this
// object, and a missing key means "leave as it is". The create schema adds
// the one default below.
export const resourceBaseSchema = z.object({
  categoryId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1, "Name ist erforderlich").max(120, "Der Name darf höchstens 120 Zeichen lang sein"),
  description: z.string().max(2000, "Die Beschreibung darf höchstens 2000 Zeichen lang sein").optional(),
  // Empty or a picture of this app, as for events.
  imageUrl: z
    .string()
    .max(2000, "Die Bildadresse ist zu lang.")
    .refine((v) => v.trim() === "" || isOwnImagePath(v.trim()), FOREIGN_IMAGE_MESSAGE)
    .nullable()
    .optional(),
  quantity: z.number().int().min(1).max(200).optional(),
  maxPartySize: z.number().int().min(1).max(200).optional(),
  minDurationMinutes: z.number().int().min(15, "Mindestens 15 Minuten").max(720, "Höchstens 720 Minuten (12 Stunden)").optional(),
  maxDurationMinutes: z.number().int().min(15, "Mindestens 15 Minuten").max(720, "Höchstens 720 Minuten (12 Stunden)").optional(),
  slotIntervalMinutes: z.number().int().min(15, "Mindestens 15 Minuten").max(120, "Höchstens 120 Minuten").optional(),
  minAdvanceHours: z.number().int().min(0).max(720).optional(),
  maxAdvanceDays: z.number().int().min(1).max(365).optional(),
  bufferMinutes: z.number().int().min(0).max(120).optional(),
  priceMode: resourcePriceModeField.optional(),
  priceCents: z.number().int().min(0).max(1_000_000).optional(),
  taxRate: z.number().int().min(0).max(50).optional(),
  cancellationHours: z.number().int().min(0).max(720).optional(),
  paymentMode: paymentModeField.optional(),
  payWithinHours: z.number().int("Bitte eine ganze Zahl eingeben.").min(1, "Mindestens 1 Stunde.").max(336, "Höchstens 336 Stunden (14 Tage).").optional(),
  confirmationMode: z.enum(["instant", "request"]).optional(),
  isOnlineBookable: z.boolean().optional(),
  isActive: z.boolean().optional(),
  useRestaurantHours: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  // Floor plan placement (mirrors tables); null = remove from plan.
  posX: z.number().int().min(-500).max(500).nullable().optional(),
  posY: z.number().int().min(-500).max(500).nullable().optional(),
  rotation: z.number().int().min(0).max(359).optional(),
  floorShape: z.enum(["rect", "round"]).optional(),
  floorWidth: z.number().int().min(1).max(100).nullable().optional(),
  floorHeight: z.number().int().min(1).max(100).nullable().optional(),
});

const durationRefinement = (d: { minDurationMinutes?: number; maxDurationMinutes?: number }) =>
  d.minDurationMinutes == null ||
  d.maxDurationMinutes == null ||
  d.maxDurationMinutes >= d.minDurationMinutes;
const durationRefinementOpts = {
  message: "Die längste Dauer darf nicht kürzer sein als die kürzeste",
  path: ["maxDurationMinutes"] as PropertyKey[],
};

// Full create payload (with cross-field duration check).
export const resourceSchema = resourceBaseSchema
  .extend({ description: resourceBaseSchema.shape.description.default("") })
  .refine(durationRefinement, durationRefinementOpts);

// Partial update payload — same duration check, but every field optional.
export const resourceUpdateSchema = resourceBaseSchema
  .partial()
  .refine(durationRefinement, durationRefinementOpts);

// The database hands a start back with seconds ("17:00:00"); they are
// accepted and dropped, so hours that were read can be sent again as they are.
const resourceClock = (maxHour: number) =>
  z
    .string()
    .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Bitte eine Uhrzeit im Format HH:MM eingeben.")
    .transform((v) => v.slice(0, 5))
    .refine((v) => {
      const [h, m] = v.split(":").map(Number);
      return h <= maxHour && m <= 59;
    }, "Bitte eine Uhrzeit im Format HH:MM eingeben.");

// Shape only. Which windows are possible (no empty one, none longer than a
// day, none overlapping) is decided by `openingHoursProblems` in
// lib/resource-slots.ts, which names the row.
export const resourceOpeningHoursUpdateSchema = z.object({
  hours: z
    .array(
      z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        startTime: resourceClock(23),
        // May lie on the following day: "25:00" is 01:00.
        endTime: resourceClock(47),
        isActive: z.boolean().optional(),
      }),
    )
    .max(70, "Höchstens 70 Zeitfenster sind möglich."),
});

export const resourceBlockSchema = z.object({
  startsAt: z.string(),
  endsAt: z.string(),
  reason: z.string().max(200).optional(),
}).refine((d) => new Date(d.endsAt) > new Date(d.startsAt), {
  message: "Endzeit muss nach Startzeit liegen",
  path: ["endsAt"],
});

export const resourceBookingPublicSchema = z.object({
  // As for an event sign-up.
  browserKey: z.string().min(20).max(100).optional(),
  resourceId: z.string().uuid(),
  startsAt: z.string(),
  endsAt: z.string(),
  partySize: z.number().int().min(1).max(200),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: publicEmailField,
  phone: publicPhoneField,
  notes: z.string().max(1000).optional(),
  linkedReservationId: z.string().uuid().nullable().optional(),
  // The language of the form, as in bookingReserveApiSchema: never fails a booking.
  lang: z.enum(["de", "en"]).optional().catch(undefined),
}).refine((d) => new Date(d.endsAt) > new Date(d.startsAt), {
  message: "Endzeit muss nach Startzeit liegen",
  path: ["endsAt"],
});

// ── Helper: extract field errors from ZodError ──────────────────────

export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (key && !fieldErrors[String(key)]) {
      fieldErrors[String(key)] = issue.message;
    }
  }
  return fieldErrors;
}
