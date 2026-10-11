-- Facts that were read from the activity log get columns of their own, and
-- one leftover of the old setup is cleaned up.
--
-- 1. restaurants.lock_reason / status_before_lock / locked_at: why the
--    platform locked a restaurant, which status it had before, and since
--    when. Until now all three lived in audit_log.meta of the lock's entry,
--    which is kept for 24 months only (status_before_archive has been a
--    column since 0059).
-- 2. reservations.declined_at: set when the restaurant declines a request.
--    A declined request is stored as status 'cancelled'; "declined" was read
--    from the activity log, whose reservation entries are kept for twelve
--    months. No backfill: an old entry of staff cancelling a request cannot
--    tell a refusal from a cancellation staff made because the guest asked
--    for it, so old rows stay NULL and the code keeps reading the log for
--    them (lib/reservation-declined.ts).
-- 3. reservations.seated_at / completed_at: when the party sat down and when
--    the visit was completed. The occupancy view drew a completed visit
--    until updated_at, which also moves when somebody edits the reservation
--    later, and "seit ... Uhr" showed the reserved time.
-- 4. Restaurants in setup with booking_page_active = true: restaurants the
--    platform wizard created before new restaurants started with the page
--    off. The code treats the switch as off in setup anyway
--    (bookingPageOn in lib/organisation/setup.ts); the column now says so.
--
-- Each column is filled only from activity entries that say so for certain;
-- everything else stays NULL and the code falls back to what it did before.
-- Nothing is deleted. Idempotent: safe to run more than once.

-- 1. The platform's lock ---------------------------------------------------

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "lock_reason" text;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "status_before_lock" varchar(20);
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;

-- A restaurant that is locked now, or was locked when it was archived (the
-- restore gives it the lock back): its newest lock entry, if no unlock entry
-- came after it (otherwise that entry belongs to an earlier lock).
UPDATE "restaurants" r
SET "lock_reason" = nullif(btrim(l.meta ->> 'reason'), ''),
    "status_before_lock" = CASE
      WHEN l.meta ->> 'statusBefore' IN ('active', 'trial', 'setup') THEN l.meta ->> 'statusBefore'
    END,
    "locked_at" = l.created_at
FROM (
  SELECT DISTINCT ON (restaurant_id) restaurant_id, meta, created_at
  FROM "audit_log"
  WHERE action = 'platform.restaurant.status'
    AND meta ->> 'lock' IN ('locked', 'unlocked')
    AND restaurant_id IS NOT NULL
  ORDER BY restaurant_id, created_at DESC, id DESC
) l
WHERE l.restaurant_id = r.id
  AND l.meta ->> 'lock' = 'locked'
  AND r."locked_at" IS NULL
  AND (r.status = 'suspended' OR (r.status = 'archived' AND r.status_before_archive = 'suspended'));

-- 2. Declined requests (no backfill, see above) ----------------------------

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "declined_at" timestamp with time zone;

-- 3. When a party sat down and when the visit was completed ----------------

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "seated_at" timestamp with time zone;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;

-- Completed visits: the entry that last changed the status, when it set
-- 'completed'. The entry is written in the same transaction as the change.
-- (Only entries with a status change take part: the lateral join drops the
-- others.)
UPDATE "reservations" r
SET "completed_at" = e.created_at
FROM (
  SELECT DISTINCT ON (a.entity_id) a.entity_id, a.restaurant_id, a.created_at, s.to_status
  FROM "audit_log" a
  CROSS JOIN LATERAL (
    SELECT c ->> 'to' AS to_status
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(a.changes) = 'array' THEN a.changes ELSE '[]'::jsonb END
    ) c
    WHERE c ->> 'field' = 'status'
    LIMIT 1
  ) s
  WHERE a.entity_type = 'reservation'
  ORDER BY a.entity_id, a.created_at DESC, a.id DESC
) e
WHERE e.entity_id = r.id::text
  AND e.restaurant_id = r.restaurant_id
  AND e.to_status = 'completed'
  AND r.status = 'completed'
  AND r."completed_at" IS NULL;

-- Seated and completed visits: the newest entry that seated the party (a
-- walk-in is created seated). For a party that sits now that entry must be
-- the one that last changed the status; for a completed visit it must lie
-- before the completion.
UPDATE "reservations" r
SET "seated_at" = e.created_at
FROM (
  SELECT a.entity_id, a.restaurant_id, a.created_at,
    row_number() OVER (PARTITION BY a.entity_id ORDER BY a.created_at DESC, a.id DESC) AS newest,
    s.to_status
  FROM "audit_log" a
  CROSS JOIN LATERAL (
    SELECT c ->> 'to' AS to_status
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(a.changes) = 'array' THEN a.changes ELSE '[]'::jsonb END
    ) c
    WHERE c ->> 'field' = 'status'
    LIMIT 1
  ) s
  WHERE a.entity_type = 'reservation'
) e
WHERE e.entity_id = r.id::text
  AND e.restaurant_id = r.restaurant_id
  AND e.to_status = 'seated'
  AND r."seated_at" IS NULL
  AND (
    (r.status = 'seated' AND e.newest = 1)
    OR (r.status = 'completed' AND r."completed_at" IS NOT NULL AND e.created_at <= r."completed_at"
        AND NOT EXISTS (
          -- the newest seating before the completion
          SELECT 1
          FROM "audit_log" b
          CROSS JOIN LATERAL (
            SELECT c ->> 'to' AS to_status
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(b.changes) = 'array' THEN b.changes ELSE '[]'::jsonb END
            ) c
            WHERE c ->> 'field' = 'status'
            LIMIT 1
          ) t
          WHERE b.entity_type = 'reservation'
            AND b.entity_id = e.entity_id
            AND t.to_status = 'seated'
            AND b.created_at > e.created_at
            AND b.created_at <= r."completed_at"
        ))
  );

-- 4. The booking-page switch of restaurants in setup -----------------------

-- Also for a restaurant that returns to setup when it is restored or
-- unlocked. Going live switches the page on again (goLiveColumns in
-- lib/organisation/setup.ts).
UPDATE "restaurants"
SET "booking_page_active" = false
WHERE "booking_page_active"
  AND (
    status = 'setup'
    OR (status = 'suspended' AND status_before_lock = 'setup')
    OR (status = 'archived' AND status_before_archive = 'setup')
    OR (status = 'archived' AND status_before_archive = 'suspended' AND status_before_lock = 'setup')
  );
