-- BU-016: a log of billing status changes.
--
-- One row per change of an organisation's billing status
-- (organisations.billing_status: trialing, active, past_due, paused,
-- cancelled) or of a restaurant's status (restaurants.status: setup,
-- active, suspended = locked by the platform, archived), with the status
-- before and after, the moment the change took effect, and what caused it:
-- signup, stripe (webhook or a sync with Stripe), cron, platform_admin,
-- customer (the organisation's owner or the restaurant's team) or backfill.
-- The removal of an organisation or restaurant is a last row with
-- to_status 'deleted'. The code that writes it is lib/billing/status-log.ts;
-- the platform overview counts sign-ups and churn from it.
--
-- No foreign keys on purpose: when an organisation is deleted its history
-- stays countable. The rows hold ids and statuses only, no names and no
-- people.
--
-- Backfill: one starting row per existing organisation and per existing
-- restaurant, with its status at the moment this migration runs
-- (from_status NULL, cause 'backfill'). Existing rows of other tables are
-- not changed. Idempotent: the table and indexes are created only when
-- missing, and a starting row is written only for an organisation or
-- restaurant that has no row in the log yet.

CREATE TABLE IF NOT EXISTS "billing_status_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subject" varchar(20) NOT NULL,
  "org_id" uuid,
  "restaurant_id" uuid,
  "from_status" varchar(20),
  "to_status" varchar(20) NOT NULL,
  "reason" varchar(32),
  "cause" varchar(20) NOT NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "billing_status_log"
    ADD CONSTRAINT "billing_status_log_subject"
    CHECK ("subject" IN ('organisation', 'restaurant'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "billing_status_log_org_idx" ON "billing_status_log" USING btree ("org_id", "changed_at");
CREATE INDEX IF NOT EXISTS "billing_status_log_restaurant_idx" ON "billing_status_log" USING btree ("restaurant_id", "changed_at");
CREATE INDEX IF NOT EXISTS "billing_status_log_changed_idx" ON "billing_status_log" USING btree ("changed_at");

INSERT INTO "billing_status_log" ("subject", "org_id", "from_status", "to_status", "reason", "cause")
SELECT 'organisation', o."id", NULL, o."billing_status"::text, o."paused_reason", 'backfill'
FROM "organisations" o
WHERE NOT EXISTS (
  SELECT 1 FROM "billing_status_log" l
  WHERE l."subject" = 'organisation' AND l."org_id" = o."id"
);

INSERT INTO "billing_status_log" ("subject", "org_id", "restaurant_id", "from_status", "to_status", "cause")
SELECT 'restaurant', r."org_id", r."id", NULL, r."status"::text, 'backfill'
FROM "restaurants" r
WHERE NOT EXISTS (
  SELECT 1 FROM "billing_status_log" l
  WHERE l."subject" = 'restaurant' AND l."restaurant_id" = r."id"
);
