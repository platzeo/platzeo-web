/**
 * The public API as an OpenAPI 3.1 document, served at /api/v1/openapi.json.
 *
 * Bodies and answers come from the schemas the routes use
 * (lib/api-v1-schemas.ts). tests/unit/api-v1-openapi.test.ts compares the
 * paths, methods and permissions with the route files and the manifest, so a
 * new endpoint cannot be missing here. The reference page reads the
 * endpoints from this file too.
 */
import { z } from "zod";
import {
  v1AvailabilityQuery,
  v1CancelReservation,
  v1ChangeReservation,
  v1ChangedReservation,
  v1CreateReservation,
  v1CreateWebhook,
  v1CreatedReservation,
  v1CreatedWebhook,
  v1Guest,
  v1GuestList,
  v1GuestQuery,
  v1IdempotencyKey,
  v1InfoQuery,
  v1Reservation,
  v1ReservationQuery,
  v1ReservationList,
  v1WebhookList,
} from "@/lib/api-v1-schemas";
import type { Permission } from "@/lib/permissions/catalogue";

export type V1Method = "GET" | "POST" | "PATCH" | "DELETE";

export type V1Endpoint = {
  method: V1Method;
  path: string;
  /** What it does, one or two sentences. */
  description: string;
  scope: Permission;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** Status of a success. */
  status: 200 | 201;
  answer: z.ZodType;
  /** Codes beyond the ones every endpoint can answer. */
  errors?: readonly string[];
};

