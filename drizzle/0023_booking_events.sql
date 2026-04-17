DO $$ BEGIN
  CREATE TYPE "booking_event_type" AS ENUM (
    'view',
    'party_size_selected',
    'date_selected',
    'time_selected',
    'step_changed',
    'submit_started',
    'submit_succeeded',
    'submit_failed'
  );
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "booking_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "session_id" varchar(64) NOT NULL,
  "event" "booking_event_type" NOT NULL,
  "booking_date" date,
  "booking_time" time,
  "party_size" smallint,
  "step" varchar(32),
  "meta" jsonb,
  "referrer" text,
  "user_agent" varchar(255),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "booking_events_restaurant_created_idx"
  ON "booking_events" USING btree ("restaurant_id", "created_at");
CREATE INDEX IF NOT EXISTS "booking_events_restaurant_event_idx"
  ON "booking_events" USING btree ("restaurant_id", "event");
CREATE INDEX IF NOT EXISTS "booking_events_session_idx"
  ON "booking_events" USING btree ("session_id");
