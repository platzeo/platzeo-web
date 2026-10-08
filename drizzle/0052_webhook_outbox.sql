-- Customer webhooks: an outbox for deliveries, so that a retry no longer
-- lives in the memory of the process that happened to handle the request
-- (lib/webhooks.ts). Every statement is idempotent.

-- 1. One row per event and webhook. `id` is the delivery id the receiver
--    sees (payload `id`, header X-platzeo-Delivery); it stays the same for
--    every attempt. `body` is the exact request body, built once; it is
--    emptied when the row is settled, because it can name a guest.
--    A row is claimed by moving `next_attempt_at` into the future (a lease),
--    so a delivery whose process died is picked up again by the next drain.
CREATE TABLE IF NOT EXISTS "webhook_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "webhook_id" uuid NOT NULL REFERENCES "webhooks"("id") ON DELETE CASCADE,
  "event" varchar(80) NOT NULL,
  "body" text,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "webhook_outbox_pending_idx"
  ON "webhook_outbox" USING btree ("next_attempt_at") WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "webhook_outbox_webhook_idx"
  ON "webhook_outbox" USING btree ("webhook_id");
CREATE INDEX IF NOT EXISTS "webhook_outbox_created_idx"
  ON "webhook_outbox" USING btree ("created_at");

-- 2. The delivery log says which delivery an attempt belongs to and when the
--    next attempt is due (empty: there will be none). Rows written before
--    this migration, and test deliveries, have neither.
ALTER TABLE "webhook_deliveries" ADD COLUMN IF NOT EXISTS "delivery_id" uuid;
ALTER TABLE "webhook_deliveries" ADD COLUMN IF NOT EXISTS "next_attempt_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "webhook_deliveries_created_idx"
  ON "webhook_deliveries" USING btree ("created_at");
