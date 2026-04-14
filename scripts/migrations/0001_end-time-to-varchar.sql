-- Truncate existing time values to HH:MM before changing column type
UPDATE shifts SET end_time = LEFT(end_time::text, 5);
UPDATE shifts SET start_time = LEFT(start_time::text, 5);

-- Change column types
ALTER TABLE shifts ALTER COLUMN end_time TYPE varchar(5) USING end_time::text;
