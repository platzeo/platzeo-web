-- Restaurants that take online bookings while still marked "setup".
--
-- Until now the status "setup" closed nothing: a restaurant in setup with
-- the booking page switched on, opening hours and tables was bookable like
-- any other. From this release on a restaurant in setup is closed for guests
-- until its owner takes the last step of the first-steps guide
-- (lib/organisation/setup.ts), and a new restaurant starts with the booking
-- page off. Without this migration a restaurant that has been taking
-- bookings in "setup" would go offline with the deploy.
--
-- Such a restaurant gets the state the guide's last step would give it:
-- "active". The condition is the guide's own (at least one active shift, at
-- least one table) plus the switch that is already on. A restaurant in setup
-- without hours or without a table was not bookable before either and stays
-- in setup.
--
-- Safe to run again: afterwards no row matches.

UPDATE "restaurants" r
SET "status" = 'active'
WHERE r."status" = 'setup'
  AND r."booking_page_active" = true
  AND EXISTS (
    SELECT 1 FROM "shifts" s
    WHERE s."restaurant_id" = r."id" AND s."is_active" = true
  )
  AND EXISTS (
    SELECT 1 FROM "tables" t
    WHERE t."restaurant_id" = r."id"
  );
