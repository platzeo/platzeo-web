-- Withdrawing from the purchase of a voucher (0089, lib/vouchers/withdrawal.ts).
-- One row per voucher: declaration_id is the same for all that one statement
-- names (null: the row is the statement). mail_held: the acknowledgement of
-- receipt was not sent, because too many went to that address. settled_at:
-- staff have dealt with it.
--
-- Idempotent: safe to run more than once.

ALTER TABLE "voucher_withdrawals" ADD COLUMN IF NOT EXISTS "declaration_id" uuid;
ALTER TABLE "voucher_withdrawals" ADD COLUMN IF NOT EXISTS "mail_held" boolean DEFAULT false NOT NULL;
ALTER TABLE "voucher_withdrawals" ADD COLUMN IF NOT EXISTS "settled_at" timestamp with time zone;
ALTER TABLE "voucher_withdrawals" ADD COLUMN IF NOT EXISTS "settled_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "voucher_withdrawals_declaration_idx" ON "voucher_withdrawals" USING btree ("declaration_id");
CREATE INDEX IF NOT EXISTS "voucher_withdrawals_settled_by_idx" ON "voucher_withdrawals" USING btree ("settled_by");
