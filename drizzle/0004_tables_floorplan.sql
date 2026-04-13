CREATE TYPE "public"."table_shape" AS ENUM('rect', 'round');--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "pos_x" smallint;--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "pos_y" smallint;--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "rotation" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "shape" "table_shape" DEFAULT 'rect' NOT NULL;--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "combinable_with" jsonb DEFAULT '[]'::jsonb NOT NULL;
