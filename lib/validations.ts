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
  .regex(/^\d{2}:\d{2}$/, "Ungültiges Zeitformat (HH:MM)");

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
  source: z.enum(["phone", "walkin", "online"]),
  occasion: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(["pending", "confirmed", "seated"]),
});

// ── Server-side booking reserve (API) ───────────────────────────────

export const bookingReserveApiSchema = z.object({
  date: dateField,
  time: timeField,
  partySize: z.number().int().min(1, "partySize must be at least 1"),
  firstName: z.string().min(1, "firstName is required"),
  lastName: z.string().min(1, "lastName is required"),
  email: z.string().min(1, "email is required").email("email is invalid"),
  phone: z.string().optional(),
  occasion: z.string().optional(),
  notes: z.string().optional(),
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
  tags: z.array(z.string()).optional(),
  status: z.enum(["free", "reserved", "occupied", "maintenance"]).optional(),
  sortOrder: z.number().int().optional(),
  posX: z.number().int().min(0).max(100).nullable().optional(),
  posY: z.number().int().min(0).max(100).nullable().optional(),
  rotation: z.number().int().min(0).max(359).optional(),
  shape: z.enum(["rect", "round"]).optional(),
  combinableWith: z.array(z.string()).optional(),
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

export const shiftSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  name: z.string().min(1, "Name ist erforderlich"),
  startTime: timeField,
  endTime: timeField,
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
