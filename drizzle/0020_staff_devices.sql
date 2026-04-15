CREATE TABLE IF NOT EXISTS "staff_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "fingerprint" varchar(128) NOT NULL,
  "name" varchar(100) DEFAULT '' NOT NULL,
  "platform" varchar(20) DEFAULT '' NOT NULL,
  "app_version" varchar(20) DEFAULT '' NOT NULL,
  "model" varchar(100) DEFAULT '' NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "locked_reason" text,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_devices_user_fingerprint_idx"
  ON "staff_devices" USING btree ("user_id", "restaurant_id", "fingerprint");
CREATE INDEX IF NOT EXISTS "staff_devices_user_idx"
  ON "staff_devices" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "staff_devices_restaurant_idx"
  ON "staff_devices" USING btree ("restaurant_id");

ALTER TABLE "oauth_tokens" ADD COLUMN IF NOT EXISTS "device_id" uuid;
ALTER TABLE "oauth_tokens" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamp with time zone;

CREATE INDEX IF NOT EXISTS "oauth_tokens_device_idx"
  ON "oauth_tokens" USING btree ("device_id");
