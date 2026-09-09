-- Moved from scripts/migrations/0001_end-time-to-varchar.sql (folder removed).
-- Prod recorded the old file under its old name, so this copy MUST be a no-op
-- there: it only converts shifts.end_time when the column is still `time`
-- (same guard as 0031). Values are truncated to HH:MM in the process.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'shifts'
      AND column_name = 'end_time'
      AND data_type = 'time without time zone'
  ) THEN
    ALTER TABLE "shifts"
      ALTER COLUMN "end_time" TYPE varchar(5)
      USING to_char("end_time", 'HH24:MI');
  END IF;
END $$;
