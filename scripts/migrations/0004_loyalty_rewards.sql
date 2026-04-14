-- Multiple rewards / tiers / coupons per loyalty program,
-- plus custom unit names ("Sterne" instead of "Punkte").

DO $$ BEGIN
  CREATE TYPE "loyalty_reward_kind" AS ENUM ('threshold', 'points_cost', 'coupon');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "loyalty_coupon_type" AS ENUM ('percent', 'fixed_cents', 'free_item', 'custom');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Custom unit naming on the program
ALTER TABLE "loyalty_programs"
  ADD COLUMN IF NOT EXISTS "unit_name_singular" varchar(40),
  ADD COLUMN IF NOT EXISTS "unit_name_plural" varchar(40);

CREATE TABLE IF NOT EXISTS "loyalty_rewards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid NOT NULL REFERENCES "loyalty_programs"("id") ON DELETE CASCADE,
  "title" varchar(200) NOT NULL,
  "description" text,
  "kind" "loyalty_reward_kind" NOT NULL DEFAULT 'points_cost',
  "cost" integer NOT NULL DEFAULT 0,
  "coupon_code" varchar(32),
  "coupon_type" "loyalty_coupon_type",
  "coupon_value" integer NOT NULL DEFAULT 0,
  "max_redemptions" integer,
  "max_per_card" smallint NOT NULL DEFAULT 1,
  "valid_from" timestamp with time zone,
  "valid_until" timestamp with time zone,
  "active" boolean NOT NULL DEFAULT true,
  "sort_order" smallint NOT NULL DEFAULT 0,
  "image_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "loyalty_rewards_program_idx" ON "loyalty_rewards" USING btree ("program_id");
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_rewards_program_coupon_idx"
  ON "loyalty_rewards" USING btree ("program_id", "coupon_code")
  WHERE "coupon_code" IS NOT NULL;
