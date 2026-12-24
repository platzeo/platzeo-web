/**
 * What an error report may say. `buildReport` makes the whole report from
 * parts it knows, so nothing gets in by accident: no names, addresses, phone
 * numbers, tokens, cookies, request bodies or query strings.
 *
 *  - Free text (the message of an error, a line of the log) keeps the words
 *    of words.ts, error codes and small numbers. All else becomes "…".
 *  - A failed query keeps its statement, whose values are `$1`, `$2`, and of
 *    the database's answer the code, table, column and constraint.
 *  - The stack keeps function names and files of the build.
 *  - The route is the pattern of a route that exists, `/[slug]/manage`,
 *    never the address that was asked for.
 *  - Every tag has one form it is accepted in.
 *
 * Pure: no database, no network.
 */
import { BUILT_IN_ROLES } from "@/lib/permissions/roles";
import { ROUTE_METHODS } from "@/lib/route-methods";
import { PAGE_ROUTES } from "./page-routes";
import { CAPITALISED, CODES, WORDS } from "./words";

/** Where an error came from. */
export const SOURCES = [
  "request",
  "browser",
  "cron",
  "mail",
  "push",
  "webhooks",
  "billing",
  "login",
  "process",
  "log",
] as const;
export type ReportSource = (typeof SOURCES)[number];

export type ReportContext = {
  source: ReportSource;
  /** Pattern of the route, as Next names it. */
  route?: string | null;
  method?: string | null;
  /** Which cron job. */
  job?: string | null;
  restaurantId?: string | null;
  /** A built-in role, or "custom". */
  role?: string | null;
  /** The id the error page shows: Next's digest, or the browser's own (client.ts). */
  reference?: string | null;
  /** What the log line said before the error. */
  note?: string | null;
  stripeEvent?: { id: string; type: string } | null;
  /** Kind of a mail, as in lib/events/mail/guest-kinds.ts. */
  mailKind?: string | null;
};

export type ReportMeta = { id: string; now: Date; release: string | null; environment: string | null; repeated: number };

type Frame = { function?: string; filename: string; lineno: number; colno: number; in_app: boolean };
type Exception = { type: string; value: string; stacktrace?: { frames: Frame[] } };

export type Report = {
  event_id: string;
  timestamp: string;
  platform: "node" | "javascript";
  level: "error";
  logger: ReportSource;
  release?: string;
  environment?: string;
  transaction?: string;
  tags: Record<string, string>;
  extra?: Record<string, string | number>;
  exception: { values: Exception[] };
  fingerprint: string[];
};

const HIDDEN = "…";
const MAX_TEXT = 400;
const MAX_STATEMENT = 800;
const MAX_FRAMES = 30;

// ── Text ──────────────────────────────────────────────────────────

/** What V8 writes about the code itself: a property or a variable of ours, never a value. */
const ABOUT_CODE = [
  /^Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '[a-z_$][\w$]*'\)$/,
  /^(?:\(intermediate value\)|[a-z_$][\w$]*)(?:\.[\w$]+|\(\.\.\.\)|\[\.\.\.\])* is not (?:a function|defined|iterable|a constructor)$/,
];

const isCode = (word: string) => CODES.has(word) || /^(?:ERR|UND_ERR)(?:_[A-Z0-9]+)+$/.test(word);

