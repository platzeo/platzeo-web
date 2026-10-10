-- When the address of a staff account was confirmed.
--
-- Until now an account could not sign in before its address was confirmed:
-- signup and every invitation sent a link that set the first password. A
-- signup now sets its password on the form and goes straight to the admin;
-- the address is confirmed afterwards by the link in a mail, by a login code
-- or by a password reset. Until then the booking page cannot be switched on,
-- and a signup that is never confirmed is removed after seven days.
--
-- Every account that already has a password it set itself (no unused
-- activation link) proved its address that way and counts as confirmed.
-- Accounts still waiting for their activation link stay unconfirmed until
-- they use it.
--
-- Adds one nullable column. Idempotent: safe to run more than once.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;

UPDATE "users" u
SET "email_verified_at" = coalesce(u."last_login_at", u."created_at")
WHERE u."email_verified_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "password_reset_tokens" t
    WHERE t."user_id" = u."id" AND t."purpose" = 'invite' AND t."used_at" IS NULL
  );
