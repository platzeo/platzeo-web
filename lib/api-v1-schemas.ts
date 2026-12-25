/**
 * What the public API takes and answers, once: the routes check requests
 * with these schemas, the OpenAPI file (lib/api-v1-openapi.ts) and the field
 * lists of the reference page are made from them, and the API tests parse
 * real answers with them.
 *
 * Objects are strict: a field that does not exist is refused instead of
 * being ignored, so a typing mistake cannot pass unnoticed.
 */
import { z } from "zod";
import { BOOKING_FIELD_LIMITS, MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { isDateStr } from "@/lib/dates";
import { RESERVATION_STATUSES } from "@/lib/reservation-status";
import { isPhoneNumber } from "@/lib/validations";
import { PAYMENT_STATES } from "@/lib/payments/words";
import { WEBHOOK_EVENTS, WEBHOOK_FIELDS } from "@/lib/webhook-payloads";

const R = WEBHOOK_FIELDS.reservation;
const G = WEBHOOK_FIELDS.guest;
const WITH_GUESTS = "Nur mit der Berechtigung api.guests.read";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein Datum im Format JJJJ-MM-TT angeben.")
  .refine(isDateStr, "Dieses Datum gibt es nicht.");
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Bitte eine Uhrzeit im Format HH:MM angeben.");
const INSTANT = "Bitte einen Zeitpunkt mit Zeitzone angeben, zum Beispiel 2026-04-20T17:30:00Z.";
const NUMBER = "Bitte eine Telefonnummer mit mindestens fünf Ziffern angeben.";

// ── Answers ───────────────────────────────────────────────────────

export const v1ReservationGuest = z.strictObject({
  id: z.string().describe(G.id),
  firstName: z.string().describe(G.firstName),
  lastName: z.string().describe(G.lastName),
  email: z.string().nullable().optional().describe(`${G.email}. ${WITH_GUESTS}`),
  phone: z.string().nullable().optional().describe(`${G.phone}. ${WITH_GUESTS}`),
});

export const v1Reservation = z.strictObject({
  id: z.string().describe(R.id),
  revision: z.number().int().describe("zählt die Änderungen; beim Ändern mitsenden, damit niemand etwas überschreibt"),
  status: z.enum(RESERVATION_STATUSES).describe(R.status),
  offeredUntil: z
    .string()
    .nullable()
    .describe("gesetzt, wenn der Tisch einem Gast von der Warteliste angeboten ist, ISO 8601: Bis dahin kann er annehmen. Sonst null"),
  date: z.string().describe(R.date),
  time: z.string().describe(R.time),
  partySize: z.number().int().describe(R.partySize),
  durationMinutes: z.number().int().describe(R.durationMinutes),
  tables: z.array(z.strictObject({ id: z.string(), name: z.string().nullable() })).describe(R.tables),
  source: z.string().describe("online, phone, walkin, google, api oder directory (Verzeichnis auf platzeo.de)"),
  occasion: z.string().nullable().describe(`${R.occasion}. ${WITH_GUESTS}, sonst immer null`),
  notes: z.string().nullable().describe(`${R.notes}. ${WITH_GUESTS}, sonst immer null`),
  customFields: z
    .array(z.strictObject({ label: z.string(), value: z.string() }))
    .describe(`${R.customFields}. ${WITH_GUESTS}, sonst immer leer`),
  payment: z
    .strictObject({
      kind: z.enum(["card", "deposit"]).describe("card: hinterlegte Karte, deposit: Anzahlung"),
      state: z.enum(PAYMENT_STATES).describe(
        "card und deposit: hinterlegt oder angezahlt; kept: Anzahlung nach später Absage oder No-Show einbehalten; collected: Gebühr eingezogen; waits_for_guest: der Gast soll die Gebühr selbst bezahlen; refunded: erstattet; disputed: bei der Bank beanstandet; released: Karte gelöscht; missing: ohne angenommen",
      ),
      amount: z.number().int().describe("Höchstbetrag oder Anzahlung in Cent"),
      paid: z.number().int().describe("bezahlt, in Cent"),
      refunded: z.number().int().describe("erstattet oder auf dem Weg zurück, in Cent"),
      freeUntil: z.string().nullable().describe("bis dahin kostenlos stornierbar, ISO 8601"),
    })
    .nullable()
    .describe("Karte oder Anzahlung zur Reservierung, null ohne"),
  guest: v1ReservationGuest.nullable().describe("null bei Laufkundschaft ohne Namen und bei gelöschten Gästen"),
  createdAt: z.string().nullable().describe(R.createdAt),
  updatedAt: z.string().nullable().describe(R.updatedAt),
});
/** `payment` is left out where guests cannot pay, as in the description of the API. */
export type V1Reservation = Omit<z.infer<typeof v1Reservation>, "payment"> & Partial<Pick<z.infer<typeof v1Reservation>, "payment">>;

export const v1ReservationList = z.strictObject({
  reservations: z.array(v1Reservation),
  nextCursor: z.string().nullable().describe("für die nächste Seite als cursor mitsenden; null auf der letzten"),
});

export const v1CreatedReservation = v1Reservation.extend({
  verificationRequired: z
    .boolean()
    .describe("true, wenn der Gast die Reservierung erst über den Link in der E-Mail bestätigen muss"),
});

export const v1ChangedReservation = v1Reservation.extend({
  guestNotified: z
    .enum(["confirmed", "declined", "cancelled", "changed", "reopened", "unconfirmed"])
    .nullable()
    .describe("welche E-Mail der Gast bekommt, sonst null"),
});

export const v1Guest = z.strictObject({
  id: z.string().describe(G.id),
  firstName: z.string().describe(G.firstName),
  lastName: z.string().describe(G.lastName),
  email: z.string().nullable().describe(G.email),
  phone: z.string().nullable().describe(G.phone),
  marketingConsent: z.boolean().describe(WEBHOOK_FIELDS.guestProfile.marketingConsent),
  createdAt: z.string().nullable().describe(WEBHOOK_FIELDS.guestProfile.createdAt),
});

export type V1Guest = z.infer<typeof v1Guest>;

export const v1GuestList = z.strictObject({ guests: z.array(v1Guest) });

export const v1Webhook = z.strictObject({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  events: z.array(z.string()),
  active: z.boolean().describe("false, wenn das Restaurant den Webhook pausiert hat"),
  createdAt: z.string(),
});

export const v1WebhookList = z.strictObject({ webhooks: z.array(v1Webhook) });

export const v1CreatedWebhook = v1Webhook.extend({
  secret: z.string().describe("Schlüssel für die Signatur; steht nur in dieser Antwort"),
});

// ── Requests ──────────────────────────────────────────────────────

const PARTY = "Bitte eine ganze Zahl ab 1 angeben.";
const partySize = z.number(PARTY).int(PARTY).min(1, PARTY).max(200, "Mehr als 200 Personen sind nicht möglich.");
const revision = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("revision der Reservierung, wie Sie sie gelesen haben; hat inzwischen jemand dasselbe geändert, kommt 409");
const notifyGuest = z
  .boolean()
  .optional()
  .describe("false: Der Gast bekommt zu dieser Änderung keine E-Mail. Ohne Angabe bekommt er sie");

export const v1CreateReservation = z.strictObject({
  date: day.describe("Tag, JJJJ-MM-TT"),
  time: clock.describe("Uhrzeit, HH:MM, eine der freien Zeiten"),
  partySize: partySize.describe("Personenzahl"),
  guest: z.strictObject({
    firstName: z.string().trim().min(1, "Bitte den Vornamen angeben.").max(100).describe("Vorname"),
    lastName: z.string().trim().min(1, "Bitte den Nachnamen angeben.").max(100).describe("Nachname"),
    email: z
      .string("Bitte eine E-Mail-Adresse angeben.")
      .trim()
      .max(254)
      .pipe(z.email("Bitte eine gültige E-Mail-Adresse angeben."))
      .describe("dorthin gehen die Bestätigung und der Link zum Stornieren"),
    phone: z
      .string()
      .trim()
      .max(50)
      .refine(isPhoneNumber, "Bitte eine gültige Telefonnummer angeben.")
      .optional()
      .describe("Telefonnummer. Pflicht, wenn das Restaurant sie auf seiner Buchungsseite verlangt"),
  }),
  occasion: z.string().max(BOOKING_FIELD_LIMITS.optionLength).optional().describe("Anlass"),
  notes: z.string().max(1000).optional().describe("Wünsche des Gastes"),
  customFields: z
    .array(
      z.strictObject({
        label: z.string().max(BOOKING_FIELD_LIMITS.customFieldLabel),
        value: z.string().max(BOOKING_FIELD_LIMITS.customFieldValue),
      }),
    )
    .max(BOOKING_FIELD_LIMITS.customFields)
    .optional()
    .describe("Antworten auf die eigenen Fragen des Restaurants, je label und value"),
  lang: z.enum(["de", "en"]).optional().describe("Sprache der E-Mails an den Gast; ohne Angabe die der Buchungsseite"),
});
export type V1CreateReservation = z.infer<typeof v1CreateReservation>;

const changes = {
  status: z
    .enum(["confirmed", "seated", "completed", "no_show"], "Möglich sind confirmed, seated, completed und no_show. Zum Stornieren gibt es einen eigenen Endpunkt.")
    .optional()
    .describe("confirmed, seated, completed oder no_show"),
  date: day.optional().describe("neuer Tag"),
  time: clock.optional().describe("neue Uhrzeit"),
  partySize: partySize.optional().describe("neue Personenzahl"),
  durationMinutes: z.number().int().min(15).max(MAX_VISIT_MINUTES).optional().describe("geplante Dauer in Minuten"),
  occasion: z.string().max(100).nullable().optional().describe("Anlass"),
  notes: z.string().max(2000).nullable().optional().describe("Wünsche des Gastes"),
};

/** At least one change, said to people here and to generators in `anyOf`. */
export const v1ChangeReservation = z
  .strictObject({ revision, ...changes, notifyGuest })
  .refine((input) => Object.keys(changes).some((field) => field in input), {
    error: "Die Anfrage nennt nichts, was sich ändern soll.",
    params: { code: "NO_CHANGES" },
  })
  .meta({ anyOf: Object.keys(changes).map((field) => ({ required: [field] })) });
export type V1ChangeReservation = z.infer<typeof v1ChangeReservation>;

export const v1CancelReservation = z.strictObject({
  revision,
  notifyGuest,
  keepPayment: z
    .boolean()
    .optional()
    .describe(
      "Nur nach der kostenlosen Frist: true behält die Anzahlung oder die hinterlegte Karte. Sonst geht die Anzahlung zurück und die Karte wird gelöscht. Eine schon eingezogene Gebühr bleibt in jedem Fall, erstatten können sie Inhaber und Manager.",
    ),
});

export const v1CreateWebhook = z.strictObject({
  name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(100).describe("so heißt er in den Einstellungen des Restaurants"),
  url: z.string().trim().min(1).max(2000).describe("öffentliche Adresse mit https"),
  events: z.array(z.enum(WEBHOOK_EVENTS, "Eines der Ereignisse gibt es nicht.")).min(1, "Bitte mindestens ein Ereignis angeben.").describe("Ereignisse, die gesendet werden"),
});

// ── Query strings and headers ─────────────────────────────────────
// Read with v1Query() (lib/api-v1.ts).

const STATUS_LIST = `(?:${RESERVATION_STATUSES.join("|")})`;

export const v1ReservationQuery = z.strictObject({
  from: day.optional().describe("Erster Tag, JJJJ-MM-TT. Ohne from, to und updatedSince beginnt die Liste heute."),
  to: day.optional().describe("Letzter Tag, JJJJ-MM-TT."),
  status: z
    .string()
    .regex(new RegExp(`^${STATUS_LIST}(?:,${STATUS_LIST})*$`), `Möglich sind ${RESERVATION_STATUSES.join(", ")}, mehrere durch Komma getrennt.`)
    .optional()
    .describe(`Nur diese Status, mehrere durch Komma getrennt: ${RESERVATION_STATUSES.join(", ")}.`),
  updatedSince: z
    .string()
    // A time without a zone would mean something else on every server.
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/, INSTANT)
    .refine((value) => !Number.isNaN(Date.parse(value)), INSTANT)
    .optional()
    .describe(
      "Nur was seit diesem Zeitpunkt angelegt oder geändert wurde, ISO 8601 mit Zeitzone. Die Liste ist dann nach der letzten Änderung sortiert, sonst nach Tag und Uhrzeit.",
    ),
  limit: z.number().int().min(1).max(100).default(50).describe("Einträge je Seite, 1 bis 100. Ohne Angabe 50."),
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/, "Diesen cursor gibt es nicht. Bitte beginnen Sie ohne cursor.")
    .optional()
    .describe("nextCursor der vorigen Seite."),
});

