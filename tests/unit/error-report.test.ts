/**
 * Reports about errors (lib/error-report): nothing personal gets out, the
 * same error goes out once a minute, expected answers do not go out, and a
 * receiver that is away disturbs nobody.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReport, type ReportContext } from "@/lib/error-report/scrub";
import { reportError, reportTarget, watchProcess } from "@/lib/error-report";
import { startFakeGlitchtip, type FakeGlitchtip } from "../helpers/fake-glitchtip";

const META = { id: "0".repeat(32), now: new Date(), release: "a".repeat(40), environment: "www.platzeo.de", repeated: 0 };
const REQUEST: ReportContext = { source: "request" };

/** Whatever belongs to a person or opens a door. */
const PERSONAL = [
  "Erika",
  "erika",
  "Muster",
  "muster",
  "Größe",
  "example.org",
  "0151",
  "2345678",
  "Lindenweg",
  "31134",
  "tok_9f8e7d6c5b4a",
  "9f8e7d6c",
  "Nussallergie",
  "?",
];
const SENTENCE =
  'Erika Muster erika muster Größe <erika.muster@example.org> +49 (0151) 234-5678 0151 2345678 Lindenweg 7 31134 {"notes":"Nussallergie"} token=tok_9f8e7d6c5b4a https://x.platzeo.de/manage?token=9f8e7d6c';

const leaks = (report: unknown) => PERSONAL.filter((value) => JSON.stringify(report).includes(value));

describe("the filter", () => {
  it("lets nothing personal through, whatever field it is in", () => {
    const cause = Object.assign(new Error(SENTENCE), {
      name: SENTENCE,
      code: SENTENCE,
      detail: SENTENCE,
      table_name: SENTENCE,
      column_name: SENTENCE,
      constraint_name: SENTENCE,
      responseCode: SENTENCE,
      stack: `Error: ${SENTENCE}\n    at ${SENTENCE} (https://x.platzeo.de/manage/erika?token=9f8e7d6c:1:2)\n    at erika (/srv/erika.muster/lib/x.ts:1:2)`,
    });
    const error = Object.assign(new Error(SENTENCE, { cause }), { digest: SENTENCE, headers: { cookie: SENTENCE }, body: SENTENCE });
    const context = Object.fromEntries(
      ["source", "route", "method", "job", "restaurantId", "role", "reference", "note", "mailKind"].map((key) => [key, SENTENCE]),
    );
    const report = buildReport(
      error,
      { ...context, stripeEvent: { id: SENTENCE, type: SENTENCE } } as unknown as ReportContext,
      { ...META, release: SENTENCE, environment: SENTENCE },
    );
    // The function called "erika" stands for a name in the code, not in the data.
    expect(leaks({ ...report, exception: report.exception.values.map(({ type, value }) => ({ type, value })) })).toEqual([]);
    expect(report.tags).toEqual({ source: "log" });
    expect(report.exception.values[0].stacktrace?.frames).toEqual([
      { function: "erika", filename: "lib/x.ts", lineno: 1, colno: 2, in_app: true },
    ]);
  });

  it("does not take a line of the message for a line of the stack", () => {
    const error = new Error("failed\n    at ErikaMuster (lib/x.ts:1:2)");
    expect(leaks(buildReport(error, REQUEST, META))).toEqual([]);
  });

  it("drops what a library quotes from the data", () => {
    let error: unknown;
    try {
      JSON.parse('Erika Muster, "Nussallergie"');
    } catch (err) {
      error = err;
    }
    expect(leaks(buildReport(error, REQUEST, META))).toEqual([]);
    const database = Object.assign(new Error('invalid input syntax for type uuid: "Erika"'), { code: "22P02" });
    const report = buildReport(database, REQUEST, META);
    expect(report.exception.values[0].value).toBe("invalid input syntax for type uuid: … (code 22P02)");
  });

  it("keeps what is needed to find the error", () => {
    const cause = Object.assign(new Error('duplicate key value violates unique constraint "guests_email_idx"'), {
      name: "PostgresError",
      code: "23505",
      table_name: "guests",
      constraint_name: "guests_email_idx",
      detail: "Key (email)=(erika.muster@example.org) already exists.",
    });
    const failed = Object.assign(new Error("Failed query: …", { cause }), {
      query: `insert into "guests" ("email") values ($1) where "x" = 'Erika'`,
      params: ["erika.muster@example.org"],
      stack: "Error: Failed query: …\n    at async createGuest (C:\\srv\\.next\\server\\app\\api\\x\\route.js:10:20)\n    at node:internal/timers:5:6",
    });
    const report = buildReport(
      failed,
      {
        source: "request",
        route: "/app/api/admin/guests/[id]/route",
        method: "PUT",
        restaurantId: "7f1c1c1e-0d6b-4a55-9a53-000000000001",
        role: "manager",
        reference: "1987650",
      },
      META,
    );
    expect(leaks(report)).toEqual([]);
    expect(report).toMatchObject({
      release: "a".repeat(40),
      transaction: "/api/admin/guests/[id]",
      tags: { method: "PUT", restaurant_id: "7f1c1c1e-0d6b-4a55-9a53-000000000001", role: "manager", reference: "1987650" },
    });
    const [first, second] = report.exception.values;
    expect(first).toMatchObject({
      type: "PostgresError",
      value: "duplicate key value violates unique constraint … (code 23505, table guests, constraint guests_email_idx)",
    });
    expect(second.value).toBe(`Failed query: insert into "guests" ("email") values ($1) where "x" = '…'`);
    expect(second.stacktrace?.frames.at(-1)).toEqual({
      function: "createGuest",
      filename: ".next/server/app/api/x/route.js",
      lineno: 10,
      colno: 20,
      in_app: true,
    });

    const typeError = new TypeError("Cannot read properties of undefined (reading 'startsAt')");
    expect(buildReport(typeError, REQUEST, META).exception.values[0]).toMatchObject({ type: "TypeError", value: typeError.message });
  });

  it("names a route only by a pattern that exists", () => {
    const route = (value: string) => buildReport(new Error("x"), { source: "request", route: value }, META).tags.route;
    expect(route("/[slug]/manage/page")).toBe("/[slug]/manage");
    expect(route("/alte-muehle/manage")).toBeUndefined();
    expect(route("/api/admin/guests/7f1c1c1e-0d6b-4a55-9a53-000000000001")).toBeUndefined();
  });
});

