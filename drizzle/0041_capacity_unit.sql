-- restaurants.capacity_unit ("covers" | "tables") is declared in
-- lib/db/schema.ts and read by every query that selects a restaurant row, but
-- no migration ever created it: it only exists where `db:push` once ran. On a
-- database built from the migrations alone, every restaurant query failed.
-- Idempotent, so it is a no-op where the column is already there.
DO $$ BEGIN
  CREATE TYPE "capacity_unit" AS ENUM ('covers', 'tables');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "restaurants"
  ADD COLUMN IF NOT EXISTS "capacity_unit" "capacity_unit" NOT NULL DEFAULT 'covers';
