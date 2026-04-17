-- Tag management: tags become first-class records (like areas).
-- Table.tags now stores an array of tag UUIDs (previously free-text strings).
-- Existing free-text tag values are discarded per product decision.

CREATE TABLE IF NOT EXISTS "tags" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "sort_order" smallint NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "tags_restaurant_idx" ON "tags" USING btree ("restaurant_id");

UPDATE "tables" SET "tags" = '[]'::jsonb;
