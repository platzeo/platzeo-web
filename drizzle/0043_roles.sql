-- Roles and permissions, structure (decisions R1 to R9).
-- The data step that needs the new enum values is 0044_roles_data.sql: a new
-- enum value cannot be used in the transaction that adds it.
-- Every statement is idempotent.

-- 1. New built-in roles (R4).
ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'accountant';
ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'service';
ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'viewer';
ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'platform_support';

-- 2. Custom roles: one restaurant, restaurant-scope permission keys (R7).
CREATE TABLE IF NOT EXISTS "custom_roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "custom_roles_restaurant_name_idx"
  ON "custom_roles" USING btree ("restaurant_id", lower("name"));
CREATE INDEX IF NOT EXISTS "custom_roles_restaurant_idx"
  ON "custom_roles" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "custom_roles_created_by_idx"
  ON "custom_roles" USING btree ("created_by");

-- 3. A membership may point at a custom role of the same restaurant. When the
--    custom role goes away the membership falls back to its built-in role.
ALTER TABLE "user_restaurants" ADD COLUMN IF NOT EXISTS "custom_role_id" uuid;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_restaurants_custom_role_id_custom_roles_id_fk'
      AND conrelid = '"user_restaurants"'::regclass
  ) THEN
    ALTER TABLE "user_restaurants"
      ADD CONSTRAINT "user_restaurants_custom_role_id_custom_roles_id_fk"
      FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "user_restaurants_custom_role_idx"
  ON "user_restaurants" USING btree ("custom_role_id");

-- 4. Staff devices: the permission set chosen at pairing (R8). NULL means
--    "whatever the paired person's role allows on a device".
ALTER TABLE "staff_devices" ADD COLUMN IF NOT EXISTS "permissions" jsonb;
ALTER TABLE "staff_login_tokens" ADD COLUMN IF NOT EXISTS "permissions" jsonb;

-- 5. API keys: scopes from the catalogue, optional expiry, and they belong to
--    the restaurant, not to the person who created them (R9). Deleting that
--    person used to delete the key and silently break the integration.
ALTER TABLE "api_keys" ADD COLUMN IF NOT EXISTS "scopes" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "api_keys" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
ALTER TABLE "api_keys" ALTER COLUMN "user_id" DROP NOT NULL;
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = '"api_keys"'::regclass
      AND c.contype = 'f'
      AND a.attname = 'user_id'
      AND c.confdeltype <> 'n'
  LOOP
    EXECUTE format('ALTER TABLE "api_keys" DROP CONSTRAINT %I', fk.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = '"api_keys"'::regclass AND c.contype = 'f' AND a.attname = 'user_id'
  ) THEN
    ALTER TABLE "api_keys"
      ADD CONSTRAINT "api_keys_user_id_users_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- 6. OAuth: a grant is for one restaurant (R9).
ALTER TABLE "oauth_authorization_codes" ADD COLUMN IF NOT EXISTS "restaurant_id" uuid;
ALTER TABLE "oauth_tokens" ADD COLUMN IF NOT EXISTS "restaurant_id" uuid;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'oauth_authorization_codes_restaurant_id_restaurants_id_fk'
      AND conrelid = '"oauth_authorization_codes"'::regclass
  ) THEN
    ALTER TABLE "oauth_authorization_codes"
      ADD CONSTRAINT "oauth_authorization_codes_restaurant_id_restaurants_id_fk"
      FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'oauth_tokens_restaurant_id_restaurants_id_fk'
      AND conrelid = '"oauth_tokens"'::regclass
  ) THEN
    ALTER TABLE "oauth_tokens"
      ADD CONSTRAINT "oauth_tokens_restaurant_id_restaurants_id_fk"
      FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "oauth_tokens_restaurant_idx"
  ON "oauth_tokens" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "oauth_authorization_codes_restaurant_idx"
  ON "oauth_authorization_codes" USING btree ("restaurant_id");

-- 7. Bumped on every password change or reset. A browser session carries the
--    value it was issued with and stops working when it no longer matches.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 0 NOT NULL;
