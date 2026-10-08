-- Audit log and realtime events: the two tables the event pipeline
-- (lib/events) writes for every change staff, a guest or the system makes.
-- Every statement is idempotent.

-- 1. Audit log. Append-only: the app has no update or delete route, the
--    trigger below refuses UPDATE, and rows only leave through the retention
--    job (lib/events/retention.ts).
--    No foreign keys on purpose: an entry must survive the restaurant, the
--    person or the device it names. The display name of the actor is frozen
--    at write time for the same reason.
CREATE TABLE IF NOT EXISTS "audit_log" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "restaurant_id" uuid,
  "organisation_id" uuid,
  "area" varchar(32) NOT NULL,
  "action" varchar(64) NOT NULL,
  "actor_kind" varchar(16) NOT NULL,
  "actor_id" varchar(64),
  "actor_user_id" uuid,
  "actor_name" varchar(200) NOT NULL,
  "actor_via" varchar(16),
  "entity_type" varchar(32),
  "entity_id" varchar(64),
  "entity_label" varchar(200),
  "summary" text NOT NULL,
  "changes" jsonb,
  "meta" jsonb
);
CREATE INDEX IF NOT EXISTS "audit_log_restaurant_time_idx"
  ON "audit_log" USING btree ("restaurant_id", "created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_log_restaurant_area_time_idx"
  ON "audit_log" USING btree ("restaurant_id", "area", "created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_log_organisation_time_idx"
  ON "audit_log" USING btree ("organisation_id", "created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_log_time_idx"
  ON "audit_log" USING btree ("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_log_actor_user_time_idx"
  ON "audit_log" USING btree ("actor_user_id", "created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_log_entity_idx"
  ON "audit_log" USING btree ("entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "audit_log_area_time_idx"
  ON "audit_log" USING btree ("area", "created_at");

CREATE OR REPLACE FUNCTION "audit_log_refuse_update"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'audit_log_no_update' AND tgrelid = '"audit_log"'::regclass
  ) THEN
    CREATE TRIGGER "audit_log_no_update"
      BEFORE UPDATE ON "audit_log"
      FOR EACH ROW EXECUTE FUNCTION "audit_log_refuse_update"();
  END IF;
END $$;

-- 2. Realtime events: what the event stream (GET /api/admin/stream) sends.
--    A row carries ids and a type, never personal data. The id is the SSE
--    event id; a client that reconnects with Last-Event-ID is told whether
--    newer rows exist. Rows are pruned after a day.
CREATE TABLE IF NOT EXISTS "realtime_events" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "topic" varchar(32) NOT NULL,
  "action" varchar(64) NOT NULL,
  "entity_id" varchar(64),
  "entity_date" varchar(10),
  "permission" varchar(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "realtime_events_restaurant_idx"
  ON "realtime_events" USING btree ("restaurant_id", "id");
CREATE INDEX IF NOT EXISTS "realtime_events_created_idx"
  ON "realtime_events" USING btree ("created_at");
