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
 *   METHOD_NOT_ALLOWED   405  with an `Allow` header (answered in proxy.ts)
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
 * Could this be a restaurant's slug at all? Letters, digits and hyphens, at
 * most 100 characters. Anything else (a NUL byte, a path, an over-long
 * string) is answered as "not found" without asking the database, which
 * refuses some of it with an error.
 */
export function isPlausibleSlug(value: string): boolean {
  return /^[A-Za-z0-9-]{1,100}$/.test(value);
}
