-- wallet_passes_to_empty: passes of deleted loyalty cards that still show the
-- guest's name on a phone (lib/loyalty/wallet-retire.ts). Written with the
-- deletion, removed when the pass is emptied, after 30 days in any case. A row
-- has what the wallet needs to find the pass, and names no guest, no card and
-- no restaurant.
--
-- Google: the id of the pass there. Apple: the serial and the token of the
-- pass, and for each phone that has it the ids it registered with.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "wallet_passes_to_empty" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "google_object_id" varchar(200),
  "apple_serial" varchar(64),
  "apple_token" varchar(64),
  "apple_device" varchar(200),
  "apple_push_token" varchar(200),
  "apple_listed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_passes_to_empty_google_idx" ON "wallet_passes_to_empty" USING btree ("google_object_id");
CREATE INDEX IF NOT EXISTS "wallet_passes_to_empty_serial_idx" ON "wallet_passes_to_empty" USING btree ("apple_serial");
CREATE INDEX IF NOT EXISTS "wallet_passes_to_empty_device_idx" ON "wallet_passes_to_empty" USING btree ("apple_device");
