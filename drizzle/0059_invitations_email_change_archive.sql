-- Three things that need a place to wait for a person's answer.
--
-- 1. team_invitations: adding somebody to a restaurant's team is an
--    invitation the person accepts or declines. Until then there is no
--    membership and, for an address without an account, no account either.
--    Before this an address that already had an account was attached at
--    once, which told the inviter that the address is registered and gave a
--    stranger's account a membership it never asked for.
-- 2. email_change_requests: a new login address takes effect only after the
--    link sent to it was opened. The old address is told and can object.
-- 3. restaurants.archived_at / status_before_archive: when a restaurant was
--    archived (status 'archived', added in 0058) and the status it goes back
--    to when it is restored.
--
-- Idempotent: safe to run more than once.

-- ── 1. Team invitations ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "team_invitations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  -- Lower case, as typed by the inviter. Compared with users.email on accept.
  "email" varchar(255) NOT NULL,
  -- Name for the greeting, and for the account when the person has none yet.
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL,
  -- The role the membership gets, exactly like user_restaurants: a built-in
  -- role, or the fallback role next to a custom role.
  "role" "user_role" DEFAULT 'host' NOT NULL,
  "custom_role_id" uuid REFERENCES "custom_roles"("id") ON DELETE SET NULL,
  -- SHA-256 of the token in the mail. The token itself is never stored.
  "token" varchar(255) NOT NULL,
  -- pending | accepted | declined | withdrawn. "Expired" is pending past
  -- expires_at.
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "invited_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "accepted_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL,
  "responded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "team_invitations"
    ADD CONSTRAINT "team_invitations_status_check"
    CHECK ("status" IN ('pending', 'accepted', 'declined', 'withdrawn'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "team_invitations_token_idx"
  ON "team_invitations" USING btree ("token");
-- One open invitation per address and restaurant.
CREATE UNIQUE INDEX IF NOT EXISTS "team_invitations_open_idx"
  ON "team_invitations" USING btree ("restaurant_id", "email")
  WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "team_invitations_restaurant_idx"
  ON "team_invitations" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "team_invitations_custom_role_idx"
  ON "team_invitations" USING btree ("custom_role_id");
CREATE INDEX IF NOT EXISTS "team_invitations_invited_by_idx"
  ON "team_invitations" USING btree ("invited_by");
CREATE INDEX IF NOT EXISTS "team_invitations_accepted_user_idx"
  ON "team_invitations" USING btree ("accepted_user_id");

-- ── 2. Changing the login address ──────────────────────────────────

CREATE TABLE IF NOT EXISTS "email_change_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "old_email" varchar(255) NOT NULL,
  "new_email" varchar(255) NOT NULL,
  -- SHA-256 of the link sent to the new address.
  "confirm_token" varchar(255) NOT NULL,
  -- SHA-256 of the link sent to the old address ("that was not me").
  "objection_token" varchar(255) NOT NULL,
  -- pending | confirmed | cancelled | reverted
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "objection_expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone
);

DO $$ BEGIN
  ALTER TABLE "email_change_requests"
    ADD CONSTRAINT "email_change_requests_status_check"
    CHECK ("status" IN ('pending', 'confirmed', 'cancelled', 'reverted'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "email_change_requests_confirm_idx"
  ON "email_change_requests" USING btree ("confirm_token");
CREATE UNIQUE INDEX IF NOT EXISTS "email_change_requests_objection_idx"
  ON "email_change_requests" USING btree ("objection_token");
-- One change waiting per account.
CREATE UNIQUE INDEX IF NOT EXISTS "email_change_requests_open_idx"
  ON "email_change_requests" USING btree ("user_id")
  WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "email_change_requests_user_idx"
  ON "email_change_requests" USING btree ("user_id");

-- ── 3. Archived restaurants ────────────────────────────────────────

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "status_before_archive" varchar(20);
