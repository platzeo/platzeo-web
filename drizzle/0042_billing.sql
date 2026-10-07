-- 0042_billing.sql
--
-- Subscriptions: the organisation becomes the billing entity (one Stripe
-- customer, one subscription, one pooled reservation quota, one pack-credit
-- balance). Adds the usage counter, the per-reservation usage rows, the
-- pack-credit ledger, the mail dedupe table and ordering data for webhooks.
--
-- Idempotent. Works on an empty database and on one with rows in the old
-- shape (billing columns on restaurants). The data backfill at the end runs
-- exactly once: it records a `billing:cutover` row in _migrations, so a
-- second run can never mark organisations created later as billing-exempt.

CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());

DO $$ BEGIN
  CREATE TYPE "billing_status" AS ENUM
    ('trialing', 'active', 'past_due', 'paused', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "usage_bucket" AS ENUM
    ('trial', 'plan', 'pack', 'overage', 'unlimited', 'exempt');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 1. Billing state on the organisation ---------------------------------

ALTER TABLE "organisations"
  ADD COLUMN IF NOT EXISTS "billing_status" "billing_status" NOT NULL DEFAULT 'trialing',
  -- The default is a safety net for code that creates an organisation without
  -- knowing about billing: it gets a 14-day trial instead of an open-ended one.
  -- Signup sets the real value (end of day 14, Europe/Berlin).
  ADD COLUMN IF NOT EXISTS "trial_ends_at" timestamptz DEFAULT (now() + interval '14 days'),
  ADD COLUMN IF NOT EXISTS "billing_exempt" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "founding_partner" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "stripe_customer_id" varchar(255),
  ADD COLUMN IF NOT EXISTS "stripe_subscription_id" varchar(255),
  ADD COLUMN IF NOT EXISTS "stripe_subscription_status" varchar(32),
  ADD COLUMN IF NOT EXISTS "stripe_synced_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "current_period_end" timestamptz,
  ADD COLUMN IF NOT EXISTS "cancel_at_period_end" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pending_plan" "platform_plan",
  ADD COLUMN IF NOT EXISTS "pending_plan_from" timestamptz,
  ADD COLUMN IF NOT EXISTS "pending_keep_restaurants" jsonb,
  ADD COLUMN IF NOT EXISTS "past_due_since" timestamptz,
  ADD COLUMN IF NOT EXISTS "paused_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "paused_reason" varchar(32),
  ADD COLUMN IF NOT EXISTS "addon_loyalty" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "addon_loyalty_ended_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "pack_credits" integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE "organisations"
    ADD CONSTRAINT "organisations_pack_credits_nonneg" CHECK ("pack_credits" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "organisations_stripe_customer_idx"
  ON "organisations" ("stripe_customer_id") WHERE "stripe_customer_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "organisations_stripe_subscription_idx"
  ON "organisations" ("stripe_subscription_id") WHERE "stripe_subscription_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "organisations_billing_status_idx"
  ON "organisations" ("billing_status");

-- 2. Restaurant kept offline because the plan allows fewer restaurants ---

ALTER TABLE "restaurants"
  ADD COLUMN IF NOT EXISTS "over_plan_limit" boolean NOT NULL DEFAULT false;
-- restaurants.plan, stripe_customer_id, stripe_subscription_id, trial_ends_at
-- and the enum value 'trial' are no longer read by billing code. They stay
-- for one release so a rollback finds its data; drop them afterwards.

-- 3. Usage counter per organisation and calendar month (Europe/Berlin) ---

CREATE TABLE IF NOT EXISTS "billing_periods" (
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "period" date NOT NULL,                      -- first day of the month
  "used" integer NOT NULL DEFAULT 0,           -- against the monthly quota
  "pack_used" integer NOT NULL DEFAULT 0,
  "overage" integer NOT NULL DEFAULT 0,        -- free grace allowance
  "notified_80_at" timestamptz,
  "notified_100_at" timestamptz,
  "notified_grace_at" timestamptz,
  "notified_stopped_at" timestamptz,
  PRIMARY KEY ("org_id", "period")
);

-- 4. One row per counted reservation: which bucket paid for it -----------

CREATE TABLE IF NOT EXISTS "reservation_usage" (
  "reservation_id" uuid PRIMARY KEY REFERENCES "reservations"("id") ON DELETE CASCADE,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "period" date NOT NULL,
  "bucket" "usage_bucket" NOT NULL,
  "released_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "reservation_usage_org_period_idx"
  ON "reservation_usage" ("org_id", "period");
CREATE INDEX IF NOT EXISTS "reservation_usage_restaurant_idx"
  ON "reservation_usage" ("restaurant_id");

-- 5. Pack-credit ledger; organisations.pack_credits is its running balance

CREATE TABLE IF NOT EXISTS "credit_ledger" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "delta" integer NOT NULL,
  "reason" varchar(24) NOT NULL,  -- purchase | consume | release | refund | dispute | admin
  "reservation_id" uuid REFERENCES "reservations"("id") ON DELETE SET NULL,
  "stripe_ref" varchar(255),      -- checkout session, charge or dispute id
  "stripe_payment_intent" varchar(255),
  "balance_after" integer NOT NULL,
  "note" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_ledger_stripe_ref_idx"
  ON "credit_ledger" ("reason", "stripe_ref") WHERE "stripe_ref" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "credit_ledger_org_idx"
  ON "credit_ledger" ("org_id", "created_at");
CREATE INDEX IF NOT EXISTS "credit_ledger_reservation_idx"
  ON "credit_ledger" ("reservation_id");
CREATE INDEX IF NOT EXISTS "credit_ledger_created_by_idx"
  ON "credit_ledger" ("created_by");
CREATE INDEX IF NOT EXISTS "credit_ledger_payment_intent_idx"
  ON "credit_ledger" ("stripe_payment_intent") WHERE "stripe_payment_intent" IS NOT NULL;

-- 6. Each billing mail goes out once -------------------------------------

CREATE TABLE IF NOT EXISTS "billing_notifications" (
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "kind" varchar(40) NOT NULL,
  "dedupe_key" varchar(80) NOT NULL,   -- trial end date, invoice id, month ...
  "sent_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("org_id", "kind", "dedupe_key")
);

-- 7. Webhook event log: outcome, and ordering data per Stripe object ------

ALTER TABLE "stripe_events"
  ADD COLUMN IF NOT EXISTS "created" timestamptz,
  ADD COLUMN IF NOT EXISTS "object_id" varchar(255),
  ADD COLUMN IF NOT EXISTS "status" varchar(16) NOT NULL DEFAULT 'processed',
  ADD COLUMN IF NOT EXISTS "error" text,
  ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "processed_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "payload" jsonb;   -- kept only for failed events
CREATE INDEX IF NOT EXISTS "stripe_events_received_idx"
  ON "stripe_events" ("received_at");
CREATE INDEX IF NOT EXISTS "stripe_events_status_idx"
  ON "stripe_events" ("status") WHERE "status" <> 'processed';

-- Newest event applied per Stripe object (subscription, invoice). An event
-- older than what is stored here is stale and gets ignored; an object marked
-- ended (deleted subscription) never changes state again.
CREATE TABLE IF NOT EXISTS "stripe_objects" (
  "object_id" varchar(255) PRIMARY KEY,
  "kind" varchar(32) NOT NULL,
  "org_id" uuid REFERENCES "organisations"("id") ON DELETE CASCADE,
  "last_event_created" timestamptz NOT NULL,
  "last_event_type" varchar(100) NOT NULL,
  "last_status" varchar(32),
  "ended" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "stripe_objects_org_idx"
  ON "stripe_objects" ("org_id");

-- 8. Backfill, once -------------------------------------------------------
--
--   a) every restaurant without an organisation gets one;
--   b) plan, trial end and Stripe ids move from the restaurant to its
--      organisation;
--   c) billing state per organisation:
--        a restaurant with a subscription id       -> active
--        a suspended restaurant with a customer id
--          and no subscription (ended by Stripe)   -> cancelled, and the
--          restaurant goes back to 'active' so its owner can reach the admin
--          and billing again (online booking stays closed)
--        everything else (decision B15)             -> billing_exempt
--      A suspended restaurant without Stripe ids stays suspended: that is a
--      platform lock.
--   d) restaurants.status 'trial' becomes 'active'; the trial now lives on
--      the organisation.

