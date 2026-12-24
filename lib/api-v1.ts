import { ZodDefault, ZodNumber, ZodOptional, type z, type ZodObject, type ZodType } from "zod";
import { hasIllFormedText, hasNulByte, issueMessage } from "@/lib/api-errors";

/**
 * Answers of the public API (/api/v1), in one shape.
 *
 * Every error is JSON with a German sentence in `error` and a stable `code`
 * a client can switch on. The codes of this file:
 *
 *   NOT_FOUND            404  the restaurant (or the endpoint) does not exist
 *                             for this credential
 *   INVALID_PARAMETER    400  a query parameter is not what the reference
 *                             allows; `parameter` names it
 *   UNKNOWN_PARAMETER    400  a query parameter the endpoint does not know;
 *                             `parameter` names it
 *   PARTY_SIZE_TOO_SMALL 400  `partySize` is below what the restaurant takes
 *                             online; `min` is the limit
 *   PARTY_SIZE_TOO_LARGE 400  `partySize` is above what the restaurant takes
 *                             online; `max` is the limit
 *   INVALID_JSON         400  the body is not a JSON object
 *   VALIDATION_FAILED    400  fields of the body are wrong; `errors` holds one
 *                             sentence per field
 *   METHOD_NOT_ALLOWED   405  with an `Allow` header (answered in proxy.ts)
 *
 * Creating and changing reservations adds the codes of the booking page
 * (lib/booking-errors.ts) and those of lib/api-v1-reservations.ts and
 * lib/api-v1-idempotency.ts. The reference page lists them.
 *
 * authorize() adds UNAUTHENTICATED (401), FORBIDDEN (403, with `permission`),
 * TENANT_LOCKED (403) and RATE_LIMITED (429, with `Retry-After`).
 *
 * No answer is cached on the way: the data is a restaurant's, and what is
 * free changes by the minute.
 */

export const V1_HEADERS = { "Cache-Control": "no-store" } as const;

export function v1Json(data: unknown, init: { status?: number } = {}): Response {
  return Response.json(data, { status: init.status ?? 200, headers: V1_HEADERS });
}

export function v1Error(
  status: number,
  code: string,
  error: string,
  extras: Record<string, unknown> = {},
): Response {
  return Response.json({ error, code, ...extras }, { status, headers: V1_HEADERS });
}

/**
 * The credential is for one restaurant. Any other slug, existing or not,
 * gets this same answer.
 */
export function v1RestaurantNotFound(): Response {
  return v1Error(404, "NOT_FOUND", "Restaurant nicht gefunden");
}

/**
 * A whole number from the query string. `null`: the parameter is absent
 * (use the default). An error: it is there but is not a whole number
 * between `min` and `max`. Nothing is clamped or guessed: a caller that asks
 * for something else than it gets an answer for cannot tell.
 */
export function v1WholeNumber(
  params: URLSearchParams,
  name: string,
  range: { min: number; max: number },
  /** The upper limit to name in the refusal, when it is not `range.max`. */
  shownMax: number = range.max,
): number | null | Response {
  const all = params.getAll(name);
  if (all.length === 0) return null;
  const raw = all[0];
  const value = all.length === 1 && /^\d{1,6}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < range.min || value > range.max) {
    return v1Error(
      400,
      "INVALID_PARAMETER",
      `Der Parameter ${name} muss eine ganze Zahl von ${range.min} bis ${shownMax} sein.`,
      { parameter: name, min: range.min, max: shownMax },
    );
  }
  return value;
}

/** Refuses query parameters the endpoint does not know. */
export function v1UnknownParameter(params: URLSearchParams, known: readonly string[]): Response | null {
  for (const name of params.keys()) {
    if (!known.includes(name)) {
      return v1Error(400, "UNKNOWN_PARAMETER", `Den Parameter ${name.slice(0, 40)} gibt es bei diesem Endpunkt nicht.`, {
        parameter: name.slice(0, 40),
      });
    }
  }
  return null;
}

