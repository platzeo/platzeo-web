-- Rate limit counters.
--
-- The limits of the public routes (booking, guest accounts, password reset,
-- OAuth), of the staff login and of /api/v1 were counted in the memory of one
-- process: lost on every restart and wrong with more than one process. One
-- row per key holds the count of the current window; the limiter
-- (lib/security.ts, rateLimitDb) updates it with a single statement.
--
-- Counters are throwaway data, so the table is UNLOGGED: no WAL, fast, and
-- emptied after a crash, which only resets the windows. The nightly cron
-- (/api/cron/reminders) deletes windows that have ended.
--
-- Idempotent: safe to run more than once.

CREATE UNLOGGED TABLE IF NOT EXISTS "rate_limits" (
  "key" varchar(255) PRIMARY KEY,
  "count" integer NOT NULL DEFAULT 0,
  "reset_at" timestamp with time zone NOT NULL
);

CREATE INDEX IF NOT EXISTS "rate_limits_reset_idx" ON "rate_limits" ("reset_at");
