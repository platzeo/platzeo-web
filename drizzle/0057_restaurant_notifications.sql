-- E-mail to the restaurant when a guest books, cancels or signs up online.
--
-- Until now nothing told a restaurant about an online booking unless the
-- admin or the staff app happened to be open. With request mode a guest's
-- request waited until somebody looked.
--
-- 1. restaurant_notification_settings: which mails a restaurant wants and
--    where they go. No row means the defaults (everything on, to the
--    restaurant's own address, else to its owners), so no backfill is needed.
-- 2. restaurant_mail_outbox: one row per mail that is due. The row is written
--    by the event pipeline in the transaction of the guest's action
--    (lib/events/record.ts) and sent after commit (lib/events/mail/drain.ts),
--    by the process itself and by the per-minute cron as the net. The unique
--    key makes every mail go out once.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "restaurant_notification_settings" (
  "restaurant_id" uuid PRIMARY KEY NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  -- Up to three addresses. Empty: the restaurant's own address, and when it
  -- has none, the addresses of its owners.
  "recipients" jsonb DEFAULT '[]'::jsonb NOT NULL,
  -- A request that needs confirming.
  "new_request" boolean DEFAULT true NOT NULL,
  -- A reservation that is confirmed at once: each | daily | off.
  -- daily: one mail in the morning with the day's reservations instead.
  "new_reservation" varchar(8) DEFAULT 'each' NOT NULL,
  -- A guest cancelled or changed through the link in their mail.
  "guest_cancellation" boolean DEFAULT true NOT NULL,
  "event_signup" boolean DEFAULT true NOT NULL,
  "activity_booking" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "restaurant_notification_settings"
    ADD CONSTRAINT "restaurant_notification_settings_new_reservation_check"
    CHECK ("new_reservation" IN ('each', 'daily', 'off'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "restaurant_mail_outbox" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  -- reservation.request | reservation.confirmed | reservation.cancelled |
  -- reservation.changed | event.signup | event.signup.cancelled |
  -- resource.booking | resource.booking.cancelled | summary.daily
  "kind" varchar(40) NOT NULL,
  -- The reservation, sign-up or activity booking; null for the summary.
  "entity_id" uuid,
  -- One mail per key and restaurant.
  "dedupe_key" varchar(160) NOT NULL,
  -- Ids and dates only (what a changed reservation looked like before, the
  -- day of a summary). Names and contact data are read when the mail is sent.
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  -- pending | sent | skipped | failed | expired
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  -- Why nothing was sent: setting, locked, no_recipient, outdated, gone, empty
  "reason" varchar(64),
  -- How many addresses the mail went to.
  "recipient_count" smallint,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "restaurant_mail_outbox_dedupe_idx"
  ON "restaurant_mail_outbox" USING btree ("restaurant_id", "dedupe_key");
CREATE INDEX IF NOT EXISTS "restaurant_mail_outbox_pending_idx"
  ON "restaurant_mail_outbox" USING btree ("next_attempt_at") WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "restaurant_mail_outbox_created_idx"
  ON "restaurant_mail_outbox" USING btree ("created_at");
