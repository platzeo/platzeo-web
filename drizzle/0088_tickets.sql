-- Paid events and activities (lib/tickets), and payments after the
-- restaurant has said yes.
--
-- events.payment_mode: 'on_site' as before, or 'online', paid with the
-- sign-up. refund_hours: until so many hours before the start a guest gets
-- the money back. cancelled_at: the event was called off, everybody who paid
-- gets the money back. moved_at: the last time the start changed; who had
-- paid before gets everything back until the new start.
--
-- event_signups.waiting_for and resource_bookings.waiting_for: 'payment'
-- while a pending one waits for its guest to pay. Says nothing for any other
-- status. event_signups.arrived_at: the party is there.
--
-- resources.payment_mode as for events; the deadline is the
-- cancellation_hours an activity always had. pay_within_hours: how long a
-- guest can pay after a request was accepted. restaurants.
-- guarantee_pay_hours: the same for groups that asked for a table.
--
-- guest_payments.invited_at: the restaurant said yes and the guest got a
-- link to pay. refused_at: the restaurant's account took nothing, so the guest
-- could not pay. kind 'ticket': an event or an activity, paid in full.
--
-- Idempotent: safe to run more than once.

ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "payment_mode" varchar(8) DEFAULT 'on_site' NOT NULL;
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "refund_hours" smallint DEFAULT 48 NOT NULL;
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp with time zone;
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "moved_at" timestamp with time zone;

ALTER TABLE "event_signups" ADD COLUMN IF NOT EXISTS "waiting_for" varchar(16);
ALTER TABLE "event_signups" ADD COLUMN IF NOT EXISTS "arrived_at" timestamp with time zone;

ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "payment_mode" varchar(8) DEFAULT 'on_site' NOT NULL;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "pay_within_hours" smallint DEFAULT 24 NOT NULL;
ALTER TABLE "resource_bookings" ADD COLUMN IF NOT EXISTS "waiting_for" varchar(16);

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guarantee_pay_hours" smallint DEFAULT 24 NOT NULL;

ALTER TABLE "guest_payments" ADD COLUMN IF NOT EXISTS "invited_at" timestamp with time zone;
ALTER TABLE "guest_payments" ADD COLUMN IF NOT EXISTS "refused_at" timestamp with time zone;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_payment' AND conrelid = 'events'::regclass) THEN
    ALTER TABLE "events" ADD CONSTRAINT "events_payment" CHECK (
      "payment_mode" IN ('on_site', 'online') AND "refund_hours" BETWEEN 0 AND 2160
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'resources_payment' AND conrelid = 'resources'::regclass) THEN
    ALTER TABLE "resources" ADD CONSTRAINT "resources_payment" CHECK (
      "payment_mode" IN ('on_site', 'online') AND "pay_within_hours" BETWEEN 1 AND 336
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_guarantee_pay' AND conrelid = 'restaurants'::regclass) THEN
    ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_guarantee_pay" CHECK ("guarantee_pay_hours" BETWEEN 1 AND 336);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'guest_payments_kind' AND conrelid = 'guest_payments'::regclass AND pg_get_constraintdef(oid) LIKE '%ticket%'
  ) THEN
    ALTER TABLE "guest_payments" DROP CONSTRAINT IF EXISTS "guest_payments_kind";
    ALTER TABLE "guest_payments" ADD CONSTRAINT "guest_payments_kind" CHECK ("kind" IN ('card', 'deposit', 'ticket'));
  END IF;
END $$;
