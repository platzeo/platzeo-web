-- Roles and permissions, data step (decision R2). Runs after 0043 so the new
-- enum values are committed. Idempotent: a second run changes nothing.
--
-- Until now the web admin used the account role (users.role) in every
-- restaurant and only the staff app used the membership role. From now on the
-- membership role of the active restaurant counts everywhere. So that nobody
-- loses access they have in the web admin today:
--
--   a) a membership of a platform admin or organisation owner becomes
--      restaurant_owner (their account role gave them full rights there, and a
--      membership never carries a role above the restaurant);
--   b) a membership that carries a role above the restaurant, for an account
--      with a restaurant-level role, gets the account role;
--   c) where the account role is restaurant_owner or manager and higher than
--      the membership role, the membership is raised to the account role.
--
-- Accounts keep users.role; it only matters above the restaurant now.

DO $$
DECLARE
  n_above_account integer;
  n_above_membership integer;
  n_raised integer;
  n_keys integer;
  n_tokens_bound integer;
  n_tokens_scoped integer;
  n_staff_tokens integer;
BEGIN
  -- a)
  UPDATE "user_restaurants" ur
  SET "role" = 'restaurant_owner'
  FROM "users" u
  WHERE u."id" = ur."user_id"
    AND u."role"::text IN ('platform_admin', 'org_owner')
    AND ur."role"::text <> 'restaurant_owner';
  GET DIAGNOSTICS n_above_account = ROW_COUNT;

  -- b)
  UPDATE "user_restaurants" ur
  SET "role" = u."role"
  FROM "users" u
  WHERE u."id" = ur."user_id"
    AND ur."role"::text IN ('platform_admin', 'org_owner', 'platform_support')
    AND u."role"::text NOT IN ('platform_admin', 'org_owner', 'platform_support');
  GET DIAGNOSTICS n_above_membership = ROW_COUNT;

  -- c)
  UPDATE "user_restaurants" ur
  SET "role" = u."role"
  FROM "users" u
  WHERE u."id" = ur."user_id"
    AND (
      (u."role"::text = 'restaurant_owner' AND ur."role"::text <> 'restaurant_owner')
      OR (u."role"::text = 'manager' AND ur."role"::text NOT IN ('restaurant_owner', 'manager'))
    );
  GET DIAGNOSTICS n_raised = ROW_COUNT;

  -- API keys keep exactly what they could read: restaurant profile with
  -- opening hours, and free slots (R9). They are now limited to their own
  -- restaurant; before, a key also reached every other restaurant its creator
  -- was a member of.
  UPDATE "api_keys"
  SET "scopes" = '["api.restaurants.read", "api.availability.read"]'::jsonb
  WHERE "scopes" = '[]'::jsonb AND "revoked_at" IS NULL;
  GET DIAGNOSTICS n_keys = ROW_COUNT;

  -- OAuth grants are bound to the restaurant the old code picked for them:
  -- the user's first membership, now with a fixed order (oldest first).
  UPDATE "oauth_tokens" t
  SET "restaurant_id" = (
    SELECT ur."restaurant_id"
    FROM "user_restaurants" ur
    WHERE ur."user_id" = t."user_id"
    ORDER BY ur."created_at", ur."restaurant_id"
    LIMIT 1
  )
  WHERE t."client_id" <> 'staff-app'
    AND t."restaurant_id" IS NULL
    AND t."revoked_at" IS NULL
    AND EXISTS (SELECT 1 FROM "user_restaurants" ur WHERE ur."user_id" = t."user_id");
  GET DIAGNOSTICS n_tokens_bound = ROW_COUNT;

  -- Scopes were never checked, so a grant without one reached the three read
  -- calls of /api/v1. It keeps them as the "restaurants" scope.
  UPDATE "oauth_tokens"
  SET "scope" = 'restaurants'
  WHERE "client_id" <> 'staff-app'
    AND "revoked_at" IS NULL
    AND coalesce(btrim("scope"), '') = '';
  GET DIAGNOSTICS n_tokens_scoped = ROW_COUNT;

  -- A staff-app session only counts while its person is a member of the
  -- device's restaurant (R8). Sessions of people who were removed earlier, and
  -- old sessions without a device, end here.
  UPDATE "oauth_tokens" t
  SET "revoked_at" = now()
  WHERE t."client_id" = 'staff-app'
    AND t."revoked_at" IS NULL
    AND (
      t."device_id" IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM "staff_devices" d
        JOIN "user_restaurants" ur
          ON ur."user_id" = d."user_id" AND ur."restaurant_id" = d."restaurant_id"
        WHERE d."id" = t."device_id"
      )
    );
  GET DIAGNOSTICS n_staff_tokens = ROW_COUNT;

  RAISE NOTICE 'roles cut-over: % memberships of platform/organisation accounts set to restaurant_owner, % memberships with a platform role reset to the account role, % memberships raised to the account role, % api keys scoped, % oauth tokens bound to a restaurant, % oauth tokens given the restaurants scope, % staff sessions without a membership ended',
    n_above_account, n_above_membership, n_raised, n_keys, n_tokens_bound, n_tokens_scoped, n_staff_tokens;
END $$;

-- A membership never carries a role above the restaurant (R2).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_restaurants_role_restaurant_level'
      AND conrelid = '"user_restaurants"'::regclass
  ) THEN
    ALTER TABLE "user_restaurants"
      ADD CONSTRAINT "user_restaurants_role_restaurant_level"
      CHECK ("role"::text NOT IN ('platform_admin', 'org_owner', 'platform_support'));
  END IF;
END $$;
