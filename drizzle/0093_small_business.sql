-- organisations.small_business: the business behind the restaurants charges no
-- VAT (§ 19 UStG). What guests buy then says so in place of "inkl. MwSt.".
--
-- Idempotent: safe to run more than once.

ALTER TABLE "organisations" ADD COLUMN IF NOT EXISTS "small_business" boolean DEFAULT false NOT NULL;