DO $$
DECLARE
  first_run integer;
  r record;
  o record;
  src record;
  new_org uuid;
  owner_mail text;
BEGIN
  INSERT INTO _migrations(name) VALUES ('billing:cutover') ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS first_run = ROW_COUNT;
  IF first_run = 0 THEN
    RETURN;
  END IF;

  -- a) organisations for orphan restaurants
  FOR r IN SELECT * FROM "restaurants" WHERE "org_id" IS NULL ORDER BY "created_at", "id" LOOP
    SELECT u."email" INTO owner_mail
      FROM "user_restaurants" ur JOIN "users" u ON u."id" = ur."user_id"
      WHERE ur."restaurant_id" = r."id" AND ur."role" = 'restaurant_owner'
      ORDER BY u."created_at" LIMIT 1;
    INSERT INTO "organisations" ("name", "plan", "billing_email", "created_at")
      VALUES (
        r."name",
        r."plan",
        COALESCE(NULLIF(r."owner_email", ''), owner_mail, NULLIF(r."email", ''), ''),
        r."created_at"
      )
      RETURNING "id" INTO new_org;
    UPDATE "restaurants" SET "org_id" = new_org WHERE "id" = r."id";
  END LOOP;

  -- b) + c) per organisation
  FOR o IN SELECT "id" FROM "organisations" ORDER BY "created_at", "id" LOOP
    -- The restaurant whose Stripe data the organisation inherits: one with a
    -- subscription first, then one with only a customer, oldest first.
    SELECT * INTO src FROM "restaurants"
      WHERE "org_id" = o."id"
        AND ("stripe_subscription_id" IS NOT NULL OR "stripe_customer_id" IS NOT NULL)
      ORDER BY ("stripe_subscription_id" IS NULL), "created_at", "id"
      LIMIT 1;

    IF FOUND AND src."stripe_subscription_id" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "organisations"
                       WHERE "stripe_subscription_id" = src."stripe_subscription_id"
                          OR ("stripe_customer_id" IS NOT NULL AND "stripe_customer_id" = src."stripe_customer_id")) THEN
      UPDATE "organisations" SET
        "plan" = src."plan",
        "stripe_customer_id" = src."stripe_customer_id",
        "stripe_subscription_id" = src."stripe_subscription_id",
        "stripe_subscription_status" = 'active',
        "billing_status" = 'active',
        "trial_ends_at" = NULL,
        "updated_at" = now()
      WHERE "id" = o."id";
    ELSIF FOUND AND src."status" = 'suspended'
       AND NOT EXISTS (SELECT 1 FROM "organisations" WHERE "stripe_customer_id" = src."stripe_customer_id") THEN
      UPDATE "organisations" SET
        "plan" = src."plan",
        "stripe_customer_id" = src."stripe_customer_id",
        "billing_status" = 'cancelled',
        "paused_at" = now(),
        "paused_reason" = 'subscription_ended',
        "trial_ends_at" = NULL,
        "updated_at" = now()
      WHERE "id" = o."id";
      UPDATE "restaurants" SET "status" = 'active', "updated_at" = now()
        WHERE "org_id" = o."id" AND "status" = 'suspended' AND "stripe_customer_id" IS NOT NULL;
    ELSE
      UPDATE "organisations" SET
        "plan" = COALESCE((SELECT max("plan") FROM "restaurants" WHERE "org_id" = o."id"), "plan"),
        "stripe_customer_id" = CASE
          WHEN FOUND AND NOT EXISTS (SELECT 1 FROM "organisations" WHERE "stripe_customer_id" = src."stripe_customer_id")
          THEN src."stripe_customer_id" ELSE NULL END,
        "billing_exempt" = true,
        "trial_ends_at" = (SELECT max("trial_ends_at") FROM "restaurants" WHERE "org_id" = o."id"),
        "updated_at" = now()
      WHERE "id" = o."id";
    END IF;
  END LOOP;

  -- d) the trial no longer lives on the restaurant
  UPDATE "restaurants" SET "status" = 'active', "updated_at" = now() WHERE "status" = 'trial';
END $$;
