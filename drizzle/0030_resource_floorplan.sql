ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "pos_x" smallint;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "pos_y" smallint;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "rotation" smallint DEFAULT 0 NOT NULL;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "floor_shape" "table_shape" DEFAULT 'rect' NOT NULL;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "floor_width" smallint;
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "floor_height" smallint;
