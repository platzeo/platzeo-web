-- Text messages to guests through seven.io (lib/sms). Nothing of it is
-- visible without SEVEN_API_KEY.
--
-- 1. sms_settings: which messages also go out as a text, all off by default.
-- 2. reservations.phone: the number given with this booking. A text goes
--    there and never to the number of the guest record, which anybody can
--    change who books with the same e-mail address. Reservations made
--    before this get no text.
-- 3. guest_mail_outbox.channel: the texts wait in the same queue as the
--    mails. A server of the version before would send such a row as a mail;
--    there is none until a restaurant switches texts on, long after the
--    deploy. provider_id: what seven.io calls the text. delivery: its last
--    word, delivered or undelivered.
-- 4. organisations.sms_credits, credit_ledger.unit: texts are paid from a
--    balance of their own, booked in the same ledger as the reservations.
--    credit_ledger.message_id: the row of the outbox a credit was taken for
--    or given back for, each once. No foreign key: the outbox is emptied
--    after 30 days, and a late report still has to find its credit.
--    credit_ledger.restaurant_id: whose text it was.
--
-- Only additions. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "sms_settings" (
  "restaurant_id" uuid PRIMARY KEY NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "confirmation" boolean DEFAULT false NOT NULL,
  "reminder" boolean DEFAULT false NOT NULL,
  "changes" boolean DEFAULT false NOT NULL,
  -- What the phone shows as sender; empty: made of the restaurant's name.
  "sender" varchar(11) DEFAULT '' NOT NULL,
  -- Platzeo's number instead of the name.
  "from_number" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "phone" varchar(50);

ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "channel" varchar(8) DEFAULT 'mail' NOT NULL;
ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "provider_id" varchar(64);
ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "delivery" varchar(12);

ALTER TABLE "organisations" ADD COLUMN IF NOT EXISTS "sms_credits" integer DEFAULT 0 NOT NULL;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "unit" varchar(12) DEFAULT 'reservation' NOT NULL;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "message_id" bigint;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "credit_ledger_message_idx"
  ON "credit_ledger" USING btree ("message_id", "reason") WHERE "message_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "credit_ledger_restaurant_idx"
  ON "credit_ledger" USING btree ("restaurant_id", "created_at") WHERE "restaurant_id" IS NOT NULL;
DO $$ BEGIN
  ALTER TABLE "organisations" ADD CONSTRAINT "organisations_sms_credits_nonneg" CHECK ("sms_credits" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_unit" CHECK ("unit" IN ('reservation', 'sms'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
