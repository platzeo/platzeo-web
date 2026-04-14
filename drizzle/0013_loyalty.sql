-- Loyalty program + guest-accounts schema
-- See PLAN_loyalty_program.md

DO $$ BEGIN
  CREATE TYPE "loyalty_mode" AS ENUM ('stamp', 'points');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "loyalty_card_status" AS ENUM ('active', 'blocked', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "loyalty_tx_type" AS ENUM ('earn', 'redeem', 'adjust', 'expire');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Guest Accounts ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "guest_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(255) NOT NULL,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL,
  "phone" varchar(50) DEFAULT '',
  "password_hash" text,
  "email_verified_at" timestamp with time zone,
  "locale" varchar(8) DEFAULT 'de',
  "last_login_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "guest_accounts_email_idx" ON "guest_accounts" USING btree ("email");

CREATE TABLE IF NOT EXISTS "guest_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "guest_accounts"("id") ON DELETE CASCADE,
  "token" varchar(128) NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "user_agent" varchar(255),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "guest_sessions_token_idx" ON "guest_sessions" USING btree ("token");
CREATE INDEX IF NOT EXISTS "guest_sessions_account_idx" ON "guest_sessions" USING btree ("account_id");

CREATE TABLE IF NOT EXISTS "guest_auth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "guest_accounts"("id") ON DELETE CASCADE,
  "token" varchar(128) NOT NULL,
  "purpose" varchar(32) NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "guest_auth_tokens_token_idx" ON "guest_auth_tokens" USING btree ("token");
CREATE INDEX IF NOT EXISTS "guest_auth_tokens_account_idx" ON "guest_auth_tokens" USING btree ("account_id");

-- Link existing per-restaurant guest rows to a global guest account
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "account_id" uuid REFERENCES "guest_accounts"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "guests_account_idx" ON "guests" USING btree ("account_id");

-- ─── Loyalty Programs ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "loyalty_programs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "slug" varchar(8) NOT NULL,
  "active" boolean NOT NULL DEFAULT false,
  "mode" "loyalty_mode" NOT NULL DEFAULT 'stamp',
  "stamps_required" smallint NOT NULL DEFAULT 10,
  "points_per_visit" integer NOT NULL DEFAULT 1,
  "reward_title" varchar(200) NOT NULL DEFAULT '',
  "reward_description" text,
  "terms" text,
  "expiry_months" smallint,
  "primary_color" varchar(7),
  "logo_url" text,
  "hero_url" text,
  "google_class_id" varchar(200),
  "google_class_published_at" timestamp with time zone,
  "card_sequence" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_programs_restaurant_idx" ON "loyalty_programs" USING btree ("restaurant_id");
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_programs_slug_idx" ON "loyalty_programs" USING btree ("slug");

-- ─── Loyalty Cards ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "loyalty_cards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid NOT NULL REFERENCES "loyalty_programs"("id") ON DELETE CASCADE,
  "guest_id" uuid NOT NULL REFERENCES "guests"("id") ON DELETE CASCADE,
  "account_id" uuid REFERENCES "guest_accounts"("id") ON DELETE SET NULL,
  "card_number" varchar(24) NOT NULL,
  "qr_token" varchar(64) NOT NULL,
  "stamp_count" smallint NOT NULL DEFAULT 0,
  "points_balance" integer NOT NULL DEFAULT 0,
  "redeemed_count" smallint NOT NULL DEFAULT 0,
  "status" "loyalty_card_status" NOT NULL DEFAULT 'active',
  "apple_serial_number" varchar(64),
  "google_object_id" varchar(200),
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_cards_qr_token_idx" ON "loyalty_cards" USING btree ("qr_token");
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_cards_card_number_idx" ON "loyalty_cards" USING btree ("card_number");
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_cards_program_guest_idx" ON "loyalty_cards" USING btree ("program_id", "guest_id");
CREATE INDEX IF NOT EXISTS "loyalty_cards_account_idx" ON "loyalty_cards" USING btree ("account_id");
CREATE INDEX IF NOT EXISTS "loyalty_cards_program_idx" ON "loyalty_cards" USING btree ("program_id");

-- ─── Loyalty Transactions ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "loyalty_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "card_id" uuid NOT NULL REFERENCES "loyalty_cards"("id") ON DELETE CASCADE,
  "reservation_id" uuid REFERENCES "reservations"("id") ON DELETE SET NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "type" "loyalty_tx_type" NOT NULL,
  "delta" integer NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "loyalty_transactions_card_idx" ON "loyalty_transactions" USING btree ("card_id");
CREATE INDEX IF NOT EXISTS "loyalty_transactions_reservation_idx" ON "loyalty_transactions" USING btree ("reservation_id");
