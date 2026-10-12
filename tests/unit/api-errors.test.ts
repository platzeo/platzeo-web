/**
 * Error answers of the admin API (R1-09, W-129): one helper, a stable `code`
 * next to a German `error`.
 *
 * The second half reads the route files: an error answer written by hand
 * without a code fails here, so a new route cannot quietly bring back bare
 * sentences.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  API_ERRORS,
  apiError,
  fieldErrors,
  isUniqueViolation,
  isUuid,
  readJson,
  validationError,
} from "@/lib/api-errors";
import { isPlatzeoHost } from "@/lib/platform/own-hosts";
import { WEB_DIR } from "../../scripts/test-env.mjs";

const body = async (res: Response) => (await res.json()) as Record<string, unknown>;

describe("apiError", () => {
  it("answers with the code, its status and its German sentence", async () => {
    const res = apiError("NO_CHANGES");
    expect(res.status).toBe(400);
    expect(await body(res)).toEqual({ error: "Es wurde nichts geändert.", code: "NO_CHANGES" });
  });

  it("takes a more exact sentence, another status and extra fields", async () => {
    const res = apiError("NOT_FOUND", { error: "Tag nicht gefunden", hint: 1 });
    expect(res.status).toBe(404);
    expect(await body(res)).toEqual({ error: "Tag nicht gefunden", code: "NOT_FOUND", hint: 1 });
    expect(apiError("DEVICE_LOCKED", { status: 409 }).status).toBe(409);
  });

  it("keeps the code when an extra tries to replace it", async () => {
    // `code` comes before the extras in the body, so this documents the order.
    const res = apiError("NOT_FOUND", { error: undefined });
    expect((await body(res)).error).toBe(API_ERRORS.NOT_FOUND.error);
  });
});

describe("the list of codes", () => {
  const entries = Object.entries(API_ERRORS);

  it("uses UPPER_SNAKE codes and error statuses", () => {
    for (const [code, def] of entries) {
      expect(code, code).toMatch(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/);
      expect(def.status, code).toBeGreaterThanOrEqual(400);
      expect(def.status, code).toBeLessThan(600);
    }
  });

  it("has a German sentence for every code", () => {
    const english = /\b(the|is|are|not|required|invalid|failed|found|must|already|cannot|missing|please|try|unknown)\b/i;
    for (const [code, def] of entries) {
      expect(def.error.length, code).toBeGreaterThan(5);
      expect(english.test(def.error), `${code}: ${def.error}`).toBe(false);
      // Staff are addressed formally.
      expect(/\b(du|dein|deine|dir|dich)\b/i.test(def.error), `${code}: ${def.error}`).toBe(false);
    }
  });

  // A code nothing sends any more is a dead promise in the list and in the
  // document generated from it (S3B2-02). Every code has to appear, quoted,
  // in the code that answers requests (app/, lib/, components/, proxy.ts).
  it("has no code that nothing sends", () => {
    const files: string[] = [join(WEB_DIR, "proxy.ts")];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name)) files.push(path);
      }
    };
    for (const dir of ["app", "lib", "components"]) walk(join(WEB_DIR, dir));
    const list = join(WEB_DIR, "lib", "api-errors.ts");
    const source = files
      .filter((f) => f !== list)
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const unused = entries
      .map(([code]) => code)
      .filter((code) => !["\"", "'", "`"].some((q) => source.includes(`${q}${code}${q}`)));
    expect(unused).toEqual([]);
  });
});

describe("validationError", () => {
  const schema = z.object({
    title: z.string().min(1, "Titel ist erforderlich").max(5),
    seats: z.number().int().min(1).max(10),
    status: z.enum(["a", "b"]),
    id: z.string().uuid(),
    when: z.string().datetime({ offset: true }),
    mail: z.string().email(),
  });

  it("keeps the schema's own messages and translates zod's", () => {
    const parsed = schema.safeParse({ title: "", seats: 0, status: "c", id: "x", when: "x", mail: "x" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(fieldErrors(parsed.error)).toEqual({
      title: "Titel ist erforderlich",
      seats: "Der Wert muss mindestens 1 sein.",
      status: "Bitte wählen Sie einen der möglichen Werte.",
      id: "Dieser Eintrag ist nicht bekannt.",
      when: "Bitte ein gültiges Datum mit Uhrzeit eingeben.",
      mail: "Bitte eine gültige E-Mail-Adresse eingeben.",
    });
  });

  it("says 'Bitte ausfüllen.' for a missing field and names the limits", () => {
    const parsed = schema.safeParse({ title: "zu lang!", seats: 11, status: "a" });
    if (parsed.success) throw new Error("expected a failure");
    const errors = fieldErrors(parsed.error);
    expect(errors.title).toBe("Bitte höchstens 5 Zeichen eingeben.");
    expect(errors.seats).toBe("Der Wert darf höchstens 10 sein.");
    expect(errors.id).toBe("Bitte ausfüllen.");
    for (const message of Object.values(errors)) {
      expect(message).not.toMatch(/Too |Invalid|expected|received/);
    }
  });

  it("answers 400 with the field messages, and with the message itself when one field is wrong", async () => {
    const one = validationError({ name: "Bitte geben Sie einen Namen ein." });
    expect(one.status).toBe(400);
    expect(await body(one)).toEqual({
      error: "Bitte geben Sie einen Namen ein.",
      code: "VALIDATION_FAILED",
      errors: { name: "Bitte geben Sie einen Namen ein." },
    });
    const two = await body(validationError({ a: "A fehlt.", b: "B fehlt." }));
    expect(two.error).toBe(API_ERRORS.VALIDATION_FAILED.error);
    expect(two.errors).toEqual({ a: "A fehlt.", b: "B fehlt." });
  });

  it("keys a refinement on the whole object as `_`", () => {
    const whole = z.object({ a: z.number() }).refine(() => false, { message: "Passt nicht zusammen." });
    const parsed = whole.safeParse({ a: 1 });
    if (parsed.success) throw new Error("expected a failure");
    expect(fieldErrors(parsed.error)).toEqual({ _: "Passt nicht zusammen." });
  });
});

describe("readJson", () => {
  const post = (payload: string) =>
    new Request("http://localhost/x", { method: "POST", body: payload, headers: { "Content-Type": "application/json" } });

  it("returns the object", async () => {
    expect(await readJson(post('{"a":1}'))).toEqual({ a: 1 });
  });

  it.each(["", "not json", "[1,2]", '"text"', "null", "5"])("answers 400 INVALID_JSON for %j", async (payload) => {
    const res = await readJson(post(payload));
    expect(res).toBeInstanceOf(Response);
    const response = res as Response;
    expect(response.status).toBe(400);
    expect((await body(response)).code).toBe("INVALID_JSON");
  });
});

describe("isUuid and isUniqueViolation", () => {
  it("accepts a uuid and nothing else", () => {
    expect(isUuid("c20b4719-70de-5668-9e08-9e65be45beea")).toBe(true);
    for (const value of ["abc", "", "c20b4719-70de-5668-9e08-9e65be45beea'", "c20b471970de56689e089e65be45beea", null, 5, undefined]) {
      expect(isUuid(value), String(value)).toBe(false);
    }
  });

  it("finds a duplicate key behind drizzle's wrapper", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation({ message: "Failed query", cause: { code: "23505" } })).toBe(true);
    expect(isUniqueViolation({ code: "23503" })).toBe(false);
    expect(isUniqueViolation(new Error("other"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});

describe("isPlatzeoHost (a custom domain cannot be one of Platzeo's own names)", () => {
  it.each(["platzeo.de", "www.platzeo.de", "x.platzeo.de", "PLATZEO.DE", "a.b.platzeo.de", "platzeo.rbm.systems", "x.platzeo.rbm.systems", "localhost", "x.localhost", "platzeo.de."])(
    "refuses %s",
    (host) => expect(isPlatzeoHost(host)).toBe(true),
  );
  it.each(["reservierung.beispiel.de", "notplatzeo.de", "platzeo.de.example.com", "meinplatzeo.de", ""])(
    "allows %j",
    (host) => expect(isPlatzeoHost(host)).toBe(false),
  );
});

// ── The route files ────────────────────────────────────────────────

/**
 * Files whose error answers are written by an agent who is still at work in
 * them; each line names the reason. Empty when the pass is finished.
 */
