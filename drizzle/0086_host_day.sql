-- The host's day.
--
-- 1. guests.vip, guests.allergies: what staff know about a guest. Allergies
--    are health data: they go to roles that may read guests and nowhere else.
-- 2. restaurants.no_show_warn_after: from this many no-shows on staff see a
--    warning. restaurants.no_show_asks_first: an online booking of such a
--    guest becomes a request.
-- 3. restaurants.auto_no_show_minutes: that long after the booked time a
--    reservation nobody touched is marked as a no-show. NULL: never.
--    restaurants.auto_no_show_since: when it was switched on; earlier visits
--    are left alone. reservations.auto_no_show_off: the job stays away from
--    this one (imported, somebody sat already, or a person took a no-show
--    back).
-- 4. reservation_series: a reservation that repeats every one, two or four
--    weeks. The row says how the next ones are made; generated_until is the
--    last day looked at. reservations.series_id links the dates to it,
--    reservations.series_exception marks one that was changed or cancelled on
--    its own: "all that follow" leaves it alone.
--
-- Only new columns and a new table. Idempotent.

ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "vip" boolean DEFAULT false NOT NULL;
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "allergies" text;

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "no_show_warn_after" smallint DEFAULT 2 NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "no_show_asks_first" boolean DEFAULT false NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "auto_no_show_minutes" smallint;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "auto_no_show_since" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "reservation_series" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "guest_id" uuid NOT NULL REFERENCES "guests"("id") ON DELETE CASCADE,
  "interval_weeks" smallint NOT NULL,
  "start_date" date NOT NULL,
  "until" date,
  "generated_until" date NOT NULL,
  "time" time NOT NULL,
  "party_size" smallint NOT NULL,
  "duration_minutes" smallint NOT NULL,
  "table_id" uuid REFERENCES "tables"("id") ON DELETE SET NULL,
  "combined_table_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "occasion" varchar(100),
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "reservation_series_restaurant_idx" ON "reservation_series" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "reservation_series_guest_idx" ON "reservation_series" USING btree ("guest_id");

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "series_id" uuid REFERENCES "reservation_series"("id") ON DELETE SET NULL;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "series_exception" boolean DEFAULT false NOT NULL;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "auto_no_show_off" boolean DEFAULT false NOT NULL;
CREATE INDEX IF NOT EXISTS "reservations_series_idx" ON "reservations" USING btree ("series_id", "date") WHERE "series_id" IS NOT NULL;
