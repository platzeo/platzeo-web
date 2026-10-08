-- Who owns an organisation (decision B18), data step. Idempotent: a second
-- run finds nothing left to change.
--
-- From now on the person who signs up gets the account role org_owner and
-- with it the way to add the restaurants the plan includes. Accounts that
-- signed up before are restaurant owners by membership only, so nobody could
-- ever add a second restaurant or see the overview of the organisation.
--
-- In every organisation that has exactly one restaurant and no organisation
-- owner, the owners of that restaurant (membership role restaurant_owner,
-- no custom role) become organisation owners of it: account role org_owner,
-- users.org_id set. They already hold every right in the only restaurant of
-- the organisation, so nobody gains access to anything.
--
-- Left alone on purpose:
--   - accounts with a platform role (platform_admin, platform_support);
--   - accounts that already own another organisation;
--   - organisations with several restaurants and no organisation owner: who
--     of the restaurant owners should own the whole is not for a migration
--     to decide. The platform's organisation page lists them as
--     "Kein Organisationsinhaber" and lets a platform admin assign one.
--
-- A person who owns the single restaurant of two such organisations becomes
-- the owner of the one they joined first; users.org_id holds one value.
-- Memberships and session versions are not touched: nobody is signed out.

DO $$
DECLARE
  n_users integer;
  n_orgs integer;
  n_left integer;
BEGIN
  WITH single AS (
    SELECT o."id" AS org_id, (array_agg(r."id"))[1] AS restaurant_id
    FROM "organisations" o
    JOIN "restaurants" r ON r."org_id" = o."id"
    WHERE NOT EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."org_id" = o."id" AND u."role"::text = 'org_owner'
    )
    GROUP BY o."id"
    HAVING count(*) = 1
  ),
  candidates AS (
    SELECT DISTINCT ON (ur."user_id") ur."user_id", s.org_id
    FROM single s
    JOIN "user_restaurants" ur ON ur."restaurant_id" = s.restaurant_id
    JOIN "users" u ON u."id" = ur."user_id"
    WHERE ur."role"::text = 'restaurant_owner'
      AND ur."custom_role_id" IS NULL
      AND u."role"::text NOT IN ('platform_admin', 'platform_support')
      -- An organisation owner without an organisation gets this one; one
      -- who owns another organisation stays there.
      AND (u."role"::text <> 'org_owner' OR u."org_id" IS NULL)
    ORDER BY ur."user_id", ur."created_at", ur."restaurant_id"
  ),
  changed AS (
    UPDATE "users" u
    SET "role" = 'org_owner', "org_id" = c.org_id, "updated_at" = now()
    FROM candidates c
    WHERE u."id" = c."user_id"
    RETURNING u."org_id"
  )
  SELECT count(*), count(DISTINCT "org_id") INTO n_users, n_orgs FROM changed;

  SELECT count(*) INTO n_left
  FROM "organisations" o
  WHERE EXISTS (SELECT 1 FROM "restaurants" r WHERE r."org_id" = o."id")
    AND NOT EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."org_id" = o."id" AND u."role"::text = 'org_owner'
    );

  RAISE NOTICE '0054_organisation_owners: % user(s) became organisation owner in % organisation(s); % organisation(s) with restaurants still have no organisation owner',
    n_users, n_orgs, n_left;
END $$;
