-- Gift vouchers (lib/vouchers).
--
-- voucher_settings: whether a restaurant sells vouchers, the amounts on
-- offer and the limits for a free one. No row: off.
--
-- vouchers: one row per voucher, sold online or over the counter. `code` is
-- what the guest shows; `old_codes` are those that were replaced and no
-- longer count. `value` never changes, and there is no balance here.
--
-- voucher_entries: every movement, one row each. Rows are only added. A
-- trigger books them: it locks the voucher, draws `seq` under that lock,
-- writes the balance after the entry and refuses one that would leave less
-- than nothing or more than the voucher was sold for, whatever the code
-- does. A second trigger refuses to change or delete what was booked.
-- `action_id` names one press of a button, so a repeated request books once.
-- `undoes`: the redemption an entry takes back, each once.
--
-- Both outlive the restaurant, the organisation and the person who entered
-- them (SET NULL): they are part of the books.
--
-- Only new tables. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "voucher_settings" (
  "restaurant_id" uuid PRIMARY KEY NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT false NOT NULL,
  "amounts" jsonb DEFAULT '[2500, 5000, 10000]' NOT NULL,
  "min_cents" integer DEFAULT 1000 NOT NULL,
  "max_cents" integer DEFAULT 50000 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "voucher_settings_limits" CHECK ("min_cents" >= 100 AND "max_cents" BETWEEN "min_cents" AND 100000)
);

