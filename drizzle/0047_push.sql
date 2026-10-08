-- Push notifications for the staff app: device tokens, per-device
-- preferences, and the outbox the event pipeline fills and a drain sends
-- from (lib/events/push). Every statement is idempotent.

-- 1. One push token per paired device. Re-registering replaces it; it goes
--    away with the device (cascade), when the device is locked and when its
--    person leaves the team (lib/events/push/tokens.ts).
CREATE TABLE IF NOT EXISTS "staff_push_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "staff_devices"("id") ON DELETE CASCADE,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "token" text NOT NULL,
  "platform" varchar(16) DEFAULT 'android' NOT NULL,
  "app_version" varchar(20) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_sent_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "staff_push_tokens_device_idx"
  ON "staff_push_tokens" USING btree ("device_id");
CREATE UNIQUE INDEX IF NOT EXISTS "staff_push_tokens_token_idx"
  ON "staff_push_tokens" USING btree ("token");
CREATE INDEX IF NOT EXISTS "staff_push_tokens_restaurant_idx"
  ON "staff_push_tokens" USING btree ("restaurant_id");

-- 2. Per-device preferences. Kept apart from the token so they survive a
--    token refresh. No row means the defaults below.
CREATE TABLE IF NOT EXISTS "staff_push_preferences" (
  "device_id" uuid PRIMARY KEY NOT NULL REFERENCES "staff_devices"("id") ON DELETE CASCADE,
  "new_reservation" boolean DEFAULT true NOT NULL,
  "cancellation" boolean DEFAULT true NOT NULL,
  "guest_arrival" boolean DEFAULT true NOT NULL,
  "quiet_outside_hours" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- 3. Outbox: one row per event that may notify devices, written in the same
--    transaction as the change. Recipients are resolved when it is sent, so
--    permissions and preferences are those of that moment.
CREATE TABLE IF NOT EXISTS "push_outbox" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "reservation_id" uuid,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "origin_device_id" uuid,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "push_outbox_pending_idx"
  ON "push_outbox" USING btree ("next_attempt_at") WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "push_outbox_restaurant_idx"
  ON "push_outbox" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "push_outbox_created_idx"
  ON "push_outbox" USING btree ("created_at");

-- 4. Deliveries: what was sent (or would have been, with the fake transport)
--    to which device. The unique index makes a retried outbox row skip the
--    devices that already got theirs.
CREATE TABLE IF NOT EXISTS "push_deliveries" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "outbox_id" bigint NOT NULL REFERENCES "push_outbox"("id") ON DELETE CASCADE,
  "device_id" uuid NOT NULL,
  "transport" varchar(16) NOT NULL,
  "status" varchar(24) NOT NULL,
  "reason" varchar(64),
  "title" varchar(200),
  "body" text,
  "data" jsonb,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "sent_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "push_deliveries_outbox_device_idx"
  ON "push_deliveries" USING btree ("outbox_id", "device_id");
CREATE INDEX IF NOT EXISTS "push_deliveries_device_idx"
  ON "push_deliveries" USING btree ("device_id");
