-- Fold the old per-visit walk-in guest rows into the shared walk-in row.
-- Data only, no schema change. Idempotent: a second run finds nothing.
--
-- Until October 2026 the walk-in dialogs of the web admin and of the staff
-- app made up a guest for every party that walked in: first name "Walk-in",
-- last name "19:30 · 2P", address "<timestamp>@walkin.platzeo.de". A busy
-- restaurant collected dozens of these a week. Since then all walk-ins of a
-- restaurant point at one anonymous row, "walk-in@platzeo.invalid"
-- (lib/guest-placeholder.ts). The old rows were hidden from the guest list
-- but stayed in the table.
--
-- This moves their reservations (and activity bookings) to the shared row
-- and deletes them. A row is only folded when it is plainly one of those
-- made-up guests: the made-up address, the first name the dialogs wrote, and
-- nothing a person added later (no phone number, no notes, no guest account,
-- no marketing consent, no loyalty card). Anything else with the old address
-- is somebody's profile by now and stays as it is; the count is printed.
--
-- The no-show counter of the old rows is not carried over: it counted
-- per-visit rows and says nothing about the shared one.

DO $$
DECLARE
  n_candidates integer;
  n_kept integer;
  n_shared_created integer;
  n_reservations integer;
  n_bookings integer;
  n_deleted integer;
BEGIN
  CREATE TEMP TABLE "_walkin_fold" ON COMMIT DROP AS
  SELECT g."id", g."restaurant_id", g."created_at"
  FROM "guests" g
  WHERE lower(g."email") LIKE '%@walkin.platzeo.de'
    AND lower(btrim(g."first_name")) = 'walk-in'
    AND coalesce(btrim(g."phone"), '') = ''
    AND coalesce(btrim(g."notes"), '') = ''
    AND g."account_id" IS NULL
    AND g."marketing_consent" = false
    AND NOT EXISTS (SELECT 1 FROM "loyalty_cards" c WHERE c."guest_id" = g."id");
  SELECT count(*) INTO n_candidates FROM "_walkin_fold";

  SELECT count(*) INTO n_kept
  FROM "guests" g
  WHERE lower(g."email") LIKE '%@walkin.platzeo.de'
    AND NOT EXISTS (SELECT 1 FROM "_walkin_fold" f WHERE f."id" = g."id");

  -- One shared row per restaurant that needs it. It takes the date of the
  -- restaurant's first walk-in, so it does not look like a guest of today.
  INSERT INTO "guests" ("restaurant_id", "first_name", "last_name", "email", "phone", "created_at", "updated_at")
  SELECT f."restaurant_id", 'Walk-in', '', 'walk-in@platzeo.invalid', '', min(f."created_at"), now()
  FROM "_walkin_fold" f
  GROUP BY f."restaurant_id"
  ON CONFLICT ("restaurant_id", "email") DO NOTHING;
  GET DIAGNOSTICS n_shared_created = ROW_COUNT;

  UPDATE "reservations" r
  SET "guest_id" = s."id"
  FROM "_walkin_fold" f
  JOIN "guests" s
    ON s."restaurant_id" = f."restaurant_id" AND s."email" = 'walk-in@platzeo.invalid'
  WHERE r."guest_id" = f."id";
  GET DIAGNOSTICS n_reservations = ROW_COUNT;

  UPDATE "resource_bookings" b
  SET "guest_id" = s."id"
  FROM "_walkin_fold" f
  JOIN "guests" s
    ON s."restaurant_id" = f."restaurant_id" AND s."email" = 'walk-in@platzeo.invalid'
  WHERE b."guest_id" = f."id";
  GET DIAGNOSTICS n_bookings = ROW_COUNT;

  -- Nothing points at the old rows any more (reservations, activity bookings
  -- and loyalty cards are the only references to a guest), so the cascade of
  -- this delete has nothing to take along.
  DELETE FROM "guests" g
  USING "_walkin_fold" f
  WHERE g."id" = f."id"
    AND NOT EXISTS (SELECT 1 FROM "reservations" r WHERE r."guest_id" = g."id")
    AND NOT EXISTS (SELECT 1 FROM "resource_bookings" b WHERE b."guest_id" = g."id")
    AND NOT EXISTS (SELECT 1 FROM "loyalty_cards" c WHERE c."guest_id" = g."id");
  GET DIAGNOSTICS n_deleted = ROW_COUNT;

  IF n_deleted <> n_candidates THEN
    RAISE EXCEPTION '0056: % of % old walk-in guests could not be folded, nothing was changed',
      n_candidates - n_deleted, n_candidates;
  END IF;

  RAISE NOTICE '0056: % old walk-in guest rows folded into the shared row (% shared rows created, % reservations and % activity bookings moved), % rows with the old address kept because they carry a profile',
    n_deleted, n_shared_created, n_reservations, n_bookings, n_kept;
END $$;
