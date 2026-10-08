-- Connected applications (finding MA-06).
--
-- An OAuth grant used to exist only as a chain of rows in `oauth_tokens`:
-- every refresh revokes one row and writes the next. Nothing said "this is
-- the connection of the website www.example.de, made on 3 March", so a
-- restaurant could neither see its connected applications nor end one.
--
-- `oauth_grants` is that record: one row per connection, with the site it
-- was made for, when it was made and when it was last used. Every token row
-- of the connection points at it (`oauth_tokens.grant_id`). A connection
-- that was not used for twelve months ends (lib/oauth/grants.ts).
--
-- Staff-app sessions live in `oauth_tokens` too; they belong to a device and
-- never get a grant.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "oauth_grants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" varchar(50) NOT NULL,
  "user_id" uuid NOT NULL,
  "restaurant_id" uuid NOT NULL,
  "scope" varchar(255),
  -- Origin of the site the grant was given to (https://www.example.de).
  -- Empty for grants made before this migration: the code row that knew the
  -- redirect URI is deleted when it is exchanged.
  "site_origin" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  -- disconnected | application | idle | replayed
  "revoked_reason" varchar(30)
);

DO $$ BEGIN
  ALTER TABLE "oauth_grants"
    ADD CONSTRAINT "oauth_grants_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "oauth_grants"
    ADD CONSTRAINT "oauth_grants_restaurant_id_restaurants_id_fk"
    FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "oauth_grants_restaurant_idx" ON "oauth_grants" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "oauth_grants_user_idx" ON "oauth_grants" USING btree ("user_id");

ALTER TABLE "oauth_tokens" ADD COLUMN IF NOT EXISTS "grant_id" uuid;

DO $$ BEGIN
  ALTER TABLE "oauth_tokens"
    ADD CONSTRAINT "oauth_tokens_grant_id_oauth_grants_id_fk"
    FOREIGN KEY ("grant_id") REFERENCES "oauth_grants"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "oauth_tokens_grant_idx" ON "oauth_tokens" USING btree ("grant_id");

-- Connections that are alive today: one grant per live token row. "Connected
-- since" is the oldest token of the same person, application and restaurant
-- (the best that is known), "last used" the time of the last refresh.
-- A second run finds no row without a grant.
DO $$
DECLARE
  t record;
  g uuid;
BEGIN
  FOR t IN
    SELECT id, client_id, user_id, restaurant_id, scope, created_at
    FROM oauth_tokens
    WHERE grant_id IS NULL
      AND revoked_at IS NULL
      AND device_id IS NULL
      AND restaurant_id IS NOT NULL
      AND refresh_token IS NOT NULL
      AND client_id <> 'staff-app'
  LOOP
    INSERT INTO oauth_grants (client_id, user_id, restaurant_id, scope, created_at, last_used_at)
    VALUES (
      t.client_id,
      t.user_id,
      t.restaurant_id,
      t.scope,
      (SELECT min(o.created_at) FROM oauth_tokens o
        WHERE o.client_id = t.client_id AND o.user_id = t.user_id
          AND o.restaurant_id = t.restaurant_id AND o.device_id IS NULL),
      t.created_at
    )
    RETURNING id INTO g;
    UPDATE oauth_tokens SET grant_id = g WHERE id = t.id;
  END LOOP;
END $$;
