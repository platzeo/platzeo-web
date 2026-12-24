/**
 * Errors reach us: sends a report to GlitchTip (errors.neode.sk), which
 * speaks the Sentry protocol. Server only.
 *
 *   reportError(err, { source: "mail", mailKind: row.kind });
 *
 * `ERROR_REPORT_DSN` says where to. Empty means off, as in development.
 *
 *  - What a report may say is decided in scrub.ts and nowhere else.
 *  - The same error is sent once per minute and process; the next report says
 *    how often it came in between.
 *  - It returns at once, never throws, and nothing waits for the answer.
 *
 * Who reports: instrumentation.ts (requests, unhandled rejections and every
 * error the app writes into its log), lib/cron.ts, the queues, the Stripe
 * webhook, and /api/client-errors for the browser.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { buildReport, type Report, type ReportContext, type ReportSource } from "./scrub";

export type { ReportContext, ReportSource } from "./scrub";

const SAME_ERROR_MS = 60_000;
/** A flood of different errors: enough to see it, no more. */
const MAX_PER_MINUTE = 30;
const MAX_UNDERWAY = 5;
const TIMEOUT_MS = 5_000;
/** How long an error in the log waits for a report that knows more about it. */
const LOG_DELAY_MS = 100;

type State = {
  /** Reported already, by whoever saw the error first. */
  seen: WeakSet<object>;
  recent: Map<string, { until: number; repeated: number }>;
  minute: { ends: number; sent: number };
  underway: number;
  /**
   * Runs something outside of any request. Next watches the `fetch` calls of
   * a request and of a page it renders ahead; a report belongs to neither.
   */
  outside: (run: () => void) => void;
  watching: boolean;
};

// The build bundles this file into several places. They share one state.
const KEY = Symbol.for("platzeo.errorReport");
const state = ((globalThis as unknown as Record<symbol, State | undefined>)[KEY] ??= {
  seen: new WeakSet(),
  recent: new Map(),
  minute: { ends: 0, sent: 0 },
  underway: 0,
  outside: AsyncLocalStorage.snapshot() as (run: () => void) => void,
  watching: false,
});

type Target = { url: string; key: string };

/** `https://<key>@<host>/<project>` as the address to post to, or null when it is none. */
export function reportTarget(dsn: string | undefined): Target | null {
  if (!dsn?.trim()) return null;
  try {
    const { protocol, host, pathname, username } = new URL(dsn.trim());
    const project = /^(.*)\/(\d+)$/.exec(pathname);
    if (!project || !username || !/^https?:$/.test(protocol)) return null;
    return { url: `${protocol}//${host}${project[1]}/api/${project[2]}/envelope/`, key: username };
  } catch {
    return null;
  }
}

/** An answer the app means to give, or a visitor who left: no error. */
export function isExpected(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; digest?: unknown; status?: unknown; code?: unknown; message?: unknown };
  // notFound(), redirect() and the like.
  if (typeof e.digest === "string" && /^(?:NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_)/.test(e.digest)) return true;
  if (e.name === "AbortError" || e.name === "ResponseAborted") return true;
  if (e.message === "aborted" && e.code === "ECONNRESET") return true;
  return typeof e.status === "number" && e.status >= 400 && e.status < 500;
}

function environment(): string | null {
  try {
    return new URL(process.env.AUTH_URL ?? "").hostname;
  } catch {
    return null;
  }
}

/** False when this report has to stay unsent. */
function claimTurn(report: Report, now: number): boolean {
  if (now >= state.minute.ends) state.minute = { ends: now + 60_000, sent: 0 };
  // An error page shows the reference, so support has to find that one.
  const key = JSON.stringify([report.fingerprint, report.tags.reference]);
  const last = state.recent.get(key);
  if (last && now < last.until) {
    last.repeated += 1;
    return false;
  }
  if (state.minute.sent >= MAX_PER_MINUTE || state.underway >= MAX_UNDERWAY) return false;
  if (last?.repeated) report.extra = { ...report.extra, repeated: last.repeated };
  if (state.recent.size > 500) state.recent.clear();
  state.recent.set(key, { until: now + SAME_ERROR_MS, repeated: 0 });
  state.minute.sent += 1;
  return true;
}

async function send(target: Target, report: Report): Promise<void> {
  state.underway += 1;
  try {
    const res = await fetch(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=platzeo/1.0, sentry_key=${target.key}`,
      },
      body: `${JSON.stringify({ event_id: report.event_id, sent_at: report.timestamp })}\n{"type":"event"}\n${JSON.stringify(report)}\n`,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[error-report] not accepted: ${res.status}`);
    await res.body?.cancel();
  } catch (err) {
    // A warning, not an error: an error in the log would be reported.
    console.warn(`[error-report] not sent: ${err instanceof Error ? err.name : "unknown"}`);
  } finally {
    state.underway -= 1;
  }
}

export function reportError(error: unknown, context: ReportContext): void {
  try {
    const target = reportTarget(process.env.ERROR_REPORT_DSN);
    if (!target || isExpected(error)) return;
    if (error && typeof error === "object") {
      if (state.seen.has(error)) return;
      state.seen.add(error);
    }
    const now = new Date();
    const report = buildReport(error, context, {
      id: randomUUID().replaceAll("-", ""),
      now,
      release: process.env.PLATZEO_RELEASE ?? null,
      environment: environment(),
      repeated: 0,
    });
    if (claimTurn(report, now.getTime())) state.outside(() => void send(target, report));
  } catch {
    // A report must never break what it reports about.
  }
}

// ── The log ───────────────────────────────────────────────────────

/** The part of the app a log line names, "[mail] could not …". */
const LOG_AREAS: Record<string, ReportSource> = {
  mail: "mail",
  email: "mail",
  push: "push",
  webhooks: "webhooks",
  billing: "billing",
  auth: "login",
  "cron/events": "cron",
  "cron/reminders": "cron",
};

function errorIn(args: unknown[]): Error | undefined {
  for (const arg of args) {
    if (arg instanceof Error) return arg;
    // console.error("…", { reservationId, err })
    const inner = arg && typeof arg === "object" ? (arg as { err?: unknown }).err : undefined;
    if (inner instanceof Error) return inner;
  }
  return undefined;
}

/**
 * Reports every error that is written into the log, and what nobody caught.
 * Routes and jobs that catch an error and go on, or answer 500 themselves,
 * all log it; Next only tells about errors that are thrown up to it. Called
 * once per process, by instrumentation.ts.
 */
export function watchProcess(): void {
  if (state.watching || !reportTarget(process.env.ERROR_REPORT_DSN)) return;
  state.watching = true;
  const write = console.error;
  console.error = (...args: unknown[]) => {
    write.apply(console, args);
    const error = errorIn(args);
    if (!error) return;
    const note = typeof args[0] === "string" ? args[0] : null;
    const source = LOG_AREAS[/^\[([a-z/-]+)\]/.exec(note ?? "")?.[1] ?? ""] ?? "log";
    setTimeout(() => reportError(error, { source, note }), LOG_DELAY_MS).unref();
  };
  process.on("unhandledRejection", (reason) => reportError(reason, { source: "process" }));
  // Only looks on: what happens to the process stays as it is.
  process.on("uncaughtExceptionMonitor", (error) => reportError(error, { source: "process" }));
}
