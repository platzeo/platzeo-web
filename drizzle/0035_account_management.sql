-- Account management hardening.
--
-- 1. password_reset_tokens.purpose distinguishes invite links (72h, shown
--    as "please activate your account") from password-reset links (1h).
--    Existing rows are treated as resets; pending invitees simply get a
--    fresh invite via "Einladung erneut senden" if needed.
ALTER TABLE "password_reset_tokens"
  ADD COLUMN IF NOT EXISTS "purpose" varchar(20) NOT NULL DEFAULT 'reset';
CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_purpose_idx"
  ON "password_reset_tokens" ("user_id", "purpose");

-- 2. Login lower-cases the e-mail before lookup, but invites used to store
--    it verbatim - a user invited as "Max@Foo.de" could never sign in.
--    Normalise existing rows where that does not collide with another user.
UPDATE "users" u
SET "email" = lower(u."email"), "updated_at" = now()
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "users" v
    WHERE v."email" = lower(u."email") AND v."id" <> u."id"
  );
