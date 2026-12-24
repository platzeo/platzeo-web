-- Hours for single dates and limits for online booking.
--
-- 1. restaurant_closures.hours: the opening times of these days, as
--    [{"name": "", "startTime": "11:00", "endTime": "14:00"}]. NULL keeps the
--    meaning a row had so far: closed.
-- 2. restaurants.federal_state: whose public holidays the owner sees. NULL
--    until chosen; the postal code decides then where it can.
-- 3. restaurants.same_day_cutoff ("17:00"): from this time on nobody books
--    online for the same day. NULL: no such time.
-- 4. restaurants.min_party_size: the smallest party that can book online.
-- 5. shifts.guests_per_start: how many guests may arrive online at one start
--    time. NULL for no limit. Not shifts.capacity: that column holds a number
--    nothing ever read, and the version that is live while this runs writes
--    its default of 60 with every save of the weekly hours. It stays as it is
--    and can be dropped once no version names it (see 0071).
--
-- Idempotent: safe to run more than once.

ALTER TABLE "restaurant_closures" ADD COLUMN IF NOT EXISTS "hours" jsonb;

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "federal_state" varchar(2);
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "same_day_cutoff" varchar(5);
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "min_party_size" smallint DEFAULT 1 NOT NULL;

ALTER TABLE "shifts" ADD COLUMN IF NOT EXISTS "guests_per_start" integer;
