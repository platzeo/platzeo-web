ALTER TABLE "restaurants" ADD COLUMN "table_warning_minutes" smallint NOT NULL DEFAULT 30;
ALTER TABLE "reservations" ADD COLUMN "combined_table_ids" jsonb DEFAULT '[]'::jsonb;
