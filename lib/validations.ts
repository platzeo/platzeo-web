import { z } from "zod";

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

const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datumsformat");

// ── Guest schema ────────────────────────────────────────────────────

export const guestSchema = z.object({
  firstName: z.string().min(1, "Vorname ist erforderlich"),
  lastName: z.string().min(1, "Nachname ist erforderlich"),
  email: emailField,
  phone: phoneField,
});

// ── Booking reservation (public booking form) ───────────────────────

export const bookingReservationSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1, "Mindestens 1 Person"),
  firstName: z.string().min(1, "Vorname ist erforderlich"),
  lastName: z.string().min(1, "Nachname ist erforderlich"),
  email: emailField,
  phone: z.string().optional(),
  occasion: z.string().optional(),
  notes: z.string().optional(),
});

// ── Admin reservation (new reservation modal) ───────────────────────

export const adminReservationSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1, "Mindestens 1 Person"),
  firstName: z.string().min(1, "Vorname ist erforderlich"),
  lastName: z.string().min(1, "Nachname ist erforderlich"),
  email: emailField,
  phone: phoneField,
  tableId: z.string().optional(),
  combinedTableIds: z.array(z.string()).optional(),
  source: z.enum(["phone", "walkin", "online"]),
  occasion: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(["pending", "confirmed", "seated"]),
});

// ── Server-side booking reserve (API) ───────────────────────────────

export const bookingReserveApiSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1, "partySize must be at least 1").max(200),
  firstName: z.string().min(1, "firstName is required").max(100),
  lastName: z.string().min(1, "lastName is required").max(100),
  email: z.string().min(1, "email is required").email("email is invalid").max(254),
  phone: z.string().max(50).optional(),
  occasion: z.string().max(100).optional(),
  notes: z.string().max(1000).optional(),
});

// ── Server-side admin reservation create (API) ──────────────────────

export const adminReservationApiSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1),
  guestEmail: z.string().min(1, "guestEmail is required").email(),
  guestFirstName: z.string().min(1, "guestFirstName is required"),
  guestLastName: z.string().min(1, "guestLastName is required"),
  guestPhone: z.string().optional(),
  tableId: z.string().optional(),
  combinedTableIds: z.array(z.string()).optional(),
  requiredTagIds: z.array(z.string().uuid()).optional(),
  durationMinutes: z.number().int().positive().optional(),
  bufferMinutes: z.number().int().min(0).optional(),
  status: z.enum(["pending", "confirmed", "seated", "completed", "cancelled", "no_show"]).optional(),
  occasion: z.string().optional(),
  notes: z.string().optional(),
  source: z.enum(["online", "phone", "walkin", "google", "api"]).optional(),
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
  name: z.string().min(1, "name is required"),
  slug: z.string().min(1, "slug is required")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase alphanumeric with hyphens"),
  city: z.string().optional(),
  country: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().or(z.literal("")).optional(),
  ownerEmail: z.string().email().or(z.literal("")).optional(),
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

