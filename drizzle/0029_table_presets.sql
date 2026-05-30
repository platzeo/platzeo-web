ALTER TABLE "restaurants" ADD COLUMN "table_presets" jsonb DEFAULT '[]'::jsonb NOT NULL;
