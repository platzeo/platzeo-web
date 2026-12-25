-- restaurants.phone_required: the guest has to leave a phone number. Existing
-- restaurants keep what they have, new ones start with true
-- (NEW_RESTAURANT in lib/organisation/setup.ts).
-- restaurants.reminder_send_at: when guests are reminded of their visit
-- (lib/reminder-time.ts).
--
-- Idempotent: safe to run more than once.

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "phone_required" boolean DEFAULT false NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "reminder_send_at" varchar(20) DEFAULT 'day_before' NOT NULL;