export const v1GuestQuery = z.strictObject({
  email: z.email("Bitte eine E-Mail-Adresse angeben.").max(254).optional().describe("E-Mail-Adresse, genau."),
  phone: z
    .string()
    .min(1, NUMBER)
    .max(50, NUMBER)
    .refine(isPhoneNumber, NUMBER)
    .optional()
    .describe("Telefonnummer in beliebiger Schreibweise. Entweder email oder phone."),
});

export const v1InfoQuery = z.strictObject({
  lang: z.enum(["de", "en"]).optional().describe("de oder en, die Sprache der Wörter in der Antwort. Ohne Angabe gilt die Sprache der Buchungsseite."),
});

/** The most times one answer of the availability endpoint lists. */
export const V1_MAX_TIMES = 10;

export const v1AvailabilityQuery = z.strictObject({
  count: z.number().int().min(1).max(V1_MAX_TIMES).default(3).describe("Wie viele Zeiten, 1 bis 10. Ohne Angabe 3."),
  partySize: z.number().int().min(1).optional().describe("Für wie viele Personen. Ohne Angabe 2."),
});

export const v1IdempotencyKey = z
  .string()
  .regex(/^[\x21-\x7e]{1,200}$/, "Der Header Idempotency-Key muss 1 bis 200 Zeichen ohne Leerzeichen haben, zum Beispiel eine UUID.")
  .describe(
    "Eine Kennung Ihrer Wahl je Reservierung, zum Beispiel eine UUID. Dieselbe Anfrage noch einmal legt keine zweite an. Gilt 24 Stunden.",
  );
