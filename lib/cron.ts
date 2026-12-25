/**
 * What every cron route has in common: the secret, the heartbeat of its job
 * and the report when it fails.
 *
 * The heartbeats are what our monitoring sees of the jobs (`cronHealth`,
 * GET /api/health/jobs). All times are the database's, so two servers with
 * different clocks agree.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reportError } from "@/lib/error-report";
import { mailBacklog } from "@/lib/events/mail/backlog";
import { safeEqual } from "@/lib/security";

/**
 * The jobs and how many minutes may pass between two runs that went well.
 * They run every minute, every 15 minutes, hourly and twice in the night
 * (nginx/platzeo-app.cron in platzeo-infra); each may miss a run or two. A
 * new job also needs a row from a migration (0078), or it is late at once.
 */
const LATE_AFTER_MINUTES = {
  push: 5,
  reminders: 40,
  "billing-hourly": 130,
  "billing-nightly": 26 * 60,
  prune: 26 * 60,
} as const;
export type CronJob = keyof typeof LATE_AFTER_MINUTES;

/** A row nobody took for this long: whatever sends the queue does not run. */
const QUEUE_STUCK_MINUTES = 10;
/** So many rows that have been due for two minutes: it fills faster than it empties. */
const QUEUE_GROWS_FROM = 100;

/** The answer to a request without one of the secrets, or null. They are taken from the Authorization header only. */
export function bearerRefusal(request: Request, ...secrets: (string | undefined)[]): Response | null {
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (presented && secrets.some((secret) => secret && safeEqual(presented, secret))) return null;
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

/** For what a cron job may do. */
export const cronRefusal = (request: Request) => bearerRefusal(request, process.env.CRON_SECRET);

/** For looking at the jobs: also open to the monitoring, whose secret starts none of them. */
export const monitorRefusal = (request: Request) => bearerRefusal(request, process.env.CRON_SECRET, process.env.MONITOR_SECRET);

/** A heartbeat that cannot be written must not keep the job from its work. */
async function beat(job: CronJob, write: ReturnType<typeof sql>): Promise<void> {
  try {
    await db.execute(write);
  } catch (err) {
    reportError(err, { source: "cron", job, note: "could not record the job" });
  }
}

/**
 * Runs a job and records when it ran and how it ended. `complete` says
 * whether a run that threw nothing did all its parts.
 */
export async function runCronJob<T>(
  job: CronJob,
  run: () => Promise<T>,
  complete: (result: T) => boolean = () => true,
): Promise<T> {
  await beat(
    job,
    sql`INSERT INTO cron_heartbeats (job, started_at) VALUES (${job}, now())
        ON CONFLICT (job) DO UPDATE SET started_at = now()`,
  );
  const ended = (ok: boolean) =>
    beat(
      job,
      sql`UPDATE cron_heartbeats
          SET finished_at = now(), outcome = ${ok ? "ok" : "failed"}, ok_at = CASE WHEN ${ok} THEN now() ELSE ok_at END
          WHERE job = ${job}`,
    );
  try {
    const result = await run();
    await ended(complete(result));
    return result;
  } catch (err) {
    reportError(err, { source: "cron", job });
    await ended(false);
    throw err;
  }
}

/** Set in the report of a part that catches its own errors, when it could not do its work. */
export type Broken = { broken?: true };

/** One part of a job: its result, or null and a report when it failed. The others go on. */
export async function attempt<T>(job: CronJob, what: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    reportError(err, { source: "cron", job, note: what });
    console.error(`[cron/${job}] ${what} failed:`, err);
    return null;
  }
}

const isBroken = (part: unknown) => part === null || (typeof part === "object" && (part as Broken).broken === true);

const allDone = (report: object): boolean => !Object.values(report).some(isBroken);

/**
 * Runs a job of several parts and answers with its report. One that failed
 * makes it a failed run and the answer a 500, which the script that called
 * writes into its log.
 */
export async function answerJob(job: CronJob, run: () => Promise<object>): Promise<Response> {
  const report = await runCronJob(job, run, allDone);
  return Response.json(report, { status: allDone(report) ? 200 : 500 });
}

// ── Health ────────────────────────────────────────────────────────

