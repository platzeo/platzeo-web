/**
 * The structured diff stored with an audit entry: which fields changed, with
 * the value before and after. Pure; unit tested.
 *
 * Rules:
 *  - Secrets never get in. A field whose name looks like a credential is
 *    recorded as changed, without either value.
 *  - Values are kept short. Long texts are cut, large structures are
 *    recorded as changed without their content.
 */

export type Change = { field: string; from: unknown; to: unknown };

/** Shown instead of a value that must not be stored. */
export const REDACTED = "•••";
/** Shown instead of a structure that is too large to be worth storing. */
export const CHANGED_MARK = "(geändert)";

const SECRET_FIELD = /(secret|token|password|passwd|hash|apikey|api_key|credential|authorization|private)/i;
const SECRET_EXACT = new Set(["key", "headers", "accessToken", "refreshToken"]);

const MAX_TEXT = 160;
const MAX_JSON = 240;

export function isSecretField(field: string): boolean {
  return SECRET_EXACT.has(field) || SECRET_FIELD.test(field);
}

function normalise(value: unknown): unknown {
  if (value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString();
  // Times come as "19:00" from forms and "19:00:00" from the database.
  if (typeof value === "string" && /^\d{2}:\d{2}:\d{2}$/.test(value)) return value.slice(0, 5);
  return value;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a === "object" || typeof b === "object") {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  // Numeric columns come back as strings ("12.50" against 12.5).
  if (
    (typeof a === "number" || typeof b === "number") &&
    String(a).trim() !== "" &&
    String(b).trim() !== "" &&
    Number(a) === Number(b)
  ) {
    return true;
  }
  return false;
}

/** A value as it is stored in the diff: short, never a secret. */
export function storable(field: string, value: unknown): unknown {
  const v = normalise(value);
  if (v === null) return null;
  if (isSecretField(field)) return REDACTED;
  if (typeof v === "string") return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v;
  if (typeof v === "number" || typeof v === "boolean") return v;
  const json = JSON.stringify(v);
  if (json.length <= MAX_JSON) return v;
  if (Array.isArray(v)) return `${v.length} Einträge`;
  return CHANGED_MARK;
}

/**
 * The fields of `fields` whose value differs between `before` and `after`.
 * With `fields` left out, every key of `after` is compared: use that for a
 * partial update, where `after` only holds what the request set.
 */
export function diff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  fields?: readonly string[],
): Change[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = fields ?? Object.keys(a);
  const out: Change[] = [];
  for (const field of keys) {
    if (field === "updatedAt" || field === "createdAt") continue;
    if (!(field in a) && fields === undefined) continue;
    const from = normalise(b[field]);
    const to = normalise(a[field]);
    if (same(from, to)) continue;
    out.push({ field, from: storable(field, from), to: storable(field, to) });
  }
  return out;
}

/** The given fields of a new row, as a diff from nothing. Empty values are left out. */
export function initial(row: Record<string, unknown> | null | undefined, fields: readonly string[]): Change[] {
  return diff({}, row ?? {}, fields);
}

/** One hand-made change. */
export function change(field: string, from: unknown, to: unknown): Change[] {
  const f = normalise(from);
  const t = normalise(to);
  if (same(f, t)) return [];
  return [{ field, from: storable(field, f), to: storable(field, t) }];
}

/**
 * The fields that differ, without their values: for contact data, free text
 * and anything else where "it changed" is all the log should keep.
 */
export function touched(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  fields?: readonly string[],
): Change[] {
  return diff(before, after, fields).map((c) => ({ field: c.field, from: null, to: CHANGED_MARK }));
}

/** Guest name as audit entries and notifications show it: "A. Müller". */
export function shortGuestName(
  guest: { firstName?: string | null; lastName?: string | null } | null | undefined,
): string {
  const first = (guest?.firstName ?? "").trim();
  const last = (guest?.lastName ?? "").trim();
  if (!first && !last) return "Gast";
  if (!last) return first;
  if (!first) return last;
  return `${first.charAt(0).toUpperCase()}. ${last}`;
}

/** "12.10." from "2026-10-12". */
export function shortDate(date: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  return m ? `${m[3]}.${m[2]}.` : "";
}

/** "19:00" from "19:00:00". */
export function shortTime(time: string | null | undefined): string {
  return (time ?? "").slice(0, 5);
}
