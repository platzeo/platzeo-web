-- Two people can change one reservation at the same time. So that neither
-- overwrites the other without knowing, every reservation counts its changes.
--
-- 1. reservations.revision: starts at 1, every update raises it by one.
-- 2. reservations.field_revisions: for each kind of data the revision that
--    changed it last, for example {"time": 4, "tables": 7}. A key that is
--    missing never changed since the reservation was made. The app compares
--    it with the revision a person saw to tell whether their change touches
--    what somebody else changed in the meantime (lib/reservation-change.ts).
--
-- A trigger keeps both. That way they also hold for changes the database
-- makes itself (a deleted table clears table_id) and while the previous
-- version of the app still runs next to the new one during a deploy.
--
-- Existing rows start at revision 1 without a rewrite of the table.
-- Idempotent: safe to run more than once.

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "field_revisions" jsonb DEFAULT '{}'::jsonb NOT NULL;

CREATE OR REPLACE FUNCTION "reservations_count_revision"() RETURNS trigger AS $$
DECLARE
  changed text[] := '{}';
BEGIN
  IF NEW.date IS DISTINCT FROM OLD.date THEN changed := changed || 'date'::text; END IF;
  IF NEW.time IS DISTINCT FROM OLD.time THEN changed := changed || 'time'::text; END IF;
  IF NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes THEN changed := changed || 'durationMinutes'::text; END IF;
  IF NEW.party_size IS DISTINCT FROM OLD.party_size THEN changed := changed || 'partySize'::text; END IF;
  IF NEW.table_id IS DISTINCT FROM OLD.table_id
     OR coalesce(NEW.combined_table_ids, '[]'::jsonb) IS DISTINCT FROM coalesce(OLD.combined_table_ids, '[]'::jsonb) THEN
    changed := changed || 'tables'::text;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'::text; END IF;
  IF NEW.notes IS DISTINCT FROM OLD.notes THEN changed := changed || 'notes'::text; END IF;
  IF NEW.occasion IS DISTINCT FROM OLD.occasion THEN changed := changed || 'occasion'::text; END IF;

  NEW.revision := OLD.revision + 1;
  NEW.field_revisions := OLD.field_revisions
    || coalesce((SELECT jsonb_object_agg(field, NEW.revision) FROM unnest(changed) AS field), '{}'::jsonb);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'reservations_revision' AND tgrelid = '"reservations"'::regclass
  ) THEN
    CREATE TRIGGER "reservations_revision"
      BEFORE UPDATE ON "reservations"
      FOR EACH ROW EXECUTE FUNCTION "reservations_count_revision"();
  END IF;
END $$;
