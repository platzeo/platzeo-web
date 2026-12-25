-- Payments by guests: a card on file or a deposit for a reservation, on the
-- restaurant's own Stripe account (lib/payments).
--
-- payment_accounts: the connected Stripe account of an organisation. The row
-- is written before Stripe is asked, so two clicks make one account.
-- `replaced_at`: our access to it was taken away at Stripe and the owner
-- started another one. The old one keeps its payments.
--
-- guest_payments: one row per thing to be paid. `amount` is the most the
-- guest agreed to. `taken`, `paid` and `refunded` are kept by triggers from
-- the two tables below, and checks compare them: never more is taken than was
-- agreed, never more given back than was paid, whatever the code does.
--
-- payment_terms: what the guest accepted, word for word. A new agreement is a
-- new version, no row is changed.
--
-- payment_attempts: every SetupIntent and PaymentIntent, written with its
-- idempotency key before Stripe is asked. One open attempt per payment.
-- `withdrawn_at`: a collection that is no longer wanted. What it brings in all
-- the same goes back, so it does not count as taken.
--
-- leased_until (attempts, refunds, and the card of a payment): somebody is
-- talking to Stripe about the row, nobody else does until then.
--
-- payment_accounts.away_until, away_count: Stripe did not answer for this
-- account, and how often in a row.
--
-- payment_refunds, payment_disputes: money that goes back or is called back.
-- payment_differences: what the daily comparison with Stripe found.
--
-- reservations.waiting_for: why a pending reservation waits, 'payment',
-- 'verification' or 'request'. A trigger keeps it empty for every other
-- status and says 'request' where nobody gave a reason, which also covers the
-- previous version of the app while it still runs during a deploy. That
-- version writes the open e-mail confirmation after the reservation, so two
-- triggers on booking_verifications set the reason right behind it.
--
-- restaurants.guarantee_*: the rule for no-show protection. Off everywhere.
--
-- The payment tables outlive the restaurant and the guest (SET NULL): they
-- hold amounts and Stripe ids, no names.
--
-- stripe_events_id_idx and stripe_objects_object_id_idx kept the version
-- before 0077 working. Nothing uses them any more.
--
-- Idempotent: safe to run more than once.

DROP INDEX IF EXISTS "stripe_events_id_idx";
DROP INDEX IF EXISTS "stripe_objects_object_id_idx";

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guarantee_mode" varchar(10) DEFAULT 'off' NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guarantee_cents_per_person" integer DEFAULT 2000 NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guarantee_from_party_size" smallint DEFAULT 6 NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guarantee_deadline_hours" smallint DEFAULT 24 NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_guarantee' AND conrelid = 'restaurants'::regclass) THEN
    ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_guarantee" CHECK (
      "guarantee_mode" IN ('off', 'card', 'deposit')
      AND "guarantee_cents_per_person" BETWEEN 100 AND 50000
      AND "guarantee_from_party_size" >= 1
      AND "guarantee_deadline_hours" BETWEEN 0 AND 336
    );
  END IF;
END $$;

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "waiting_for" varchar(16);

UPDATE "reservations" r
SET "waiting_for" = CASE
  WHEN EXISTS (
    SELECT 1 FROM "booking_verifications" v WHERE v."reservation_id" = r."id" AND v."verified_at" IS NULL
  ) THEN 'verification' ELSE 'request' END
WHERE r."status" = 'pending' AND r."waiting_for" IS NULL;

CREATE OR REPLACE FUNCTION "reservations_waiting_for"() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    IF NEW.waiting_for IS NULL THEN
      -- Waits again after a cancellation: maybe still for the guest's click.
      NEW.waiting_for := CASE WHEN EXISTS (
        SELECT 1 FROM "booking_verifications" v WHERE v.reservation_id = NEW.id AND v.verified_at IS NULL
      ) THEN 'verification' ELSE 'request' END;
    END IF;
  ELSE
    NEW.waiting_for := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'reservations_waiting' AND tgrelid = '"reservations"'::regclass
  ) THEN
    CREATE TRIGGER "reservations_waiting"
      BEFORE INSERT OR UPDATE ON "reservations"
      FOR EACH ROW EXECUTE FUNCTION "reservations_waiting_for"();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION "booking_verifications_waiting_for"() RETURNS trigger AS $$
