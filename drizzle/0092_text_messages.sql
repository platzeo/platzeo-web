-- Text messages to guests through seven.io (lib/sms). Nothing of it is
-- visible without SEVEN_API_KEY.
--
-- 1. sms_settings: which messages also go out as a text, all off by default.
-- 2. reservations.phone: the number given with this booking. A text goes
--    there and never to the number of the guest record, which anybody can
--    change who books with the same e-mail address. Reservations made
--    before this get no text. Its changes are counted like those of the
--    other fields (0074). reservation_series.phone: the number for every date
--    that is made of a series.
-- 3. guest_mail_outbox.channel: the texts wait in the same queue as the
--    mails. A server of the version before would send such a row as a mail;
--    there is none until a restaurant switches texts on, long after the
--    deploy. provider_id: what seven.io calls the text. delivery: its last
--    word, delivered or undelivered, or unknown when none came.
-- 4. organisations.sms_credits, credit_ledger.unit: texts are paid from a
--    balance of their own, booked in the same ledger as the reservations.
--    credit_ledger.message_id: the row of the outbox a credit was taken for
--    or given back for, each once. No foreign key: the outbox is emptied
--    after 30 days, and a late report still has to find its credit.
--    credit_ledger.restaurant_id: whose text it was. recipient, attempted_at,
--    outcome: whom it went to (an HMAC, for three days), when it was last
--    tried, how it ended.
-- 5. credit_ledger.seq: the order of the entries. created_at was the start of
--    the transaction for a long time, which may have waited for its turn. The
--    entries there are get the order they had.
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
ALTER TABLE "reservation_series" ADD COLUMN IF NOT EXISTS "phone" varchar(50);

ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "channel" varchar(8) DEFAULT 'mail' NOT NULL;
ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "provider_id" varchar(64);
ALTER TABLE "guest_mail_outbox" ADD COLUMN IF NOT EXISTS "delivery" varchar(12);

ALTER TABLE "organisations" ADD COLUMN IF NOT EXISTS "sms_credits" integer DEFAULT 0 NOT NULL;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "unit" varchar(12) DEFAULT 'reservation' NOT NULL;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "message_id" bigint;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "recipient" varchar(43);
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "attempted_at" timestamp with time zone;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "outcome" varchar(12);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_ledger_message_idx"
  ON "credit_ledger" USING btree ("message_id", "reason") WHERE "message_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "credit_ledger_restaurant_idx"
  ON "credit_ledger" USING btree ("restaurant_id", "attempted_at") WHERE "restaurant_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "credit_ledger_recipient_idx"
  ON "credit_ledger" USING btree ("recipient") WHERE "recipient" IS NOT NULL;

ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "seq" bigint;
CREATE SEQUENCE IF NOT EXISTS "credit_ledger_seq_seq";
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'credit_ledger' AND column_name = 'seq' AND column_default IS NULL
  ) THEN
    -- No entry may be added between the count and the default.
    LOCK TABLE "credit_ledger" IN SHARE ROW EXCLUSIVE MODE;
    UPDATE "credit_ledger" l SET "seq" = o.n
      FROM (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS n FROM "credit_ledger") o
      WHERE o."id" = l."id";
    PERFORM setval('credit_ledger_seq_seq', (SELECT coalesce(max("seq"), 0) + 1 FROM "credit_ledger"), false);
    ALTER TABLE "credit_ledger" ALTER COLUMN "seq" SET DEFAULT nextval('credit_ledger_seq_seq');
  END IF;
END $$;
ALTER TABLE "credit_ledger" ALTER COLUMN "seq" SET NOT NULL;
ALTER SEQUENCE "credit_ledger_seq_seq" OWNED BY "credit_ledger"."seq";
CREATE INDEX IF NOT EXISTS "credit_ledger_org_seq_idx" ON "credit_ledger" USING btree ("org_id", "seq");
DO $$ BEGIN
  ALTER TABLE "organisations" ADD CONSTRAINT "organisations_sms_credits_nonneg" CHECK ("sms_credits" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_unit" CHECK ("unit" IN ('reservation', 'sms'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- As in 0074, and the number.
CREATE OR REPLACE FUNCTION "reservations_count_revision"() RETURNS trigger AS $$
DECLARE
  changed text[] := '{}';
BEGIN
  IF NEW.date IS DISTINCT FROM OLD.date THEN changed := changed || 'date'::text; END IF;
  IF NEW.time IS DISTINCT FROM OLD.time THEN changed := changed || 'time'::text; END IF;
  IF NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes THEN changed := changed || 'durationMinutes'::text; END IF;
  IF NEW.party_size IS DISTINCT FROM OLD.party_size THEN changed := changed || 'partySize'::text; END IF;
  IF NEW.table_id IS DISTINCT FROM OLD.table_id
     OR coalesce(NEW.combined_table_ids, '[]'::jsonb) IS DISTINCT FROM coalesce(OLD.combined_table_ids, '[]'::jsonb) THEN
    changed := changed || 'tables'::text;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'::text; END IF;
  IF NEW.notes IS DISTINCT FROM OLD.notes THEN changed := changed || 'notes'::text; END IF;
  IF NEW.occasion IS DISTINCT FROM OLD.occasion THEN changed := changed || 'occasion'::text; END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'::text; END IF;

  NEW.revision := OLD.revision + 1;
  NEW.field_revisions := OLD.field_revisions
    || coalesce((SELECT jsonb_object_agg(field, NEW.revision) FROM unnest(changed) AS field), '{}'::jsonb);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
