-- Resources / Activities (Billard, Dart, etc.)
-- Standalone bookable items that live alongside table reservations.

DO $$ BEGIN
  CREATE TYPE "resource_price_mode" AS ENUM ('free', 'per_hour', 'per_booking', 'per_person');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "resource_booking_status" AS ENUM ('pending', 'confirmed', 'cancelled', 'completed', 'no_show');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "resource_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "slug" varchar(80) NOT NULL,
  "description" text DEFAULT '',
  "icon" varchar(40) DEFAULT 'Gamepad2',
  "sort_order" smallint DEFAULT 0 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "resource_categories_restaurant_slug_idx" ON "resource_categories" ("restaurant_id", "slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_categories_restaurant_idx" ON "resource_categories" ("restaurant_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "category_id" uuid REFERENCES "resource_categories"("id") ON DELETE SET NULL,
  "name" varchar(120) NOT NULL,
  "description" text DEFAULT '',
  "image_url" text,
  "max_party_size" smallint DEFAULT 4 NOT NULL,
  "min_duration_minutes" smallint DEFAULT 60 NOT NULL,
  "max_duration_minutes" smallint DEFAULT 180 NOT NULL,
  "slot_interval_minutes" smallint DEFAULT 30 NOT NULL,
  "min_advance_hours" smallint DEFAULT 0 NOT NULL,
  "max_advance_days" smallint DEFAULT 60 NOT NULL,
  "buffer_minutes" smallint DEFAULT 0 NOT NULL,
  "price_mode" "resource_price_mode" DEFAULT 'free' NOT NULL,
  "price_cents" integer DEFAULT 0 NOT NULL,
  "tax_rate" smallint DEFAULT 19 NOT NULL,
  "cancellation_hours" smallint DEFAULT 24 NOT NULL,
  "confirmation_mode" "confirmation_mode" DEFAULT 'instant' NOT NULL,
  "is_online_bookable" boolean DEFAULT true NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "use_restaurant_hours" boolean DEFAULT true NOT NULL,
  "sort_order" smallint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resources_restaurant_idx" ON "resources" ("restaurant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resources_category_idx" ON "resources" ("category_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_opening_hours" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "resource_id" uuid NOT NULL REFERENCES "resources"("id") ON DELETE CASCADE,
  "day_of_week" smallint NOT NULL,
  "start_time" time NOT NULL,
  "end_time" varchar(5) NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_opening_hours_resource_day_idx" ON "resource_opening_hours" ("resource_id", "day_of_week");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_blocks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "resource_id" uuid NOT NULL REFERENCES "resources"("id") ON DELETE CASCADE,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "reason" varchar(200),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_blocks_resource_starts_idx" ON "resource_blocks" ("resource_id", "starts_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "resource_id" uuid NOT NULL REFERENCES "resources"("id") ON DELETE CASCADE,
  "guest_id" uuid NOT NULL REFERENCES "guests"("id") ON DELETE CASCADE,
  "linked_reservation_id" uuid REFERENCES "reservations"("id") ON DELETE SET NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "party_size" smallint DEFAULT 1 NOT NULL,
  "status" "resource_booking_status" DEFAULT 'pending' NOT NULL,
  "price_cents" integer DEFAULT 0 NOT NULL,
  "notes" text,
  "source" "booking_source" DEFAULT 'online' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_bookings_restaurant_starts_idx" ON "resource_bookings" ("restaurant_id", "starts_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_bookings_resource_starts_idx" ON "resource_bookings" ("resource_id", "starts_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_bookings_guest_idx" ON "resource_bookings" ("guest_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_bookings_status_idx" ON "resource_bookings" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_booking_manage_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "resource_bookings"("id") ON DELETE CASCADE,
  "token" varchar(255) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "resource_booking_manage_tokens_token_idx" ON "resource_booking_manage_tokens" ("token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_booking_manage_tokens_booking_idx" ON "resource_booking_manage_tokens" ("booking_id");
