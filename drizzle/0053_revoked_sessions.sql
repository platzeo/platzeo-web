-- Browser sessions that were ended by a logout.
--
-- A staff session in the browser is a signed token (JWT) that is valid for
-- 30 days. "Abmelden" only deleted the cookie: a copy of it kept working
-- until it expired. Every session now carries an id (`sid`); logging out
-- writes that id here, and every request checks it (lib/auth.ts).
--
-- A row is only needed for as long as a copy of the token could still be
-- valid, which is 30 days from the logout (`expires_at`). Rows past that are
-- deleted at the next logout, so the table stays small.
--
-- Ending ALL sessions of an account (password change or reset) does not use
-- this table; that is `users.session_version`.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "revoked_sessions" (
  "sid" varchar(64) PRIMARY KEY,
  "user_id" uuid NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone NOT NULL DEFAULT now()
);

DO $$ BEGIN
  ALTER TABLE "revoked_sessions"
    ADD CONSTRAINT "revoked_sessions_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "revoked_sessions_user_idx" ON "revoked_sessions" ("user_id");
CREATE INDEX IF NOT EXISTS "revoked_sessions_expires_idx" ON "revoked_sessions" ("expires_at");
