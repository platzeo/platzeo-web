-- Moved from scripts/migrations/0009_tags.sql (folder removed).
-- Tag management: tags become first-class records (like areas) and
-- tables.tags stores an array of tag UUIDs instead of free-text strings.
--
-- Prod recorded the old file under its old bare name, so this copy MUST be
-- a no-op there: everything (including the tables.tags reset, which would
-- otherwise wipe live tag assignments) only runs when the tags table does
-- not exist yet, i.e. on a fresh database.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'tags'
  ) THEN
    CREATE TABLE "tags" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
      "name" varchar(100) NOT NULL,
      "sort_order" smallint NOT NULL DEFAULT 0,
      "created_at" timestamp with time zone NOT NULL DEFAULT now()
    );
    CREATE INDEX "tags_restaurant_idx" ON "tags" USING btree ("restaurant_id");
    -- Existing free-text tag values are discarded per product decision.
    UPDATE "tables" SET "tags" = '[]'::jsonb;
  END IF;
END $$;
