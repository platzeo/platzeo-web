-- Data-layer audit follow-ups: referential integrity, uniqueness and
-- missing FK indexes. Every statement is idempotent (safe to re-run).

-- 1. loyalty_programs.points_per_euro is numeric(6,2) (0014). Environments
--    that were db:push'd from the old schema.ts got varchar(16); align them.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'loyalty_programs'
      AND column_name = 'points_per_euro'
      AND data_type = 'character varying'
  ) THEN
    ALTER TABLE "loyalty_programs"
      ALTER COLUMN "points_per_euro" TYPE numeric(6,2)
      USING NULLIF(trim("points_per_euro"), '')::numeric(6,2);
  END IF;
END $$;

-- 2. One coupon code per program (already in 0015; re-asserted for
--    db:push'd environments).
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_rewards_program_coupon_idx"
  ON "loyalty_rewards" USING btree ("program_id", "coupon_code")
  WHERE "coupon_code" IS NOT NULL;

-- 3. oauth_tokens.device_id -> staff_devices.id ON DELETE CASCADE.
--    Tokens pointing at a device row that no longer exists are dead
--    (the device was removed) - drop them before adding the constraint.
DELETE FROM "oauth_tokens" ot
WHERE ot."device_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "staff_devices" d WHERE d."id" = ot."device_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'oauth_tokens_device_id_staff_devices_id_fk'
      AND conrelid = '"oauth_tokens"'::regclass
  ) THEN
    ALTER TABLE "oauth_tokens"
      ADD CONSTRAINT "oauth_tokens_device_id_staff_devices_id_fk"
      FOREIGN KEY ("device_id") REFERENCES "staff_devices"("id") ON DELETE CASCADE;
  END IF;
END $$;

-- 4. A custom domain can only route to one restaurant. If duplicates exist
--    the index is skipped with a WARNING (deploy continues); clean them up
--    and re-run this statement by hand.
DO $$
DECLARE
  dupes text;
BEGIN
  SELECT string_agg("custom_domain", ', ') INTO dupes
  FROM (
    SELECT "custom_domain" FROM "restaurants"
    WHERE "custom_domain" IS NOT NULL
    GROUP BY "custom_domain" HAVING count(*) > 1
  ) d;
  IF dupes IS NOT NULL THEN
    RAISE WARNING 'restaurants_custom_domain_idx NOT created - duplicate custom_domain values: %', dupes;
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "restaurants_custom_domain_idx"
      ON "restaurants" USING btree ("custom_domain")
      WHERE "custom_domain" IS NOT NULL;
  END IF;
END $$;

-- 4b. Tables introduced by 0021 that may be missing where 0021 was only
-- backfilled into _migrations (db:push era) and never executed. Idempotent
-- copies of the 0021 definitions so the FK indexes below cannot fail.
CREATE TABLE IF NOT EXISTS "oauth_authorization_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "code_hash" varchar(64) NOT NULL,
  "client_id" varchar(50) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_challenge" varchar(128) NOT NULL,
  "redirect_uri" text NOT NULL,
  "scope" varchar(255),
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_authorization_codes_hash_idx"
  ON "oauth_authorization_codes" ("code_hash");
CREATE INDEX IF NOT EXISTS "oauth_authorization_codes_expires_idx"
  ON "oauth_authorization_codes" ("expires_at");
CREATE TABLE IF NOT EXISTS "stripe_events" (
  "id" varchar(100) PRIMARY KEY,
  "type" varchar(100) NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT now()
);

-- 5. Indexes on FK columns that were only covered by the constraint.
CREATE INDEX IF NOT EXISTS "api_keys_user_idx"
  ON "api_keys" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "oauth_authorization_codes_user_idx"
  ON "oauth_authorization_codes" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "loyalty_transactions_user_idx"
  ON "loyalty_transactions" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "staff_login_tokens_created_by_idx"
  ON "staff_login_tokens" USING btree ("created_by");
CREATE INDEX IF NOT EXISTS "staff_devices_locked_by_idx"
  ON "staff_devices" USING btree ("locked_by");
CREATE INDEX IF NOT EXISTS "doc_articles_updated_by_idx"
  ON "doc_articles" USING btree ("updated_by");
CREATE INDEX IF NOT EXISTS "event_signups_guest_account_idx"
  ON "event_signups" USING btree ("guest_account_id");
CREATE INDEX IF NOT EXISTS "resource_bookings_linked_reservation_idx"
  ON "resource_bookings" USING btree ("linked_reservation_id");

-- 6. Availability / day-view queries only look at live reservations.
CREATE INDEX IF NOT EXISTS "reservations_restaurant_date_active_idx"
  ON "reservations" USING btree ("restaurant_id", "date")
  WHERE "status" NOT IN ('cancelled', 'no_show');
