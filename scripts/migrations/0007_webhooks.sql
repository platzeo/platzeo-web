-- Custom webhooks per restaurant.
-- Restaurants can subscribe to events (reservations, guests, loyalty) and
-- have Platzeo POST event payloads to their own URLs. Each delivery is logged.

CREATE TABLE IF NOT EXISTS "webhooks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "url" text NOT NULL,
  "secret" varchar(64) NOT NULL,
  "events" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "active" boolean NOT NULL DEFAULT true,
  "description" text,
  "headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "method" varchar(10) NOT NULL DEFAULT 'POST',
  "payload_template" varchar(20) NOT NULL DEFAULT 'standard',
  "retry_enabled" boolean NOT NULL DEFAULT true,
  "max_retries" smallint NOT NULL DEFAULT 3,
  "timeout_ms" smallint NOT NULL DEFAULT 10000,
  "content_type" varchar(50) NOT NULL DEFAULT 'application/json',
  "last_triggered_at" timestamptz,
  "last_status_code" smallint,
  "last_error" text,
  "success_count" integer NOT NULL DEFAULT 0,
  "failure_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "webhooks_restaurant_idx" ON "webhooks" ("restaurant_id");

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "webhook_id" uuid NOT NULL REFERENCES "webhooks"("id") ON DELETE CASCADE,
  "event" varchar(80) NOT NULL,
  "status_code" smallint,
  "success" boolean NOT NULL DEFAULT false,
  "attempt" smallint NOT NULL DEFAULT 1,
  "duration_ms" integer,
  "request_body" text,
  "response_body" text,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "webhook_deliveries_webhook_idx"
  ON "webhook_deliveries" ("webhook_id", "created_at");