export const restaurantUpdateSchema = z.object({
  name: z.string().min(1, "Name ist erforderlich").optional(),
  description: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email("E-Mail ist ungültig").or(z.literal("")).optional(),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Ungültiger Slug").optional(),
  primaryColor: z.string().optional(),
  logoUrl: z.string().optional(),
  heroImageUrl: z.string().optional(),
  minAdvanceHours: z.number().int().min(0).optional(),
  maxAdvanceDays: z.number().int().min(1).optional(),
  slotIntervalMinutes: z.number().int().min(5).optional(),
  defaultTurnoverMinutes: z.number().int().min(15).optional(),
  turnoverByPartySize: z.record(z.string(), z.number()).optional(),
  bufferMinutes: z.number().int().min(0).optional(),
  maxPartySize: z.number().int().min(1).optional(),
  requestModeAbovePartySize: z.number().int().nullable().optional(),
  confirmationMode: z.enum(["instant", "request"]).optional(),
  requireEmailVerification: z.boolean().optional(),
  capacityUnit: z.enum(["covers", "tables"]).optional(),
  tableWarningMinutes: z.number().int().min(0).optional(),
  floorPlanElements: z.array(z.object({
    id: z.string(),
    type: z.enum(["wall", "divider", "label"]),
    x1: z.number().min(0).max(100),
    y1: z.number().min(0).max(100),
    x2: z.number().min(0).max(100),
    y2: z.number().min(0).max(100),
    label: z.string().optional(),
  })).optional(),
  // Booking page customization
  bookingPageActive: z.boolean().optional(),
  deactivationMessage: z.string().nullable().optional(),
  // Design & Layout
  themeMode: z.enum(["light", "dark", "auto"]).optional(),
  fontFamily: z.string().optional(),
  cornerRadius: z.number().int().min(0).max(24).optional(),
  buttonStyle: z.enum(["filled", "outlined", "soft"]).optional(),
  heroStyle: z.enum(["gradient", "fullwidth", "compact", "sidebyside"]).optional(),
  customCss: z.string().nullable().optional(),
  // Content & Text
  pageTitle: z.string().nullable().optional(),
  welcomeText: z.string().nullable().optional(),
  formHeading: z.string().nullable().optional(),
  stepLabels: z.object({
    step1: z.string().optional(),
    step2: z.string().optional(),
    step3: z.string().optional(),
  }).nullable().optional(),
  confirmationMsg: z.string().nullable().optional(),
  pendingMsg: z.string().nullable().optional(),
  footerText: z.string().nullable().optional(),
  bookingLanguage: z.enum(["de", "en"]).optional(),
  // Form Fields
  phoneVisible: z.boolean().optional(),
  notesVisible: z.boolean().optional(),
  occasionVisible: z.boolean().optional(),
  occasionOptions: z.array(z.string()).nullable().optional(),
  customFields: z.array(z.object({
    label: z.string().min(1),
    type: z.enum(["text", "select"]),
    required: z.boolean(),
  })).max(3).nullable().optional(),
  termsEnabled: z.boolean().optional(),
  termsUrl: z.string().nullable().optional(),
  newsletterEnabled: z.boolean().optional(),
  newsletterLabel: z.string().nullable().optional(),
  guestCountStyle: z.enum(["buttons", "dropdown", "stepper"]).optional(),
  // Widgets & Social
  ogTitle: z.string().nullable().optional(),
  ogDescription: z.string().nullable().optional(),
  ogImageUrl: z.string().nullable().optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: "At least one field must be provided",
});

// ── Table schema ────────────────────────────────────────────────────

export const tableSchema = z.object({
  name: z.string().min(1, "Name ist erforderlich"),
  areaId: z.string().nullable().optional(),
  minCapacity: z.number().int().min(1, "Min. Kapazität muss mindestens 1 sein"),
  maxCapacity: z.number().int().min(1, "Max. Kapazität muss mindestens 1 sein"),
  isOnlineBookable: z.boolean().optional(),
  isCombinable: z.boolean().optional(),
  tags: z.array(z.string().uuid("Ungültige Tag-ID")).optional(),
  status: z.enum(["free", "reserved", "occupied", "maintenance"]).optional(),
  sortOrder: z.number().int().optional(),
  posX: z.number().int().min(0).max(100).nullable().optional(),
  posY: z.number().int().min(0).max(100).nullable().optional(),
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
}).refine((data) => data.maxCapacity >= data.minCapacity, {
  message: "Max. Kapazität muss ≥ Min. Kapazität sein",
  path: ["maxCapacity"],
});

// ── Login schema ────────────────────────────────────────────────────

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Passwort ist erforderlich"),
});

// ── Shift schema ────────────────────────────────────────────────────

// Extended time field that allows hours beyond 23 (e.g. "25:30" for 01:30 next day)
const extendedTimeField = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "Ungültiges Zeitformat (HH:MM)")
  .refine((v) => {
    const [h, m] = v.split(":").map(Number);
    return h >= 0 && h <= 29 && m >= 0 && m <= 59;
  }, "Stunden 00–29, Minuten 00–59");

export const shiftSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  name: z.string().min(1, "Name ist erforderlich"),
  startTime: timeField,
  endTime: extendedTimeField,
  capacity: z.number().int().min(1).optional(),
  isActive: z.boolean().optional(),
});

export const shiftsUpdateSchema = z.object({
  shifts: z.array(shiftSchema),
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