const NOT_YET: Record<string, string> = {};

/** The options object a call ends with as its second argument: `…, { status: 400 })`. */
const OPTIONS = /,\s*\{([^{}]*)\}\s*,?\s*\)$/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, out);
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** Every `Response.json(…)` call of a source text, as one line each. */
function jsonCalls(source: string): { line: number; call: string }[] {
  const out: { line: number; call: string }[] = [];
  for (const match of source.matchAll(/(?:Next)?Response\.json\(/g)) {
    let i = match.index + match[0].length;
    let depth = 1;
    while (depth > 0 && i < source.length) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    out.push({
      line: source.slice(0, match.index).split("\n").length,
      call: source.slice(match.index, i).replace(/\s+/g, " "),
    });
  }
  return out;
}

// The admin API and, since AR-03, the platform API.
describe.each([
  ["admin", 50],
  ["platform", 20],
] as const)("every error answer of the %s API carries a code", (area, atLeast) => {
  const root = join(WEB_DIR, "app", "api", area);
  const files = sourceFiles(root).map((file) => ({
    file,
    name: relative(join(WEB_DIR, "app"), file).split(sep).join("/"),
  }));

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(atLeast);
  });

  it("has no hand-written error answer without `code`", () => {
    const bare: string[] = [];
    for (const { file, name } of files) {
      if (NOT_YET[name]) continue;
      for (const { line, call } of jsonCalls(readFileSync(file, "utf8"))) {
        // The status is read from the options, not from the data sent.
        const options = OPTIONS.exec(call)?.[1] ?? "";
        const status = /\bstatus\b(?::\s*([^,}]+))?/.exec(options);
        if (!status) continue;
        const value = (status[1] ?? "status").trim();
        if (/^\d+$/.test(value) && Number(value) < 400) continue;
        // A status taken from a variable is an error answer unless the
        // expression can also be a success status.
        if (!/^\d+$/.test(value) && /\b20\d\b/.test(value)) continue;
        if (/\bcode\b\s*[:,}]/.test(call)) continue;
        // An answer another module built is handed on with its own code and
        // status (the replay of a Stripe event).
        if (/Response\.json\(\s*result\.body\s*,/.test(call)) continue;
        bare.push(`${name}:${line}  ${call.slice(0, 140)}`);
      }
    }
    expect(bare, `error answers without a code:\n${bare.join("\n")}`).toEqual([]);
  });

  it("has no English sentence left in a notFound() answer", () => {
    const english: string[] = [];
    for (const { file, name } of files) {
      if (NOT_YET[name]) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/notFound\("([^"]*)"\)/g)) {
        if (/\bnot found\b/i.test(match[1])) english.push(`${name}: ${match[0]}`);
      }
    }
    expect(english).toEqual([]);
  });

  it("uses only codes of the list in apiError()", () => {
    const unknown: string[] = [];
    for (const { file, name } of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/apiError\(\s*"([A-Z0-9_]+)"/g)) {
        if (!(match[1] in API_ERRORS)) unknown.push(`${name}: ${match[1]}`);
      }
    }
    expect(unknown).toEqual([]);
  });
});
