-- No-show protection and the page "Zahlungen" (lib/payments).
--
-- guest_payments.deducted_at, deducted_by: a deposit was taken off the bill.
--
-- payment_attempts.stripe_fee: what Stripe keeps of a payment, read from
-- Stripe together with our share. Empty until then.
--
-- payment_payouts: the payouts of a connected account to the restaurant's
-- bank, as Stripe has them, and payment_attempts.payout_id: with which one a
-- payment went out. payment_accounts.payouts_synced_at: when they were read.
--
-- payment_fee_returns: when how much of our share went back, as Stripe has it.
-- The monthly statement counts it in the month it happened.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "payment_fee_returns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "attempt_id" uuid NOT NULL REFERENCES "payment_attempts"("id") ON DELETE CASCADE,
  "stripe_id" varchar(255) NOT NULL,
  "amount" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_fee_returns_stripe_idx" ON "payment_fee_returns" USING btree ("stripe_id");
CREATE INDEX IF NOT EXISTS "payment_fee_returns_attempt_idx" ON "payment_fee_returns" USING btree ("attempt_id");

ALTER TABLE "guest_payments" ADD COLUMN IF NOT EXISTS "deducted_at" timestamp with time zone;
ALTER TABLE "guest_payments" ADD COLUMN IF NOT EXISTS "deducted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "guest_payments_deducted_by_idx" ON "guest_payments" USING btree ("deducted_by");

ALTER TABLE "payment_accounts" ADD COLUMN IF NOT EXISTS "payouts_synced_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "payment_payouts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "payment_accounts"("id") ON DELETE CASCADE,
  "stripe_payout_id" varchar(255) NOT NULL,
  "amount" integer NOT NULL,
  "status" varchar(16) NOT NULL,
  "arrives_on" date NOT NULL,
  "payments_read" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_payouts_stripe_idx" ON "payment_payouts" USING btree ("stripe_payout_id");
CREATE INDEX IF NOT EXISTS "payment_payouts_account_idx" ON "payment_payouts" USING btree ("account_id", "arrives_on");

ALTER TABLE "payment_attempts" ADD COLUMN IF NOT EXISTS "stripe_fee" integer;
ALTER TABLE "payment_attempts" ADD COLUMN IF NOT EXISTS "payout_id" uuid REFERENCES "payment_payouts"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "payment_attempts_payout_idx" ON "payment_attempts" USING btree ("payout_id");
