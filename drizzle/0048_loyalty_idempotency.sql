-- Idempotency keys of loyalty balance writes (stamp, points, redeem).
--
-- Until now the keys lived in the memory of one process: a retry after a
-- restart, or one that reached a second process, wrote twice. A row here is
-- claimed before the write and holds the answer afterwards, so a retry with
-- the same key gets the first answer from any process.
--
-- Rows are only needed for the time a client may retry. The nightly cron
-- (/api/cron/reminders) deletes rows older than a day.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "loyalty_idempotency_keys" (
  "card_id" uuid NOT NULL REFERENCES "loyalty_cards"("id") ON DELETE CASCADE,
  "key" varchar(255) NOT NULL,
  "response" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone,
  CONSTRAINT "loyalty_idempotency_keys_pk" PRIMARY KEY ("card_id", "key")
);

CREATE INDEX IF NOT EXISTS "loyalty_idempotency_keys_created_idx"
  ON "loyalty_idempotency_keys" ("created_at");
