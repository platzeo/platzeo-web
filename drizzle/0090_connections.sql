-- What a restaurant is connected with, beyond webhooks and team channels
-- (lib/integrations/connections.ts): a newsletter service, and the statistics
-- of its booking page.
--
-- 1. connections: one row per service and restaurant. secret holds the key
--    the restaurant entered, sealed (lib/integrations/sealed.ts); the
--    statistics services have none. settings: the chosen list, or the ids
--    the booking page needs. One newsletter service per restaurant.
-- 2. newsletter_contacts: what is wanted for one address at the connected
--    newsletter service ("on", "off", or "erased" with the guest), and
--    whether the service knows it yet. It is the queue and the record in
--    one, so a withdrawal always wins over a sign-up that still waits.
--    Rows of guests who were taken off go as soon as the service knows.
--
-- Only new tables. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "secret" text,
  "settings" jsonb DEFAULT '{}' NOT NULL,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "connections_kind_idx" ON "connections" USING btree ("restaurant_id", "kind");
CREATE UNIQUE INDEX IF NOT EXISTS "connections_newsletter_idx" ON "connections" USING btree ("restaurant_id")
  WHERE "kind" IN ('brevo', 'mailchimp', 'cleverreach');

CREATE TABLE IF NOT EXISTS "newsletter_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "connection_id" uuid NOT NULL REFERENCES "connections"("id") ON DELETE CASCADE,
  "guest_id" uuid REFERENCES "guests"("id") ON DELETE SET NULL,
  "email" varchar(255) NOT NULL,
  "first_name" varchar(100) DEFAULT '' NOT NULL,
  "last_name" varchar(100) DEFAULT '' NOT NULL,
  "wanted" varchar(8) NOT NULL,
  "status" varchar(8) DEFAULT 'pending' NOT NULL,
  "list_id" varchar(64),
  "version" integer DEFAULT 1 NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "leased_until" timestamp with time zone,
  "wanted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error" text,
  CONSTRAINT "newsletter_contacts_wanted" CHECK ("wanted" IN ('on', 'off', 'erased')),
  CONSTRAINT "newsletter_contacts_status" CHECK ("status" IN ('pending', 'done', 'failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "newsletter_contacts_email_idx" ON "newsletter_contacts" USING btree ("connection_id", "email");
CREATE INDEX IF NOT EXISTS "newsletter_contacts_guest_idx" ON "newsletter_contacts" USING btree ("guest_id");
CREATE INDEX IF NOT EXISTS "newsletter_contacts_due_idx" ON "newsletter_contacts" USING btree ("next_attempt_at")
  WHERE "status" = 'pending';