export const V1_ENDPOINTS: readonly V1Endpoint[] = [
  {
    method: "GET",
    path: "/restaurants",
    description: "Das Restaurant, zu dem der Schlüssel oder das Token gehört. Die Antwort ist eine Liste mit genau einem Eintrag.",
    scope: "api.restaurants.read",
    status: 200,
    answer: z.array(
      z.strictObject({
        slug: z.string(),
        name: z.string(),
        plan: z.string(),
        primaryColor: z.string().nullable(),
        themeMode: z.string().nullable(),
      }),
    ),
  },
  {
    method: "GET",
    path: "/restaurant/{slug}/info",
    description: "Name, Adresse, Telefon und Öffnungszeiten.",
    scope: "api.restaurants.read",
    query: v1InfoQuery,
    status: 200,
    answer: z.strictObject({
      name: z.string(),
      address: z.string(),
      phone: z.string(),
      hours: z.record(z.string(), z.string()),
      cuisine: z.array(z.string()),
    }),
  },
  {
    method: "GET",
    path: "/restaurant/{slug}/availability",
    description: "Die nächsten freien Zeiten für eine Online-Reservierung.",
    scope: "api.availability.read",
    query: v1AvailabilityQuery,
    status: 200,
    answer: z.strictObject({
      slots: z.array(
        z.strictObject({ date: z.string(), time: z.string(), maxGuests: z.number().int(), request: z.boolean() }),
      ),
      bookingOpen: z.boolean(),
      partySize: z.number().int(),
      count: z.number().int(),
    }),
    errors: ["PARTY_SIZE_TOO_LARGE", "PARTY_SIZE_TOO_SMALL"],
  },
  {
    method: "GET",
    path: "/reservations",
    description: "Reservierungen, seitenweise.",
    scope: "api.reservations.read",
    query: v1ReservationQuery,
    status: 200,
    answer: v1ReservationList,
  },
  {
    method: "GET",
    path: "/reservations/{id}",
    description: "Eine Reservierung.",
    scope: "api.reservations.read",
    status: 200,
    answer: v1Reservation,
  },
  {
    method: "POST",
    path: "/reservations",
    description:
      "Legt eine Reservierung an, mit denselben Regeln wie die Buchungsseite: Öffnungszeiten, wie weit im Voraus, Personenzahl, freie Tische. Der Gast bekommt dieselben E-Mails, und die Reservierung zählt zum Kontingent des Tarifs.",
    scope: "api.reservations.write",
    body: v1CreateReservation,
    status: 201,
    answer: v1CreatedReservation,
    errors: [
      "IDEMPOTENCY_KEY_REUSED",
      "IDEMPOTENCY_IN_PROGRESS",
      "BOOKING_DISABLED",
      "NO_TABLES_AVAILABLE",
      "SLOT_NOT_AVAILABLE",
      "PARTY_SIZE_TOO_LARGE",
      "PARTY_SIZE_TOO_SMALL",
      "TOO_SOON",
      "TOO_FAR_AHEAD",
      "DATE_IN_PAST",
      "SAME_DAY_CLOSED",
      "RESTAURANT_CLOSED",
      "OUTSIDE_OPENING_HOURS",
      "EVENT_BLOCKED",
      "CUSTOM_FIELD_REQUIRED",
      "GUARANTEE_REQUIRED",
    ],
  },
  {
    method: "PATCH",
    path: "/reservations/{id}",
    description:
      "Ändert die Felder, die im Body stehen, wie eine Änderung im Admin. Wer bestätigt, verschiebt oder vergrößert, braucht einen Tisch wie bei einer Online-Buchung: Ist der bisherige belegt oder zu klein, nimmt platzeo einen anderen freien, und ohne freien Tisch bleibt alles, wie es war (NO_FREE_TABLE). Öffnungszeiten prüft platzeo beim Ändern nicht.",
    scope: "api.reservations.write",
    body: v1ChangeReservation,
    status: 200,
    answer: v1ChangedReservation,
    errors: ["RESERVATION_CHANGED", "INVALID_STATUS_CHANGE", "NO_FREE_TABLE", "NO_CHANGES", "OFFER_WAITS_FOR_GUEST", "RESERVATION_LOCKED"],
  },
  {
    method: "POST",
    path: "/reservations/{id}/cancel",
    description: "Storniert eine Reservierung. Eine offene Anfrage ist damit abgelehnt.",
    scope: "api.reservations.write",
    body: v1CancelReservation,
    status: 200,
    answer: v1ChangedReservation,
    errors: ["RESERVATION_CHANGED", "INVALID_STATUS_CHANGE"],
  },
  {
    method: "GET",
    path: "/guests",
    description: "Die Gäste mit genau dieser E-Mail-Adresse oder Telefonnummer. Eine Liste aller Gäste gibt es nicht.",
    scope: "api.guests.read",
    query: v1GuestQuery,
    status: 200,
    answer: v1GuestList,
    errors: ["MISSING_PARAMETER"],
  },
  {
    method: "GET",
    path: "/guests/{id}",
    description: "Ein Gast.",
    scope: "api.guests.read",
    status: 200,
    answer: v1Guest,
  },
  {
    method: "GET",
    path: "/webhooks",
    description: "Die Webhooks, die mit diesem Schlüssel angelegt wurden.",
    scope: "api.webhooks.manage",
    status: 200,
    answer: v1WebhookList,
  },
  {
    method: "POST",
    path: "/webhooks",
    description:
      "Richtet einen Webhook ein. Der Schlüssel muss lesen dürfen, was der Webhook sendet: für Reservierungen und die Warteliste api.reservations.read, für alle anderen Ereignisse api.guests.read. Ohne api.guests.read fehlen in Reservierungen und Einträgen der Warteliste Kontaktdaten, Anlass, Wünsche und eigene Antworten des Gastes. Er erscheint in den Einstellungen des Restaurants und endet, wenn der Schlüssel widerrufen wird oder abläuft.",
    scope: "api.webhooks.manage",
    body: v1CreateWebhook,
    status: 201,
    answer: v1CreatedWebhook,
    errors: ["WEBHOOK_URL_INVALID", "WEBHOOK_URL_NOT_HTTPS", "WEBHOOK_URL_NOT_PUBLIC", "WEBHOOK_URL_HAS_CREDENTIALS", "TOO_MANY_WEBHOOKS"],
  },
  {
    method: "DELETE",
    path: "/webhooks/{id}",
    description: "Beendet einen Webhook dieses Schlüssels.",
    scope: "api.webhooks.manage",
    status: 200,
    answer: z.strictObject({ deleted: z.literal(true) }),
  },
];

const PAYMENT_NAMES = new Set(["payment", "keepPayment", "GUARANTEE_REQUIRED", "RESERVATION_LOCKED"]);

