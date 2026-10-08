/**
 * Keeps the values of a failed query out of the server log (finding MA-23).
 *
 * Drizzle reports a failed query with an error whose message ends in
 * `params: <every value>` and which carries the same values again as
 * `params`. Routes log what they catch, so a guest's name, address or phone
 * number stood in the log twice whenever an insert failed. In a production
 * build the error keeps the statement and the database's own answer (code,
 * table, constraint; not its sentence that quotes the row) and says only how
 * many values there were.
 *
 * This file must not import the database: tests load it on its own.
 */

type QueryError = Error & { query?: unknown; params?: unknown };

const MESSAGE_START = "Failed query: ";

function isQueryError(error: unknown): error is QueryError & { query: string; params: unknown[] } {
  return (
    error instanceof Error &&
    typeof (error as QueryError).query === "string" &&
    Array.isArray((error as QueryError).params) &&
    error.message.startsWith(MESSAGE_START)
  );
}

/** The same error without the values. Anything else comes back untouched. */
export function withoutValues<T>(error: T): T {
  if (!isQueryError(error)) return error;
  const before = error.message;
  const count = error.params.length;
  const after = `${MESSAGE_START}${error.query}\nparams: ${count === 1 ? "1 value" : `${count} values`}, not logged`;
  error.message = after;
  error.params = [];
  // The stack starts with the message as it was when the error was made.
  if (typeof error.stack === "string" && error.stack.includes(before)) {
    error.stack = error.stack.replace(before, after);
  }
  // The database's own answer quotes values as well: "Failing row contains
  // (…)" for a check or not-null violation, "Key (email)=(…) already exists"
  // for a unique one. Code, table and constraint say which rule it was.
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object" && typeof (cause as { detail?: unknown }).detail === "string") {
    (cause as { detail: string }).detail = "not logged";
  }
  return error;
}

type Prepared = { queryWithCache?: (...args: unknown[]) => Promise<unknown> };
type PreparingDb = {
  session?: { prepareQuery?: (query: { sql: string; params: unknown[] }, ...rest: unknown[]) => unknown };
};

const PATCHED = Symbol.for("platzeo.db.quietQueryErrors");

/**
 * Makes every query of `db` throw its errors through `withoutValues`.
 * Drizzle builds the error in one method all prepared queries share; that
 * method is wrapped, found through a query of this very client so that it is
 * the class in use and not a second copy of the library. Returns false when
 * the method is not where it is expected (a Drizzle update): queries then
 * behave as before.
 */
export function quietQueryErrors(db: unknown): boolean {
  let prepared: unknown;
  try {
    prepared = (db as PreparingDb).session?.prepareQuery?.({ sql: "select 1", params: [] }, undefined, undefined, false);
  } catch {
    return false;
  }
  let proto: (Prepared & Record<symbol, unknown>) | null = prepared ? Object.getPrototypeOf(prepared) : null;
  while (proto && !Object.prototype.hasOwnProperty.call(proto, "queryWithCache")) {
    proto = Object.getPrototypeOf(proto);
  }
  const original = proto?.queryWithCache;
  if (!proto || typeof original !== "function") return false;
  if (proto[PATCHED]) return true;
  proto.queryWithCache = async function quietQueryWithCache(this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (error) {
      throw withoutValues(error);
    }
  };
  proto[PATCHED] = true;
  return true;
}
