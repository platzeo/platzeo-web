-- OAuth: one code per consent form, and which install a connection is for
-- (findings V2M-O1, V2M-O3, FA-5).
--
-- `oauth_authorization_codes.consent_key` is the hash of the value the
-- consent form carries. A form that is posted twice (a double click with a
-- slow network) finds the row of its first post and answers with the same
-- code instead of writing a second one. The code row is no longer deleted
-- when the application exchanges it: it is marked `consumed_at`, so a post
-- of the same form after that can be told from a first post. Old rows are
-- pruned by the nightly job (lib/account-retention.ts).
--
-- `oauth_grants.redirect_uri` is the address the connection was made for.
-- Connecting the same site again ends the earlier connection of that exact
-- address; two WordPress installs below one host have different addresses
-- and keep one connection each. Grants made before this migration have no
-- value and are never replaced by a new one.
--
-- Adds two nullable columns and one index. No existing row is changed or
-- deleted. Idempotent: safe to run more than once.

ALTER TABLE "oauth_authorization_codes" ADD COLUMN IF NOT EXISTS "consent_key" varchar(64);

CREATE UNIQUE INDEX IF NOT EXISTS "oauth_authorization_codes_consent_key_idx"
  ON "oauth_authorization_codes" USING btree ("consent_key");

ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "redirect_uri" text;