CREATE TABLE IF NOT EXISTS "vouchers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid REFERENCES "organisations"("id") ON DELETE SET NULL,
  "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL,
  "code" varchar(12) NOT NULL,
  "old_codes" jsonb DEFAULT '[]' NOT NULL,
  "value" integer NOT NULL,
  "status" varchar(12) DEFAULT 'pending' NOT NULL,
  "sold_by" varchar(8) NOT NULL,
  "paid_with" varchar(8),
  "recipient_name" varchar(100) DEFAULT '' NOT NULL,
  "message" varchar(300) DEFAULT '' NOT NULL,
  "small_business" boolean DEFAULT false NOT NULL,
  "buyer_email" varchar(255),
  "deliver_to" varchar(255),
  "deliver_on" date,
  "delivered_at" timestamp with time zone,
  "gift_sent_at" timestamp with time zone,
  "gift_failed_at" timestamp with time zone,
  "wait_told_at" timestamp with time zone,
  "lang" varchar(2) DEFAULT 'de' NOT NULL,
  "issued_at" timestamp with time zone,
  "valid_until" date,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vouchers_value" CHECK ("value" > 0),
  CONSTRAINT "vouchers_status" CHECK ("status" IN ('pending', 'active', 'cancelled')),
  CONSTRAINT "vouchers_sold" CHECK (
    ("sold_by" = 'online' AND "paid_with" IS NULL)
    OR ("sold_by" = 'counter' AND "paid_with" IS NOT NULL AND "paid_with" IN ('cash', 'card'))
  ),
  CONSTRAINT "vouchers_issued" CHECK (("status" = 'active') = ("issued_at" IS NOT NULL AND "valid_until" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "vouchers_code_idx" ON "vouchers" USING btree ("code");
CREATE INDEX IF NOT EXISTS "vouchers_org_idx" ON "vouchers" USING btree ("org_id", "created_at");
CREATE INDEX IF NOT EXISTS "vouchers_restaurant_idx" ON "vouchers" USING btree ("restaurant_id", "created_at");
CREATE INDEX IF NOT EXISTS "vouchers_buyer_idx" ON "vouchers" USING btree (lower("buyer_email")) WHERE "buyer_email" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "vouchers_due_idx" ON "vouchers" USING btree ("deliver_on")
  WHERE "status" = 'active' AND "deliver_to" IS NOT NULL AND "delivered_at" IS NULL;
CREATE INDEX IF NOT EXISTS "vouchers_created_by_idx" ON "vouchers" USING btree ("created_by");

-- What a buyer declared with "Vertrag widerrufen" (§ 356a BGB). voucher_id:
-- the one it names, when it is one of ours.
CREATE TABLE IF NOT EXISTS "voucher_withdrawals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "voucher_id" uuid REFERENCES "vouchers"("id") ON DELETE SET NULL,
  "name" varchar(100) NOT NULL,
  "contract" varchar(200) NOT NULL,
  "email" varchar(255),
  "lang" varchar(2) DEFAULT 'de' NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "voucher_withdrawals_restaurant_idx" ON "voucher_withdrawals" USING btree ("restaurant_id", "received_at");
CREATE INDEX IF NOT EXISTS "voucher_withdrawals_voucher_idx" ON "voucher_withdrawals" USING btree ("voucher_id");

CREATE TABLE IF NOT EXISTS "voucher_entries" (
  "seq" bigserial PRIMARY KEY NOT NULL,
  "voucher_id" uuid NOT NULL REFERENCES "vouchers"("id") ON DELETE RESTRICT,
  "kind" varchar(12) NOT NULL,
  "amount" integer NOT NULL,
  "balance" integer DEFAULT 0 NOT NULL,
  "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL,
  "action_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "undoes" bigint REFERENCES "voucher_entries"("seq") ON DELETE RESTRICT,
  "note" varchar(300),
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT "voucher_entries_kind" CHECK (
    CASE "kind"
      WHEN 'issue' THEN "amount" > 0
      WHEN 'redeem' THEN "amount" < 0
      WHEN 'undo' THEN "amount" > 0 AND "undoes" IS NOT NULL
      WHEN 'refund' THEN "amount" <> 0
      WHEN 'dispute' THEN "amount" <> 0
      ELSE false
    END
  ),
  CONSTRAINT "voucher_entries_balance" CHECK ("balance" >= 0)
);
CREATE INDEX IF NOT EXISTS "voucher_entries_voucher_idx" ON "voucher_entries" USING btree ("voucher_id", "seq");
CREATE INDEX IF NOT EXISTS "voucher_entries_restaurant_idx" ON "voucher_entries" USING btree ("restaurant_id", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "voucher_entries_action_idx" ON "voucher_entries" USING btree ("action_id");
CREATE UNIQUE INDEX IF NOT EXISTS "voucher_entries_undoes_idx" ON "voucher_entries" USING btree ("undoes");
CREATE UNIQUE INDEX IF NOT EXISTS "voucher_entries_issue_idx" ON "voucher_entries" USING btree ("voucher_id") WHERE "kind" = 'issue';
CREATE INDEX IF NOT EXISTS "voucher_entries_created_by_idx" ON "voucher_entries" USING btree ("created_by");

CREATE OR REPLACE FUNCTION "voucher_entries_book"() RETURNS trigger AS $$
DECLARE
  sold_for integer;
  before integer;
BEGIN
  SELECT "value" INTO sold_for FROM "vouchers" WHERE "id" = NEW."voucher_id" FOR UPDATE;
  SELECT coalesce(
    (SELECT e."balance" FROM "voucher_entries" e WHERE e."voucher_id" = NEW."voucher_id" ORDER BY e."seq" DESC LIMIT 1), 0
  ) INTO before;
  -- Drawn again under the lock: the one of the default was drawn before it.
  NEW."seq" := nextval('voucher_entries_seq_seq');
  NEW."balance" := before + NEW."amount";
  IF NEW."balance" < 0 OR NEW."balance" > sold_for THEN
    RAISE EXCEPTION 'voucher %: % after % is out of bounds', NEW."voucher_id", NEW."amount", before
      USING ERRCODE = 'check_violation', CONSTRAINT = 'voucher_entries_balance';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "voucher_entries_stay"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
     (NEW."seq", NEW."voucher_id", NEW."kind", NEW."amount", NEW."balance", NEW."action_id", NEW."undoes", NEW."created_at")
       IS NOT DISTINCT FROM
     (OLD."seq", OLD."voucher_id", OLD."kind", OLD."amount", OLD."balance", OLD."action_id", OLD."undoes", OLD."created_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'entries of vouchers are never changed or deleted' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'voucher_entries_book' AND tgrelid = '"voucher_entries"'::regclass) THEN
    CREATE TRIGGER "voucher_entries_book" BEFORE INSERT ON "voucher_entries"
      FOR EACH ROW EXECUTE FUNCTION "voucher_entries_book"();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'voucher_entries_stay' AND tgrelid = '"voucher_entries"'::regclass) THEN
    CREATE TRIGGER "voucher_entries_stay" BEFORE UPDATE OR DELETE ON "voucher_entries"
      FOR EACH ROW EXECUTE FUNCTION "voucher_entries_stay"();
  END IF;
END $$;
