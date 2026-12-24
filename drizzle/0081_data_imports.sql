-- Import of guests and coming reservations from another system
-- (lib/import/job.ts).
--
-- data_imports: one row per uploaded file: what its columns mean, how far
-- the job is, and what it did, in numbers. The file itself is in the row
-- only until the import is through (or a day, when nobody goes on with it).
--
-- data_import_changes: what an import created or filled in, so it can be
-- undone for seven days. Ids, field names and hashes, no guest data. The
-- nightly job deletes them afterwards.
--
-- Only new tables. Idempotent.

CREATE TABLE IF NOT EXISTS "data_imports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "kind" varchar(16) NOT NULL,
  "status" varchar(16) DEFAULT 'uploaded' NOT NULL,
  "file" bytea,
  "file_name" varchar(200) NOT NULL,
  "mapping" jsonb DEFAULT '[]' NOT NULL,
  "date_order" varchar(3),
  "total" integer DEFAULT 0 NOT NULL,
  "done" integer DEFAULT 0 NOT NULL,
  "result" jsonb DEFAULT '{}' NOT NULL,
  "heartbeat_at" timestamp with time zone,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "data_imports_restaurant_idx" ON "data_imports" USING btree ("restaurant_id", "created_at");
-- One import per restaurant at a time.
CREATE UNIQUE INDEX IF NOT EXISTS "data_imports_running_idx" ON "data_imports" USING btree ("restaurant_id")
  WHERE "status" IN ('running', 'undoing');

CREATE TABLE IF NOT EXISTS "data_import_changes" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "import_id" uuid NOT NULL REFERENCES "data_imports"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "entity_id" uuid NOT NULL,
  "detail" jsonb DEFAULT '{}' NOT NULL
);

CREATE INDEX IF NOT EXISTS "data_import_changes_import_idx" ON "data_import_changes" USING btree ("import_id", "id");