describe("sending", () => {
  let tracker: FakeGlitchtip;
  beforeEach(async () => {
    tracker = await startFakeGlitchtip(0);
    vi.stubEnv("ERROR_REPORT_DSN", tracker.dsn);
    vi.useFakeTimers({ toFake: ["Date"] });
    // Past the minute of the test before.
    vi.setSystemTime(Date.now() + 10 * 60_000 * ++round);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await tracker.close();
  });
  let round = 0;
  /** A report that goes out for certain; what was sent before it has arrived by then. */
  const marker = async () => {
    round += 1;
    reportError(new Error("marker"), { source: "process", note: "x".repeat(round), reference: String(round) });
    await tracker.waitFor((r) => r.tags.reference === String(round));
  };
  const received = () => tracker.reports.filter((r) => r.exception.values[0].value !== "…");

  it("sends the same error once a minute and says how often it came", async () => {
    for (let i = 0; i < 5; i++) reportError(new Error("query failed"), REQUEST);
    reportError(new Error("another error"), REQUEST);
    await marker();
    expect(received().map((r) => r.exception.values[0].value).sort()).toEqual(["another error", "query failed"]);

    vi.setSystemTime(Date.now() + 61_000);
    reportError(new Error("query failed"), REQUEST);
    expect((await tracker.waitFor((r) => r.extra?.repeated !== undefined)).extra).toEqual({ repeated: 4 });
  });

  it("sends an error once when two places report it, and none that is an answer", async () => {
    const error = new Error("query failed");
    reportError(error, { source: "cron", job: "push" });
    reportError(error, REQUEST);
    for (const status of [400, 401, 404, 409]) reportError(Object.assign(new Error("refused"), { status }), REQUEST);
    reportError(Object.assign(new Error("x"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" }), REQUEST);
    reportError(new DOMException("left", "AbortError"), REQUEST);
    await marker();
    expect(received().map((r) => r.tags)).toEqual([{ source: "cron", job: "push" }]);
  });

  it("reports what the app writes into its log, and what nobody caught", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    watchProcess();
    console.error("[mail] could not send outbox row 12:", new Error("connection closed"));
    console.error("[billing] reconcile failed", { orgId: "x", err: new Error("timeout") });
    console.error("[auth] only words");
    process.listeners("unhandledRejection").at(-1)!(new Error("connection lost"), Promise.resolve());
    const mail = await tracker.waitFor((r) => r.tags.source === "mail");
    expect(mail).toMatchObject({ extra: { note: "[mail] could not send outbox row 12:" }, exception: { values: [{ value: "connection closed" }] } });
    await tracker.waitFor((r) => r.tags.source === "billing");
    await tracker.waitFor((r) => r.tags.source === "process");
    expect(received()).toHaveLength(3);
    expect(log).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });

  it("stays silent and quick when the receiver is away, and when there is none", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const gone = await startFakeGlitchtip(0);
    await gone.close();
    vi.stubEnv("ERROR_REPORT_DSN", gone.dsn);
    const started = performance.now();
    expect(() => reportError(new Error("lost"), REQUEST)).not.toThrow();
    expect(performance.now() - started).toBeLessThan(50);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("not sent")));

    warn.mockClear();
    vi.stubEnv("ERROR_REPORT_DSN", "");
    reportError(new Error("off"), REQUEST);
    expect(reportTarget("https://key@errors.example.com/12")).toEqual({
      url: "https://errors.example.com/api/12/envelope/",
      key: "key",
    });
    expect(reportTarget("nonsense")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