/**
 * The query string, checked with the schema the OpenAPI file describes it
 * with. The first thing wrong is refused: a parameter that does not exist
 * or is there twice, or a value outside its schema.
 */
export function v1Query<S extends ZodObject>(params: URLSearchParams, schema: S): z.infer<S> | Response {
  const unknown = v1UnknownParameter(params, Object.keys(schema.shape));
  if (unknown) return unknown;
  const given: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(schema.shape)) {
    const value = v1Single(params, name);
    if (value instanceof Response) return value;
    if (value === null) continue;
    given[name] = numberOf(field as ZodType) ? (/^\d{1,6}$/.test(value) ? Number(value) : NaN) : value;
  }
  const parsed = schema.safeParse(given);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  const parameter = String(issue.path[0]);
  const number = numberOf(schema.shape[parameter] as ZodType);
  if (!number) return v1Error(400, "INVALID_PARAMETER", `${parameter}: ${issueMessage(issue)}`, { parameter });
  const { minValue: min, maxValue: max } = number;
  return v1Error(400, "INVALID_PARAMETER", `Der Parameter ${parameter} muss eine ganze Zahl von ${min} bis ${max} sein.`, {
    parameter,
    min,
    max,
  });
}

/** The number schema inside an optional or defaulted one, or null. */
function numberOf(field: ZodType): ZodNumber | null {
  let inner = field;
  while (inner instanceof ZodOptional || inner instanceof ZodDefault) inner = inner.unwrap() as ZodType;
  return inner instanceof ZodNumber ? inner : null;
}

/**
 * Could this be a restaurant's slug at all? Letters, digits and hyphens, at
 * most 100 characters. Anything else (a NUL byte, a path, an over-long
 * string) is answered as "not found" without asking the database, which
 * refuses some of it with an error.
 */
export function isPlausibleSlug(value: string): boolean {
  return /^[A-Za-z0-9-]{1,100}$/.test(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Could this be an id at all? Anything else is "not found" without asking the database. */
export const isV1Id = (value: string) => UUID.test(value);

/**
 * The JSON body, checked. Without a body an empty object is checked, so an
 * endpoint whose fields are all optional can be called without one.
 */
export async function v1Body<S extends ZodType>(request: Request, schema: S): Promise<z.infer<S> | Response> {
  const text = await request.text();
  let body: unknown = {};
  if (text.trim() !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      return v1Error(400, "INVALID_JSON", "Der Inhalt der Anfrage ist kein gültiges JSON.");
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || hasNulByte(body) || hasIllFormedText(body)) {
    return v1Error(400, "INVALID_JSON", "Der Inhalt der Anfrage muss ein JSON-Objekt sein.");
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;

  // A rule about the body as a whole can have a code of its own.
  const [first] = parsed.error.issues;
  if (first.code === "custom" && typeof first.params?.code === "string") return v1Error(400, first.params.code, first.message);

  // One sentence per field, nested ones by their path ("guest.email").
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const base = issue.path.join(".");
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) errors[base ? `${base}.${key}` : key] ??= "Dieses Feld gibt es nicht.";
    } else {
      errors[base || "_"] ??= issueMessage(issue);
    }
  }
  const messages = Object.entries(errors);
  return v1Error(
    400,
    "VALIDATION_FAILED",
    messages.length === 1 && messages[0][0] !== "_" ? `${messages[0][0]}: ${messages[0][1]}` : "Bitte prüfen Sie die Angaben.",
    { errors },
  );
}

/** A query parameter that may be there once. */
export function v1Single(params: URLSearchParams, name: string): string | null | Response {
  const all = params.getAll(name);
  if (all.length <= 1) return all[0] ?? null;
  return v1Error(400, "INVALID_PARAMETER", `Der Parameter ${name} darf nur einmal vorkommen.`, { parameter: name });
}
