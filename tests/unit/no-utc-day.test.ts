/**
 * Guard against the "wrong day around midnight" bug coming back.
 *
 * `someDate.toISOString().split("T")[0]` and `.toISOString().slice(0, 10)`
 * give the UTC calendar day. Restaurants are in Europe/Berlin, where the day
 * starts one or two hours earlier: between 00:00 and 02:00 Berlin time the
 * UTC day is still yesterday. Code that means "today", or the day of any
 * instant, as the restaurant sees it has to use `todayStr()` or
 * `dateStrInTz(instant)` from `lib/dates.ts`.
 *
 * This test reads every source file under app/, lib/ and components/ and
 * fails on each occurrence of the pattern that is not listed in ALLOWED
 * below. An entry names the file, the expression the pattern is applied to
 * and the reason why the UTC day is right there. Do not add an entry to get
 * the test green: use the helpers unless the UTC day is really what is meant.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const SCANNED = ["app", "lib", "components"];

type Allowed = {
  file: string;
  /** The expression in front of `.toISOString()`, as written in the file. */
  on: string;
  reason: string;
  /**
   * The occurrence is wrong and known; the file is about to be rewritten.
   * Such an entry may disappear without this test complaining.
   */
  leaving?: boolean;
};

const MAIL_KEY =
  "idempotency key of a billing mail, derived from a stored instant; it is compared with keys already written, never shown, and must not change";

const ALLOWED: Allowed[] = [
  {
    file: "lib/dates.ts",
    on: "t",
    reason: "addDaysStr: calendar arithmetic on a date built with Date.UTC from a YYYY-MM-DD string; no clock and no zone involved",
  },
  {
    file: "lib/billing/time.ts",
    on: "next",
    reason: "nextBillingPeriod: the first of the next month, built with Date.UTC from a period string; no clock and no zone involved",
  },
  { file: "lib/billing/cron.ts", on: "result.since", reason: MAIL_KEY },
  { file: "lib/billing/webhook.ts", on: "since", reason: MAIL_KEY },
  { file: "lib/billing/webhook.ts", on: "(org.pastDueSince ?? at)", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "at", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "from", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "(org.pastDueSince ?? at)", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "snap.periodEnd", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "end", reason: MAIL_KEY },
  { file: "lib/billing/subscription.ts", on: "effectiveFrom", reason: MAIL_KEY },
  {
    file: "lib/db/seed/billing.ts",
    on: 'daysAgo(5, "06:00")',
    reason: "seed: writes the same mail key the billing cron would have written (see lib/billing/cron.ts)",
  },
  {
    file: "lib/db/seed/billing.ts",
    on: 'inDays(9, "10:00")',
    reason: "seed: writes the same mail key the subscription sync would have written (see lib/billing/subscription.ts)",
  },
  {
    file: "app/api/v1/restaurant/[slug]/availability/route.ts",
    on: "checkDate",
    reason: "WRONG, known: the v1 availability route builds its days from the server's clock and zone. The route is being rewritten on top of lib/availability.ts; remove this entry with it",
    leaving: true,
  },
  {
    file: "app/api/v1/restaurant/[slug]/availability/route.ts",
    on: "now",
    reason: "WRONG, known: same route, compares a day with the UTC day of now. Remove this entry with the rewrite",
    leaving: true,
  },
];

