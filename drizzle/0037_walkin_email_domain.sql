-- Moved from scripts/migrations/0008_walkin_email_domain.sql (folder removed).
-- Migrate legacy walk-in guest emails from walkin+<ts>@platzeo.local to
-- <ts>@walkin.platzeo.de. Idempotent: after the first run no row matches the
-- LIKE filter. Rows whose target address already exists for the same
-- restaurant are left alone so the (restaurant_id, email) unique index holds.
UPDATE "guests" g
SET "email" = regexp_replace(g."email", '^walkin\+(.+)@platzeo\.local$', '\1@walkin.platzeo.de')
WHERE g."email" LIKE 'walkin+%@platzeo.local'
  AND NOT EXISTS (
    SELECT 1 FROM "guests" o
    WHERE o."restaurant_id" = g."restaurant_id"
      AND o."email" = regexp_replace(g."email", '^walkin\+(.+)@platzeo\.local$', '\1@walkin.platzeo.de')
  );
