-- Two-factor login for staff accounts: codes from an authenticator app
-- (TOTP) and backup codes (lib/two-factor).
--
-- user_two_factor: one row per account. `secret` is encrypted with
-- AES-256-GCM under TWO_FACTOR_KEY. `enabled_at` is NULL while the setup
-- waits for its first code; only a row with a date asks for a second step.
-- `last_step` is the 30-second step of the last accepted code, so a code
-- works once.
--
-- two_factor_backup_codes: ten per account, hashed, each used once.
--
-- organisations.require_two_factor: the owner asks the whole team for it.
-- Off for every existing organisation.
--
-- users.has_password: whether the person knows a password of the account.
-- Switching the second step off asks for the password only where there is
-- one. Two kinds of existing accounts have none and are marked: signups
-- through Google (a signup of their own in the activity log whose address
-- was confirmed in the same moment, no password set since) and accounts
-- whose activation link was never used. An account made by accepting a team
-- invitation looks like the first kind but has no signup in the log: its
-- person chose a password. An account marked wrongly, for example because it
-- set a password through the version before this one, loses the mark the next
-- time the password signs it in (lib/auth.ts).
--
-- Idempotent: safe to run more than once. The marks are only set when the
-- column is created, so a second run changes no account.

CREATE TABLE IF NOT EXISTS "user_two_factor" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "secret" text NOT NULL,
  "enabled_at" timestamp with time zone,
  "last_step" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "two_factor_backup_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_hash" varchar(64) NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "two_factor_backup_codes_user_hash_idx"
  ON "two_factor_backup_codes" USING btree ("user_id", "code_hash");

ALTER TABLE "organisations" ADD COLUMN IF NOT EXISTS "require_two_factor" boolean DEFAULT false NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'has_password'
  ) THEN
    ALTER TABLE "users" ADD COLUMN "has_password" boolean DEFAULT true NOT NULL;
    UPDATE "users" u
    SET "has_password" = false
    WHERE u."session_version" = 0
      AND (
        (
          EXISTS (
            SELECT 1 FROM "audit_log" a
            WHERE a."action" = 'signup.completed' AND a."actor_user_id" = u."id"
          )
          AND u."email_verified_at" IS NOT NULL
          AND u."email_verified_at" <> u."created_at"
          AND abs(extract(epoch FROM u."email_verified_at" - u."created_at")) < 5
        )
        OR EXISTS (
          SELECT 1 FROM "password_reset_tokens" t
          WHERE t."user_id" = u."id" AND t."purpose" = 'invite' AND t."used_at" IS NULL
        )
      );
  END IF;
END $$;
