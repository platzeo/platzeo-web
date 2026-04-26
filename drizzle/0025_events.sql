CREATE TABLE IF NOT EXISTS "events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "title" varchar(200) NOT NULL,
  "slug" varchar(120) NOT NULL,
  "description" text DEFAULT '',
  "image_url" text,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "published" boolean DEFAULT false NOT NULL,
  "signup_enabled" boolean DEFAULT false NOT NULL,
  "signup_capacity" smallint,
  "signup_closes_at" timestamp with time zone,
  "signup_price_cents" integer,
  "block_enabled" boolean DEFAULT false NOT NULL,
  "block_whole_house" boolean DEFAULT false NOT NULL,
  "blocked_table_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_restaurant_starts_idx" ON "events" ("restaurant_id", "starts_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "events_restaurant_slug_idx" ON "events" ("restaurant_id", "slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_published_idx" ON "events" ("restaurant_id", "published");
--> statement-breakpoint
CREATE TYPE "event_signup_status" AS ENUM ('pending', 'confirmed', 'cancelled');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_signups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
  "guest_account_id" uuid REFERENCES "guest_accounts"("id") ON DELETE SET NULL,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL,
  "email" varchar(255) NOT NULL,
  "phone" varchar(50) DEFAULT '',
  "party_size" smallint DEFAULT 1 NOT NULL,
  "notes" text,
  "status" "event_signup_status" DEFAULT 'confirmed' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_signups_event_idx" ON "event_signups" ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_signups_email_idx" ON "event_signups" ("event_id", "email");
