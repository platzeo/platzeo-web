-- Three columns nothing reads or writes any more. Not before the version
-- without them is live: the one before names them in every query (see 0071).
--
-- shifts.capacity: a number nothing ever read, the limit is guests_per_start.
-- restaurants.capacity_unit: the same, with its type.
-- restaurants.custom_domain: the names moved to custom_domains (0083).
--
-- Idempotent: safe to run more than once.

DO $$ BEGIN
  -- Nested: in one condition the second half would be read without the column.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'restaurants' AND column_name = 'custom_domain') THEN
    IF EXISTS (SELECT 1 FROM "restaurants" WHERE "custom_domain" IS NOT NULL) THEN
      RAISE EXCEPTION 'restaurants.custom_domain still holds a name: move it to custom_domains first';
    END IF;
  END IF;
END $$;

ALTER TABLE "shifts" DROP COLUMN IF EXISTS "capacity";
ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "capacity_unit";
ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "custom_domain";
DROP TYPE IF EXISTS "capacity_unit";
