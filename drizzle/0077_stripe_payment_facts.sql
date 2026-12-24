-- Refunds and disputes in any order (A-3, A-4), and the Stripe account in the
-- key of everything the webhook stores.
--
-- stripe_payments: one row per payment, with what Stripe has said about it so
-- far: the charge, the largest refunded amount, each refund and dispute, and
-- how much of the purchase was called back for it. A refund that arrives
-- before the purchase is recorded is kept here. The row is also the lock that
-- events of one payment take first (lib/billing/stripe-payments.ts).
--
-- credit_ledger.missing: credits a refund or dispute should have taken back
-- and did not find, because reservations use them. A cancelled reservation
-- pays them off (lib/billing/credits.ts).
--
-- stripe_events.waiting_for: the payment an event waits for while its status
-- is 'waiting', and afterwards when it turned 'failed'.
--
-- account_id is the connected account an event or object belongs to, '' for
-- platzeo's own account. It becomes the first column of the primary keys of
-- stripe_events and stripe_objects.
--
-- The version that is live while this runs still writes ON CONFLICT (id) and
-- ON CONFLICT (object_id). The two unique indexes keep that working. A later
-- migration can drop them.
--
-- No existing row changes its meaning. Idempotent.

CREATE TABLE IF NOT EXISTS "stripe_payments" (
  "account_id" varchar(255) DEFAULT '' NOT NULL,
  "payment_intent_id" varchar(255) NOT NULL,
  "charge_id" varchar(255),
  "currency" varchar(3),
  "amount" integer,
  "amount_refunded" integer DEFAULT 0 NOT NULL,
  "refunds" jsonb DEFAULT '{}' NOT NULL,
  "disputes" jsonb DEFAULT '{}' NOT NULL,
  "called_back" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stripe_payments_pkey" PRIMARY KEY ("account_id", "payment_intent_id")
);

ALTER TABLE "stripe_events" ADD COLUMN IF NOT EXISTS "account_id" varchar(255) DEFAULT '' NOT NULL;
ALTER TABLE "stripe_events" ADD COLUMN IF NOT EXISTS "waiting_for" varchar(255);
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "missing" integer DEFAULT 0 NOT NULL;
ALTER TABLE "stripe_objects" ADD COLUMN IF NOT EXISTS "account_id" varchar(255) DEFAULT '' NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "stripe_events_id_idx" ON "stripe_events" USING btree ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "stripe_objects_object_id_idx" ON "stripe_objects" USING btree ("object_id");
CREATE INDEX IF NOT EXISTS "stripe_events_waiting_idx" ON "stripe_events" USING btree ("account_id", "waiting_for")
  WHERE "waiting_for" IS NOT NULL;

DO $$ BEGIN
  IF (SELECT array_length(conkey, 1) FROM pg_constraint
      WHERE conrelid = 'stripe_events'::regclass AND contype = 'p') = 1 THEN
    ALTER TABLE "stripe_events" DROP CONSTRAINT "stripe_events_pkey";
    ALTER TABLE "stripe_events" ADD CONSTRAINT "stripe_events_pkey" PRIMARY KEY ("account_id", "id");
  END IF;
  IF (SELECT array_length(conkey, 1) FROM pg_constraint
      WHERE conrelid = 'stripe_objects'::regclass AND contype = 'p') = 1 THEN
    ALTER TABLE "stripe_objects" DROP CONSTRAINT "stripe_objects_pkey";
    ALTER TABLE "stripe_objects" ADD CONSTRAINT "stripe_objects_pkey" PRIMARY KEY ("account_id", "object_id");
  END IF;
END $$;
