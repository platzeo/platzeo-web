-- One row per cron job: when it last ran, how that ended and when it last
-- went well (lib/cron.ts). GET /api/health/jobs answers 503 when a job is
-- late, and our monitoring asks it.
--
-- The rows start as "went well just now": a job that runs once a night would
-- otherwise count as late from the deploy until its next run. Idempotent: a
-- row that exists is left alone.

CREATE TABLE IF NOT EXISTS "cron_heartbeats" (
  "job" varchar(32) PRIMARY KEY NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "outcome" varchar(8),
  "ok_at" timestamp with time zone DEFAULT now() NOT NULL
);

INSERT INTO "cron_heartbeats" ("job")
VALUES ('push'), ('reminders'), ('billing-hourly'), ('billing-nightly'), ('prune')
ON CONFLICT ("job") DO NOTHING;
