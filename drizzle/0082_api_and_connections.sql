-- The writing API, the webhooks of integrations, the team messages and the
-- calendar feeds.
--
-- 1. api_idempotency_keys: which reservation a create with an Idempotency-Key
--    made, so that the same request sent twice books once
--    (lib/api-v1-idempotency.ts). Kept for a day, pruned by the nightly cron.
-- 2. reservations (restaurant_id, updated_at): the API lists what changed
--    since a moment.
-- 3. webhooks.kind: "webhook" for an address of the restaurant's own, or the
--    team channel the messages go to. include_names: does a message name the
--    guest. api_key_id: made through the API with this key, ends with it.
-- 4. webhook_outbox.subject: the reservation a team message is about. The
--    messages about one reservation leave one after the other.
-- 5. calendar_feeds: one secret address per person and restaurant. The
--    address itself is not stored: it is signed from id and version, and a
--    new version makes the old address worthless.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "api_idempotency_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "caller" varchar(80) NOT NULL,
  "key_hash" varchar(64) NOT NULL,
  "request_hash" varchar(64) NOT NULL,
  "reservation_id" uuid REFERENCES "reservations"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "api_idempotency_keys_key_idx"
  ON "api_idempotency_keys" ("restaurant_id", "caller", "key_hash");
CREATE INDEX IF NOT EXISTS "api_idempotency_keys_created_idx" ON "api_idempotency_keys" ("created_at");

CREATE INDEX IF NOT EXISTS "reservations_restaurant_updated_idx" ON "reservations" ("restaurant_id", "updated_at");

ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "kind" varchar(16) DEFAULT 'webhook' NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "include_names" boolean DEFAULT true NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "api_key_id" uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'webhooks_api_key_id_api_keys_id_fk') THEN
    ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_api_key_id_api_keys_id_fk"
      FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id") ON DELETE CASCADE;
  END IF;
END $$;

ALTER TABLE "webhook_outbox" ADD COLUMN IF NOT EXISTS "subject" varchar(64);
CREATE INDEX IF NOT EXISTS "webhook_outbox_subject_idx"
  ON "webhook_outbox" ("webhook_id", "subject") WHERE status = 'pending' AND subject IS NOT NULL;

CREATE TABLE IF NOT EXISTS "calendar_feeds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "version" integer DEFAULT 1 NOT NULL,
  "show_names" boolean DEFAULT false NOT NULL,
  "last_read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_feeds_person_idx" ON "calendar_feeds" ("restaurant_id", "user_id");
CREATE INDEX IF NOT EXISTS "calendar_feeds_user_idx" ON "calendar_feeds" ("user_id");
