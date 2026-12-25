-- The quota a month was counted against. Guests can book above the limit for
-- two months in a row; whether a past month was above it needs the quota it had
-- then, which a later change of plan would hide.
--
-- Not filled in for past months: they start no row, so nobody's booking closes
-- in the first month after this without a mail that said so.
--
-- Idempotent: safe to run more than once.

ALTER TABLE "billing_periods" ADD COLUMN IF NOT EXISTS "quota" integer;
