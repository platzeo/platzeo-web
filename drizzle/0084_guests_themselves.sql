-- What guests do themselves: change a reservation, say that they come, and
-- wait for a table on a full day.
--
-- 1. restaurants.guest_change_hours: until how many hours before the visit a
--    guest changes a reservation online.
--    restaurants.waitlist_enabled, waitlist_offer_minutes: the waitlist, off
--    by default, and how long a guest has to accept an offered table.
--    restaurants.area_choice_enabled: guests pick an area while booking.
--    restaurants.group_requests_enabled: parties above max_party_size can
--    send a request with a message.
-- 2. reservations.guest_coming_at: the guest answered "we are coming".
--    reservations.offered_until: a table offered to somebody on the
--    waitlist. Until the guest accepts it is a pending reservation, so it
--    holds its table everywhere like any other.
-- 3. reservation_change_requests: the change a guest asked for while no
--    table was free. The reservation stays as it is until the restaurant
--    says yes. One open request per reservation.
-- 4. waitlist_entries: who waits for which day. Deleted after the day.
--
-- Only additions. Idempotent: safe to run more than once.

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "guest_change_hours" smallint DEFAULT 2 NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "waitlist_enabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "waitlist_offer_minutes" smallint DEFAULT 120 NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "area_choice_enabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "group_requests_enabled" boolean DEFAULT true NOT NULL;

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "guest_coming_at" timestamp with time zone;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "offered_until" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "reservations_offered_idx" ON "reservations" USING btree ("offered_until")
  WHERE "offered_until" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "reservation_change_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "reservation_id" uuid NOT NULL REFERENCES "reservations"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  "time" time NOT NULL,
  "party_size" smallint NOT NULL,
  "status" varchar(12) DEFAULT 'open' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "answered_at" timestamp with time zone,
  CONSTRAINT "reservation_change_requests_status" CHECK ("status" IN ('open', 'accepted', 'declined', 'withdrawn', 'outdated'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "reservation_change_requests_open_idx" ON "reservation_change_requests" USING btree ("reservation_id")
  WHERE "status" = 'open';
CREATE INDEX IF NOT EXISTS "reservation_change_requests_restaurant_idx" ON "reservation_change_requests" USING btree ("restaurant_id", "status");

CREATE TABLE IF NOT EXISTS "waitlist_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  "time_from" time NOT NULL,
  "time_to" time NOT NULL,
  "party_size" smallint NOT NULL,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL,
  "email" varchar(255) NOT NULL,
  "phone" varchar(50) DEFAULT '' NOT NULL,
  "lang" varchar(5),
  "status" varchar(12) DEFAULT 'waiting' NOT NULL,
  "reservation_id" uuid REFERENCES "reservations"("id") ON DELETE SET NULL,
  "fits_at" time,
  "last_offer_ended_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "waitlist_entries_status" CHECK ("status" IN ('waiting', 'offered', 'booked'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "waitlist_entries_active_idx" ON "waitlist_entries" USING btree ("restaurant_id", "date", "email")
  WHERE "status" <> 'booked';
CREATE INDEX IF NOT EXISTS "waitlist_entries_date_idx" ON "waitlist_entries" USING btree ("date");
CREATE INDEX IF NOT EXISTS "waitlist_entries_reservation_idx" ON "waitlist_entries" USING btree ("reservation_id");