BEGIN
  UPDATE "reservations"
  SET "waiting_for" = CASE WHEN NEW.verified_at IS NULL THEN 'verification' ELSE 'request' END
  WHERE id = NEW.reservation_id AND status = 'pending'
    AND waiting_for = CASE WHEN NEW.verified_at IS NULL THEN 'request' ELSE 'verification' END;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'booking_verifications_made' AND tgrelid = '"booking_verifications"'::regclass
  ) THEN
    CREATE TRIGGER "booking_verifications_made" AFTER INSERT ON "booking_verifications"
      FOR EACH ROW EXECUTE FUNCTION "booking_verifications_waiting_for"();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'booking_verifications_used' AND tgrelid = '"booking_verifications"'::regclass
  ) THEN
    CREATE TRIGGER "booking_verifications_used" AFTER UPDATE OF "verified_at" ON "booking_verifications"
      FOR EACH ROW EXECUTE FUNCTION "booking_verifications_waiting_for"();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "payment_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid REFERENCES "organisations"("id") ON DELETE SET NULL,
  "stripe_account_id" varchar(255),
  "livemode" boolean NOT NULL,
  "idempotency_key" varchar(64) NOT NULL,
  "charges_enabled" boolean DEFAULT false NOT NULL,
  "card_payments" varchar(16) DEFAULT 'inactive' NOT NULL,
  "payouts_enabled" boolean DEFAULT false NOT NULL,
  "details_submitted" boolean DEFAULT false NOT NULL,
  "disabled_reason" varchar(64),
  "requirements" jsonb DEFAULT '[]' NOT NULL,
  "payout_to" varchar(40),
  "domains" jsonb DEFAULT '[]' NOT NULL,
  "synced_at" timestamp with time zone,
  "away_until" timestamp with time zone,
  "away_count" smallint DEFAULT 0 NOT NULL,
  "disconnected_at" timestamp with time zone,
  "replaced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_accounts_org_idx" ON "payment_accounts" USING btree ("org_id", "livemode") WHERE "replaced_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "payment_accounts_stripe_idx" ON "payment_accounts" USING btree ("stripe_account_id");

CREATE TABLE IF NOT EXISTS "guest_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL,
  "account_id" uuid NOT NULL REFERENCES "payment_accounts"("id") ON DELETE RESTRICT,
  "kind" varchar(16) NOT NULL,
  "subject_type" varchar(16) NOT NULL,
  "subject_id" uuid NOT NULL,
  "guest_id" uuid REFERENCES "guests"("id") ON DELETE SET NULL,
  "currency" varchar(3) DEFAULT 'eur' NOT NULL,
  "amount" integer NOT NULL,
  "taken" integer DEFAULT 0 NOT NULL,
  "paid" integer DEFAULT 0 NOT NULL,
  "refunded" integer DEFAULT 0 NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "hold_until" timestamp with time zone,
  "give_up_at" timestamp with time zone,
  "overdue_reported_at" timestamp with time zone,
  "browser_key_hash" varchar(64),
  "stripe_customer_id" varchar(255),
  "stripe_payment_method_id" varchar(255),
  "card_removed_at" timestamp with time zone,
  "leased_until" timestamp with time zone,
  "chargeable_until" timestamp with time zone,
  "settled_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "guest_payments_kind" CHECK ("kind" IN ('card', 'deposit')),
  CONSTRAINT "guest_payments_status" CHECK (
    "status" IN ('open', 'secured', 'paid', 'expired', 'cancelled', 'released', 'skipped')
  ),
  CONSTRAINT "guest_payments_taken" CHECK ("amount" > 0 AND "taken" BETWEEN 0 AND "amount"),
  CONSTRAINT "guest_payments_refunded" CHECK ("refunded" BETWEEN 0 AND "paid")
);
CREATE UNIQUE INDEX IF NOT EXISTS "guest_payments_live_idx" ON "guest_payments" USING btree ("subject_type", "subject_id")
  WHERE "status" IN ('open', 'secured', 'paid');