type JobHealth = {
  job: CronJob;
  state: "ok" | "late";
  startedAt: string | null;
  finishedAt: string | null;
  /** How the last run ended; null while the first one has not. */
  outcome: string | null;
  minutesSinceOk: number | null;
};
type QueueHealth = {
  queue: "push" | "webhooks" | "guestMail" | "restaurantMail";
  state: "ok" | "stuck" | "grows";
  /** Rows that have been due for more than two minutes. */
  overdue: number;
  oldestMinutes: number;
};
export type CronHealth = {
  ok: boolean;
  /** What is wrong, "job push late", "queue webhooks stuck". */
  problems: string[];
  /** The last time any job started. */
  lastSignOfLife: string | null;
  jobs: JobHealth[];
  queues: QueueHealth[];
};

const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

async function jobsHealth(): Promise<JobHealth[]> {
  const rows = (await db.execute(sql`
    SELECT job, started_at, finished_at, outcome, floor(extract(epoch FROM now() - ok_at) / 60)::int AS minutes
    FROM cron_heartbeats
  `)) as unknown as {
    job: string;
    started_at: string | null;
    finished_at: string | null;
    outcome: string | null;
    minutes: number;
  }[];
  return (Object.keys(LATE_AFTER_MINUTES) as CronJob[]).map((job) => {
    const row = rows.find((r) => r.job === job);
    return {
      job,
      state: row && row.minutes < LATE_AFTER_MINUTES[job] ? "ok" : "late",
      startedAt: iso(row?.started_at ?? null),
      finishedAt: iso(row?.finished_at ?? null),
      outcome: row?.outcome ?? null,
      minutesSinceOk: row?.minutes ?? null,
    };
  });
}

async function queuesHealth(): Promise<QueueHealth[]> {
  // Whoever takes a row moves next_attempt_at (or claims it), and so does a
  // failed attempt: a row that stays due was not looked at. A mail to a guest
  // that waits behind an earlier one about the same booking is not due.
  const [rows, mail] = await Promise.all([
    db.execute(sql`
      SELECT queue, count(*) FILTER (WHERE due < now() - interval '2 minutes')::int AS overdue,
             coalesce(floor(extract(epoch FROM now() - min(due)) / 60), 0)::int AS oldest
      FROM (
        SELECT 'push' AS queue, next_attempt_at AS due FROM push_outbox WHERE status = 'pending'
        UNION ALL
        SELECT 'webhooks', next_attempt_at FROM webhook_outbox WHERE status = 'pending'
        UNION ALL
        SELECT 'restaurantMail', next_attempt_at FROM restaurant_mail_outbox WHERE status = 'pending'
        UNION ALL
        SELECT 'guestMail', greatest(o.next_attempt_at, o.claimed_until) FROM guest_mail_outbox o
        WHERE o.status = 'pending' AND (o.kind LIKE 'account.%' OR NOT EXISTS (
          SELECT 1 FROM guest_mail_outbox earlier
          WHERE earlier.entity_id = o.entity_id AND earlier.status = 'pending' AND earlier.id < o.id
        ))
      ) waiting
      WHERE due <= now()
      GROUP BY queue
    `) as unknown as Promise<{ queue: string; overdue: number; oldest: number }[]>,
    mailBacklog(),
  ]);
  return (["push", "webhooks", "guestMail", "restaurantMail"] as const).map((queue) => {
    const row = rows.find((r) => r.queue === queue);
    const overdue = row?.overdue ?? 0;
    let oldestMinutes = row?.oldest ?? 0;
    // Tried again and again without a mail server to talk to.
    if (queue === "guestMail" && mail.state === "delayed") oldestMinutes = Math.max(oldestMinutes, mail.oldestMinutes);
    return {
      queue,
      state: oldestMinutes >= QUEUE_STUCK_MINUTES ? "stuck" : overdue >= QUEUE_GROWS_FROM ? "grows" : "ok",
      overdue,
      oldestMinutes,
    };
  });
}

export async function cronHealth(): Promise<CronHealth> {
  const [jobs, queues] = await Promise.all([jobsHealth(), queuesHealth()]);
  const started = jobs.flatMap((j) => (j.startedAt ? [j.startedAt] : [])).sort();
  const problems = [
    ...jobs.filter((j) => j.state !== "ok").map((j) => `job ${j.job} ${j.state}`),
    ...queues.filter((q) => q.state !== "ok").map((q) => `queue ${q.queue} ${q.state}`),
  ];
  return { ok: problems.length === 0, problems, lastSignOfLife: started.at(-1) ?? null, jobs, queues };
}
