-- shifts.end_time was created as a `time` column (0000) but the Drizzle schema
-- and app now store it as varchar(5) so overnight shifts can use extended hours
-- (e.g. "26:00" = 02:00 next day). PostgreSQL's `time` type rejects values past
-- 24:00, which 500s the PUT /api/admin/shifts when "+1 Tag" is enabled.
-- Convert the column to varchar(5), stripping seconds from any existing values.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'shifts'
      AND column_name = 'end_time'
      AND data_type = 'time without time zone'
  ) THEN
    ALTER TABLE "shifts"
      ALTER COLUMN "end_time" TYPE varchar(5)
      USING to_char("end_time", 'HH24:MI');
  END IF;
END $$;
