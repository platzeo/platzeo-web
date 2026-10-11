-- The MCP server: AI assistants (Claude, ChatGPT and other MCP clients)
-- connect to a restaurant through the existing OAuth server.
--
-- `oauth_clients.dynamic` marks a client that registered itself
-- (RFC 7591, POST /api/oauth/register). MCP clients do that instead of
-- being registered by us. Such clients may use their own app schemes as
-- redirect URIs, and the nightly job removes the ones that never connected.
--
-- `resource` on codes, grants and tokens is the server the tokens are for
-- (RFC 8707). The MCP endpoint only accepts tokens issued for it. Rows
-- without a value are the public API's, as before.
--
-- `restaurants.setup_method` is the answer to "how do you want to set up?"
-- in the first-steps guide: "self" or "assistant". Empty until chosen.
--
-- Adds nullable columns and one with a default. No existing row changes
-- meaning. Idempotent: safe to run more than once.

ALTER TABLE "oauth_clients" ADD COLUMN IF NOT EXISTS "dynamic" boolean DEFAULT false NOT NULL;

ALTER TABLE "oauth_authorization_codes" ADD COLUMN IF NOT EXISTS "resource" text;

ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "resource" text;

ALTER TABLE "oauth_tokens" ADD COLUMN IF NOT EXISTS "resource" text;

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "setup_method" varchar(20);