// `.toISOString()` followed by `.split("T")`, `.slice(0, 10)`, `.substring(0, 10)` or `.substr(0, 10)`.
const UTC_DAY =
  /\.toISOString\(\)\s*\.\s*(?:split\(\s*["'`]T["'`]\s*\)|(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\))/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

/** Blank out comments, keeping every character position and line break. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/[^\n]*/g, (match, lead: string | undefined) =>
    (lead ?? "") + match.slice((lead ?? "").length).replace(/[^\n]/g, " "),
  );
}

/** The expression that ends right before `index`: `now`, `snap.periodEnd`, `new Date()`, `(a ?? b)`, `f(x)`. */
function expressionBefore(source: string, index: number): string {
  let i = index;
  for (;;) {
    while (i > 0 && /\s/.test(source[i - 1])) i--;
    if (source[i - 1] === ")" || source[i - 1] === "]") {
      const close = source[i - 1];
      const open = close === ")" ? "(" : "[";
      let depth = 0;
      while (i > 0) {
        i--;
        if (source[i] === close) depth++;
        else if (source[i] === open && --depth === 0) break;
      }
    }
    const before = i;
    while (i > 0 && /[\w$]/.test(source[i - 1])) i--;
    if (source.slice(Math.max(0, i - 4), i) === "new ") i -= 4;
    const chained = source[i - 1] === "." || (source[i - 1] === "?" && source[i - 2] !== "?");
    if (i > 0 && source[i - 1] === "." && source[i - 2] === "?") i -= 2;
    else if (i > 0 && source[i - 1] === ".") i -= 1;
    else if (i === before || !chained) break;
  }
  return source.slice(i, index).replace(/\s+/g, " ").trim();
}

type Occurrence = { file: string; line: number; on: string; text: string };

function scan(): Occurrence[] {
  const found: Occurrence[] = [];
  for (const dir of SCANNED) {
    for (const path of sourceFiles(join(ROOT, dir))) {
      const raw = readFileSync(path, "utf8");
      if (!raw.includes("toISOString")) continue;
      const source = withoutComments(raw);
      for (const match of source.matchAll(UTC_DAY)) {
        const line = source.slice(0, match.index).split("\n").length;
        found.push({
          file: relative(ROOT, path).replace(/\\/g, "/"),
          line,
          on: expressionBefore(source, match.index),
          text: raw.split("\n")[line - 1].trim(),
        });
      }
    }
  }
  return found;
}

const isAllowed = (o: Occurrence) => ALLOWED.some((a) => a.file === o.file && a.on === o.on);

describe("the UTC day is not used where the restaurant's day is meant", () => {
  const occurrences = scan();

  it("finds the pattern at all (the scan itself works)", () => {
    // lib/dates.ts uses it legitimately; if this is empty the scan is broken.
    expect(occurrences.some((o) => o.file === "lib/dates.ts" && o.on === "t")).toBe(true);
    expect(occurrences.length).toBeGreaterThanOrEqual(10);
  });

  it("has no occurrence outside the allowlist", () => {
    const offending = occurrences
      .filter((o) => !isAllowed(o))
      .map((o) => `${o.file}:${o.line}  ${o.on}.toISOString()…  in:  ${o.text}`);
    expect(
      offending,
      "This takes the UTC calendar day. For the restaurant's day use todayStr() or dateStrInTz(instant) " +
        "from lib/dates.ts; see the comment at the top of tests/unit/no-utc-day.test.ts.",
    ).toEqual([]);
  });

  it("has no allowlist entry that matches nothing any more", () => {
    const stale = ALLOWED.filter((a) => !a.leaving && !occurrences.some((o) => o.file === a.file && o.on === a.on)).map(
      (a) => `${a.file}: ${a.on}`,
    );
    expect(stale, "Remove these entries from ALLOWED in tests/unit/no-utc-day.test.ts.").toEqual([]);
  });

  it("gives a reason for every entry", () => {
    for (const a of ALLOWED) expect(a.reason.length, `${a.file}: ${a.on}`).toBeGreaterThan(20);
  });
});

describe("the day of the browser or the server is not used as today", () => {
  it("has no localDateStr() without a date", () => {
    // Without an argument `localDateStr` formats `new Date()` in the zone of
    // whatever runs the code: UTC on the server, anything in a browser.
    const offending: string[] = [];
    for (const dir of SCANNED) {
      for (const path of sourceFiles(join(ROOT, dir))) {
        const raw = readFileSync(path, "utf8");
        if (!raw.includes("localDateStr")) continue;
        const source = withoutComments(raw);
        for (const match of source.matchAll(/\blocalDateStr\(\s*\)/g)) {
          const line = source.slice(0, match.index).split("\n").length;
          offending.push(`${relative(ROOT, path).replace(/\\/g, "/")}:${line}  ${raw.split("\n")[line - 1].trim()}`);
        }
      }
    }
    expect(offending, "Use todayStr() from lib/dates.ts for the restaurant's today.").toEqual([]);
  });
});

describe("the scan recognises the pattern", () => {
  const hits = (code: string) =>
    [...withoutComments(code).matchAll(UTC_DAY)].map((m) => expressionBefore(withoutComments(code), m.index));

  it("in its usual spellings", () => {
    expect(hits(`const today = new Date().toISOString().split("T")[0];`)).toEqual(["new Date()"]);
    expect(hits(`const day = now.toISOString().slice(0, 10);`)).toEqual(["now"]);
    expect(hits(`x = d.toISOString().substring(0, 10)`)).toEqual(["d"]);
    expect(hits(`x = d.toISOString().substr(0,10)`)).toEqual(["d"]);
    expect(hits(`const [day] = new Date(Date.now()).toISOString().split('T');`)).toEqual(["new Date(Date.now())"]);
    expect(hits("return (a ?? b)\n  .toISOString()\n  .slice(0, 10);")).toEqual(["(a ?? b)"]);
    expect(hits(`key: \`\${snap.id}:\${snap.periodEnd.toISOString().slice(0, 10)}\``)).toEqual(["snap.periodEnd"]);
    expect(hits(`f(row?.createdAt.toISOString().slice(0, 10))`)).toEqual(["row?.createdAt"]);
  });

  it("but not full timestamps, months, or comments", () => {
    expect(hits(`const at = new Date().toISOString();`)).toEqual([]);
    expect(hits(`const month = d.toISOString().slice(0, 7);`)).toEqual([]);
    expect(hits(`// never: new Date().toISOString().split("T")[0]`)).toEqual([]);
    expect(hits(`/**\n * \`new Date().toISOString().slice(0, 10)\` is UTC\n */`)).toEqual([]);
    expect(hits(`const url = "https://example.com"; const d = todayStr();`)).toEqual([]);
  });
});