CREATE INDEX IF NOT EXISTS "guest_payments_subject_idx" ON "guest_payments" USING btree ("subject_type", "subject_id");
CREATE INDEX IF NOT EXISTS "guest_payments_restaurant_idx" ON "guest_payments" USING btree ("restaurant_id", "created_at");
CREATE INDEX IF NOT EXISTS "guest_payments_account_idx" ON "guest_payments" USING btree ("account_id", "status");
CREATE INDEX IF NOT EXISTS "guest_payments_guest_idx" ON "guest_payments" USING btree ("guest_id");
CREATE INDEX IF NOT EXISTS "guest_payments_open_idx" ON "guest_payments" USING btree ("hold_until") WHERE "status" = 'open';

CREATE TABLE IF NOT EXISTS "payment_terms" (
  "payment_id" uuid NOT NULL REFERENCES "guest_payments"("id") ON DELETE CASCADE,
  "version" smallint DEFAULT 1 NOT NULL,
  "terms" jsonb NOT NULL,
  "accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_terms_pkey" PRIMARY KEY ("payment_id", "version")
);

CREATE TABLE IF NOT EXISTS "payment_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "guest_payments"("id") ON DELETE CASCADE,
  "purpose" varchar(16) NOT NULL,
  "amount" integer DEFAULT 0 NOT NULL,
  "fee" integer DEFAULT 0 NOT NULL,
  "fee_returned" integer DEFAULT 0 NOT NULL,
  "fee_unread" boolean DEFAULT false NOT NULL,
  "idempotency_key" varchar(64) NOT NULL,
  "stripe_intent_id" varchar(255),
  "state" varchar(16) DEFAULT 'creating' NOT NULL,
  "error_code" varchar(64),
  "leased_until" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "guest_asked_at" timestamp with time zone,
  "withdrawn_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ended_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_attempts_purpose" CHECK ("purpose" IN ('setup', 'pay', 'collect')),
  CONSTRAINT "payment_attempts_state" CHECK (
    "state" IN ('creating', 'open', 'processing', 'succeeded', 'canceled', 'failed')
  ),
  CONSTRAINT "payment_attempts_amount" CHECK (
    "fee" BETWEEN 0 AND "amount" AND ("purpose" = 'setup') = ("amount" = 0)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_attempts_one_open_idx" ON "payment_attempts" USING btree ("payment_id")
  WHERE "state" IN ('creating', 'open', 'processing');
CREATE UNIQUE INDEX IF NOT EXISTS "payment_attempts_key_idx" ON "payment_attempts" USING btree ("idempotency_key");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_attempts_intent_idx" ON "payment_attempts" USING btree ("stripe_intent_id");
CREATE INDEX IF NOT EXISTS "payment_attempts_payment_idx" ON "payment_attempts" USING btree ("payment_id");
CREATE INDEX IF NOT EXISTS "payment_attempts_created_by_idx" ON "payment_attempts" USING btree ("created_by");

CREATE TABLE IF NOT EXISTS "payment_refunds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "guest_payments"("id") ON DELETE CASCADE,
  "attempt_id" uuid NOT NULL REFERENCES "payment_attempts"("id") ON DELETE CASCADE,
  "amount" integer NOT NULL,
  "reason" varchar(24) NOT NULL,
  "note" varchar(500),
  "idempotency_key" varchar(64) NOT NULL,
  "stripe_refund_id" varchar(255),
  "state" varchar(16) DEFAULT 'requested' NOT NULL,
  "error_code" varchar(64),
  "leased_until" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_refunds_amount" CHECK ("amount" > 0),
  CONSTRAINT "payment_refunds_state" CHECK (
    "state" IN ('requested', 'pending', 'succeeded', 'failed', 'canceled')
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_refunds_key_idx" ON "payment_refunds" USING btree ("idempotency_key");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_refunds_stripe_idx" ON "payment_refunds" USING btree ("stripe_refund_id");
CREATE INDEX IF NOT EXISTS "payment_refunds_payment_idx" ON "payment_refunds" USING btree ("payment_id");
CREATE INDEX IF NOT EXISTS "payment_refunds_attempt_idx" ON "payment_refunds" USING btree ("attempt_id");
CREATE INDEX IF NOT EXISTS "payment_refunds_created_by_idx" ON "payment_refunds" USING btree ("created_by");

CREATE TABLE IF NOT EXISTS "payment_disputes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "guest_payments"("id") ON DELETE CASCADE,
  "attempt_id" uuid NOT NULL REFERENCES "payment_attempts"("id") ON DELETE CASCADE,
  "stripe_dispute_id" varchar(255) NOT NULL,
  "amount" integer NOT NULL,
  "reason" varchar(64),
  "state" varchar(32) NOT NULL,
  "due_by" timestamp with time zone,
  "fee_settled" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_disputes_stripe_idx" ON "payment_disputes" USING btree ("stripe_dispute_id");
CREATE INDEX IF NOT EXISTS "payment_disputes_payment_idx" ON "payment_disputes" USING btree ("payment_id");
CREATE INDEX IF NOT EXISTS "payment_disputes_attempt_idx" ON "payment_disputes" USING btree ("attempt_id");

CREATE TABLE IF NOT EXISTS "payment_differences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "payment_accounts"("id") ON DELETE CASCADE,
  "about" varchar(255) NOT NULL,
  "detail" varchar(500) NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_differences_open_idx" ON "payment_differences" USING btree ("account_id", "about")
  WHERE "resolved_at" IS NULL;

-- What was taken and paid, from the attempts. An attempt counts as taken from
-- the moment it is written until it ended without money. A withdrawn one does
-- not: its money goes back in full.
CREATE OR REPLACE FUNCTION "guest_payments_count_attempts"() RETURNS trigger AS $$
BEGIN
  UPDATE "guest_payments" p
  SET "taken" = s.taken, "paid" = s.paid
  FROM (
    SELECT coalesce(sum(a.amount) FILTER (WHERE a.state NOT IN ('canceled', 'failed') AND a.withdrawn_at IS NULL), 0) AS taken,
           coalesce(sum(a.amount) FILTER (WHERE a.state = 'succeeded'), 0) AS paid
    FROM "payment_attempts" a WHERE a.payment_id = NEW.payment_id
  ) s
  WHERE p.id = NEW.payment_id AND (p.taken, p.paid) IS DISTINCT FROM (s.taken::integer, s.paid::integer);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- What went back or is on its way back.
CREATE OR REPLACE FUNCTION "guest_payments_count_refunds"() RETURNS trigger AS $$
BEGIN
  UPDATE "guest_payments" p
  SET "refunded" = s.refunded
  FROM (
    SELECT coalesce(sum(r.amount) FILTER (WHERE r.state NOT IN ('canceled', 'failed')), 0) AS refunded
    FROM "payment_refunds" r WHERE r.payment_id = NEW.payment_id
  ) s
  WHERE p.id = NEW.payment_id AND p.refunded IS DISTINCT FROM s.refunded::integer;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payment_attempts_count' AND tgrelid = '"payment_attempts"'::regclass) THEN
    CREATE TRIGGER "payment_attempts_count" AFTER INSERT OR UPDATE OF "state", "amount", "withdrawn_at" ON "payment_attempts"
      FOR EACH ROW EXECUTE FUNCTION "guest_payments_count_attempts"();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payment_refunds_count' AND tgrelid = '"payment_refunds"'::regclass) THEN
    CREATE TRIGGER "payment_refunds_count" AFTER INSERT OR UPDATE OF "state", "amount" ON "payment_refunds"
      FOR EACH ROW EXECUTE FUNCTION "guest_payments_count_refunds"();
  END IF;
END $$;