function keptWord(word: string): boolean {
  if (WORDS.has(word) || CAPITALISED.has(word) || isCode(word)) return true;
  // could-not, read/write, doesn't
  const parts = word.split(/[-/_]|(?<=n)'(?=t$)/);
  return parts.length > 1 && parts.every((part) => part === "t" || WORDS.has(part));
}

export function scrubText(input: unknown): string {
  const text = String(input ?? "").trim();
  if (ABOUT_CODE.some((form) => form.test(text)) && text.length <= 200) return text;
  const plain = text
    .slice(0, 2000)
    // Whatever is quoted is a value.
    .replace(/"[^"]*"|„[^“”"]*[“”"]|“[^”]*”|`[^`]*`|(?<![\p{L}\p{N}])'[^']*'/gu, ` ${HIDDEN} `)
    .replace(/[{<][^{}<>]*[}>]/g, ` ${HIDDEN} `)
    // Digits in groups: a phone number, a card, a date.
    .replace(/\+?\d[\d\s().:/-]{3,}\d/g, ` ${HIDDEN} `);
  const words = plain.split(/\s+/).map((token) => {
    const [, before, word, after] = /^([("'[]*)(.*?)([)\]"',.:;!?]*)$/u.exec(token)!;
    if (!word) return before + after;
    const kept = keptWord(word) || /^\d{1,3}$/.test(word) || /^[=+&|–-]+$/.test(word);
    return `${before}${kept ? word : HIDDEN}${after}`;
  });
  return words
    .join(" ")
    .replace(/…(?:[\s,.:;]*…)+/g, HIDDEN)
    .trim()
    .slice(0, MAX_TEXT);
}

// ── Errors ────────────────────────────────────────────────────────

type Anyone = Record<string, unknown>;
const IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const matching = (value: unknown, form: RegExp): string | undefined =>
  typeof value === "string" && form.test(value) ? value : undefined;

/** The name of an error class, else "Error". */
function typeOf(error: unknown): string {
  const name = text((error as Anyone | null)?.name);
  return /^[A-Z]?[A-Za-z0-9]{0,50}(?:Error|Exception)$/.test(name) ? name : "Error";
}

function codeOf(error: Anyone): string | undefined {
  const code = text(error.code);
  // SQLSTATE is five characters with a digit in it, Stripe's look like resource_missing.
  return isCode(code) || /^(?=.*\d)[0-9A-Z]{5}$/.test(code) || (code.includes("_") && keptWord(code)) ? code : undefined;
}

function valueOf(error: unknown): string {
  if (!error || typeof error !== "object") return scrubText(error);
  const e = error as Anyone;
  // Drizzle's error of a failed query (lib/db/quiet-errors.ts).
  if (typeof e.query === "string" && Array.isArray(e.params)) {
    return `Failed query: ${e.query.replace(/'(?:[^']|'')*'/g, "'…'").replace(/\s+/g, " ").slice(0, MAX_STATEMENT)}`;
  }
  const code = codeOf(e);
  const database = code !== undefined && /^[0-9A-Z]{5}$/.test(code);
  const facts = [
    code && `code ${code}`,
    ...(database
      ? (
          [
            ["table", e.table_name ?? e.table],
            ["column", e.column_name ?? e.column],
            ["constraint", e.constraint_name ?? e.constraint],
          ] as const
        ).map(([label, value]) => matching(value, IDENTIFIER) && `${label} ${value}`)
      : []),
    typeof e.responseCode === "number" && `answer ${e.responseCode}`,
  ].filter(Boolean);
  const message = scrubText(e.message);
  return facts.length > 0 ? `${message} (${facts.join(", ")})` : message;
}

/** Only files of the build, relative to its folder. */
function fileOf(raw: string): { filename: string; ours: boolean } | null {
  const path = raw.replace(/\\/g, "/").replace(/[?#].*$/, "");
  if (/^node:[a-z/_]+$/.test(path)) return { filename: path, ours: false };
  const inside = /(?:^|\/)((?:\.next|_next|node_modules)\/[\w@.[\]()/-]+)$/.exec(path)?.[1];
  if (inside) return { filename: inside, ours: !inside.startsWith("node_modules/") };
  const source = /(?:^|\/)((?:app|components|lib)\/[\w@.[\]()/-]+\.(?:ts|tsx|js|mjs))$/.exec(path)?.[1];
  return source ? { filename: source, ours: true } : null;
}

function framesOf(error: unknown): Frame[] {
  const e = error as Anyone | null;
  let stack = text(e?.stack);
  // The stack begins with the message, which can have any lines in it.
  const message = text(e?.message);
  const at = message ? stack.indexOf(message) : -1;
  if (at >= 0) stack = stack.slice(at + message.length);
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(0, 100)) {
    // "at name (file:1:2)" and "at file:1:2" of V8, "name@file:1:2" of Firefox and Safari.
    const v8 = /^\s*at (?:(.+?) \()?(.+?):(\d{1,8}):(\d{1,8})\)?$/.exec(line);
    const other = v8 ? null : /^(?:([^@]*)@)?(.+?):(\d{1,8}):(\d{1,8})$/.exec(line.trim());
    const found = v8 ?? other;
    if (!found) continue;
    const file = fileOf(found[2]);
    if (!file) continue;
    const name = found[1]?.replace(/^(?:async|new) /, "").replace(/ \[as [\w$.]+\]$/, "");
    frames.push({
      ...(name && /^[\w$.<>]{1,80}$/.test(name) ? { function: name } : {}),
      filename: file.filename,
      lineno: Number(found[3]),
      colno: Number(found[4]),
      in_app: file.ours,
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  // The protocol wants the newest call last.
  return frames.reverse();
}

function exceptionsOf(error: unknown): Exception[] {
  const values: Exception[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth++) {
    const frames = framesOf(current);
    values.push({ type: typeOf(current), value: valueOf(current), ...(frames.length ? { stacktrace: { frames } } : {}) });
    current = typeof current === "object" ? (current as Anyone).cause : undefined;
  }
  if (values.length === 0) values.push({ type: "Error", value: "" });
  // The cause comes before what it caused.
  return values.reverse();
}

// ── Tags ──────────────────────────────────────────────────────────

const ROUTES = new Set([...Object.keys(ROUTE_METHODS), ...PAGE_ROUTES]);

/** The pattern of a route of this app, or null. Takes Next's names for it ("/app/x/page"). */
export function knownRoute(route: unknown): string | null {
  if (!route) return null;
  const name = text(route)
    .replace(/^\/app(?=\/)/, "")
    .replace(/\/(?:page|route)$/, "")
    .replace(/\/\([^/]+\)/g, "");
  return ROUTES.has(name || "/") ? name || "/" : null;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Next's digest, with its own error code behind it, or the browser's id. */
const REFERENCE = /^(?:\d{1,10}(?:@E\d{1,5})?|B[0-9A-F]{8})$/;
const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];

function tagsOf(context: ReportContext, route: string | null): Record<string, string> {
  const role = text(context.role);
  const tags: Record<string, string | undefined | false> = {
    source: SOURCES.includes(context.source) ? context.source : "log",
    route: route ?? undefined,
    method: METHODS.includes(text(context.method)) && text(context.method),
    job: matching(context.job, /^(?:push|reminders|prune|billing-hourly|billing-nightly)$/),
    restaurant_id: matching(context.restaurantId, UUID),
    role: (role === "custom" || Object.hasOwn(BUILT_IN_ROLES, role)) && role,
    reference: matching(context.reference, REFERENCE),
    stripe_event: matching(context.stripeEvent?.id, /^evt_[A-Za-z0-9_]{1,80}$/),
    stripe_event_type: matching(context.stripeEvent?.type, /^[a-z_]+(?:\.[a-z_]+){1,4}$/),
    mail: matching(context.mailKind, /^[a-z_]+(?:\.[a-z_]+){1,3}$/),
  };
  return Object.fromEntries(Object.entries(tags).filter((tag): tag is [string, string] => !!tag[1]));
}

// ── The report ────────────────────────────────────────────────────

export function buildReport(error: unknown, context: ReportContext, meta: ReportMeta): Report {
  const route = knownRoute(context.route);
  const tags = tagsOf(context, route);
  const values = exceptionsOf(error);
  const note = context.note ? scrubText(context.note) : "";
  const top = values[values.length - 1];
  const extra = {
    ...(note ? { note } : {}),
    ...(meta.repeated > 0 ? { repeated: meta.repeated } : {}),
  };
  return {
    event_id: meta.id,
    timestamp: meta.now.toISOString(),
    platform: context.source === "browser" ? "javascript" : "node",
    level: "error",
    logger: tags.source as ReportSource,
    ...(meta.release && /^[0-9a-f]{7,40}$/.test(meta.release) ? { release: meta.release } : {}),
    ...(meta.environment && /^[a-z0-9.-]{1,64}$/.test(meta.environment) ? { environment: meta.environment } : {}),
    ...(route || tags.job ? { transaction: route ?? tags.job } : {}),
    tags,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
    exception: { values },
    fingerprint: [
      tags.source,
      route ?? tags.job ?? tags.mail ?? "",
      ...values.map((v) => `${v.type}: ${v.value}`),
      note,
      // The same words from another place in the code are another error.
      top.stacktrace?.frames.findLast((f) => f.in_app)?.function ?? "",
    ],
  };
}