/** Fields, events and codes that exist only where guests can pay (lib/payments/config.ts). */
export const aboutPayments = (name: string) => PAYMENT_NAMES.has(name) || name.startsWith("payment.");

type Json = Record<string, unknown>;

/** A JSON schema without the fields and events about payments. */
function withoutPayments(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((v) => typeof v !== "string" || !aboutPayments(v)).map(withoutPayments);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([name]) => !aboutPayments(name)).map(([name, v]) => [name, withoutPayments(v)]),
  );
}

/** The schema without the dialect line, which belongs to a whole document. */
function schemaOf(schema: z.ZodType, io: "input" | "output"): Json {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Json;
  void _dialect;
  return rest;
}

const json = (schema: Json) => ({ "application/json": { schema } });

/** "createReservation" and the like: names for generated clients. */
function operationId({ method, path }: V1Endpoint): string {
  const parts = path.split("/").filter(Boolean);
  const words = parts.filter((p) => !p.startsWith("{"));
  const verb = { GET: "get", POST: "create", PATCH: "update", DELETE: "delete" }[method];
  if (words[words.length - 1] === "cancel") return "cancelReservation";
  const one = method !== "GET" || path.endsWith("}");
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  return verb + (one ? name.replace(/s$/, "") : name);
}

/** `payments`: guests can pay here. Without it the document does not name what comes with it. */
export function openApiDocument({ payments }: { payments: boolean }): Json {
  const shapeOf = (schema: z.ZodType, io: "input" | "output") =>
    (payments ? schemaOf(schema, io) : withoutPayments(schemaOf(schema, io))) as Json;
  const paths: Record<string, Json> = {};
  for (const endpoint of V1_ENDPOINTS) {
    const parameters: Json[] = [...endpoint.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    for (const [name, field] of Object.entries(endpoint.query?.shape ?? {})) {
      const { description, ...schema } = schemaOf(field as z.ZodType, "input");
      parameters.push({ name, in: "query", required: false, description, schema });
    }
    if (endpoint.method === "POST" && endpoint.path === "/reservations") {
      const { description, ...schema } = schemaOf(v1IdempotencyKey, "input");
      parameters.push({ name: "Idempotency-Key", in: "header", required: false, description, schema });
    }
    const codes = endpoint.errors?.filter((code) => payments || !aboutPayments(code));
    (paths[endpoint.path] ??= {})[endpoint.method.toLowerCase()] = {
      operationId: operationId(endpoint),
      summary: endpoint.description.split(/(?<=[.:]) /)[0].replace(/[.:]$/, ""),
      description: `${endpoint.description} Berechtigung: ${endpoint.scope}.`,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(endpoint.body
        ? { requestBody: { required: endpoint.body !== v1CancelReservation, content: json(shapeOf(endpoint.body, "input")) } }
        : {}),
      responses: {
        [endpoint.status]: { description: "Erfolg", content: json(shapeOf(endpoint.answer, "output")) },
        default: {
          description: codes ? `Fehler. Eigene Codes: ${codes.join(", ")}` : "Fehler",
          content: json({ $ref: "#/components/schemas/Error" }),
        },
      },
      "x-permission": endpoint.scope,
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "platzeo API",
      version: "1",
      description: "Reservierungen, Gäste, freie Zeiten und Webhooks eines Restaurants. Ein Schlüssel oder Token gilt für genau ein Restaurant.",
    },
    servers: [{ url: "https://www.platzeo.de/api/v1" }],
    security: [{ apiKey: [] }, { oauth: [] }],
    paths,
    components: {
      securitySchemes: {
        apiKey: { type: "apiKey", in: "header", name: "X-API-Key" },
        oauth: { type: "http", scheme: "bearer" },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error", "code"],
          properties: {
            error: { type: "string", description: "ein deutscher Satz" },
            code: { type: "string", description: "fester Code, an dem ein Programm den Fall erkennt" },
            errors: { type: "object", additionalProperties: { type: "string" }, description: "ein Satz je Feld bei VALIDATION_FAILED" },
          },
        },
      },
    },
  };
}
