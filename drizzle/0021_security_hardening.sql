-- Security hardening: OAuth codes persistence + Stripe idempotency.
-- Also records that token values stored in the following columns are now
-- SHA-256(token) hashes at rest (values are hex-encoded, length 64):
--   oauth_tokens.access_token
--   oauth_tokens.refresh_token
--   api_keys.key
--   password_reset_tokens.token
--   staff_login_tokens.token
--   guest_sessions.token
--   guest_auth_tokens.token
-- Reservation manage tokens and booking verification tokens remain
-- plaintext because the legitimate flow regenerates email URLs from them.
-- Existing rows (if any) are invalidated because their plaintext cannot
-- be recovered; users must request fresh tokens. This is intentional.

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

-- Invalidate any existing PLAINTEXT tokens so no live bearer survives migration.
-- Guarded: only rows whose value is not already a SHA-256 hex digest are touched,
-- so re-running this file (fresh DB bootstrap, _migrations backfill) never revokes
-- tokens that were issued hashed by the current code.
UPDATE "oauth_tokens" SET "revoked_at" = now()
  WHERE "revoked_at" IS NULL AND "access_token" !~ '^[0-9a-f]{64}$';
UPDATE "api_keys" SET "revoked_at" = now()
  WHERE "revoked_at" IS NULL AND "key" !~ '^[0-9a-f]{64}$';
UPDATE "password_reset_tokens" SET "used_at" = now()
  WHERE "used_at" IS NULL AND "token" !~ '^[0-9a-f]{64}$';
UPDATE "staff_login_tokens" SET "used_at" = now()
  WHERE "used_at" IS NULL AND "token" !~ '^[0-9a-f]{64}$';
UPDATE "guest_sessions" SET "revoked_at" = now()
  WHERE "revoked_at" IS NULL AND "token" !~ '^[0-9a-f]{64}$';
UPDATE "guest_auth_tokens" SET "used_at" = now()
  WHERE "used_at" IS NULL AND "token" !~ '^[0-9a-f]{64}$';
