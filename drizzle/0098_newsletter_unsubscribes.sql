-- connections.unsubscribes_checked_at: up to when a newsletter service was
-- asked who unsubscribed there (lib/integrations/unsubscribes.ts). NULL: never,
-- the next night asks for everybody.
--
-- Idempotent: safe to run more than once.

ALTER TABLE "connections" ADD COLUMN IF NOT EXISTS "unsubscribes_checked_at" timestamp with time zone;
