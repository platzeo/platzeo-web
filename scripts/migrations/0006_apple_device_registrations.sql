-- Apple PassKit Web Service device registrations.
-- One row per (device, passType, card). Push token is the APNs token that
-- Apple Wallet sent when the user tapped "Add to Apple Wallet".

CREATE TABLE IF NOT EXISTS "loyalty_apple_device_registrations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "card_id" uuid NOT NULL REFERENCES "loyalty_cards"("id") ON DELETE CASCADE,
  "device_library_identifier" varchar(200) NOT NULL,
  "pass_type_identifier" varchar(200) NOT NULL,
  "push_token" varchar(200) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "apple_device_reg_unique_idx"
  ON "loyalty_apple_device_registrations"
  ("device_library_identifier", "pass_type_identifier", "card_id");

CREATE INDEX IF NOT EXISTS "apple_device_reg_card_idx"
  ON "loyalty_apple_device_registrations" ("card_id");

CREATE INDEX IF NOT EXISTS "apple_device_reg_device_idx"
  ON "loyalty_apple_device_registrations" ("device_library_identifier", "pass_type_identifier");
