CREATE TYPE "public"."table_size" AS ENUM('sm', 'md', 'lg');--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "size" "table_size" DEFAULT 'md' NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "floor_plan_elements" jsonb DEFAULT '[]'::jsonb NOT NULL;
