-- Webhook payloads, version 2 (findings MA-07, MA-15, LF-03).
--
-- Until now the `data` of a webhook was whole database rows: a loyalty
-- card's QR token (the secret staff scan to stamp and redeem), its wallet
-- ids and admin notes, a guest's internal notes, no-show count and account
-- id, internal columns of a reservation. The same bodies were stored in the
-- delivery log, readable for everybody who may look at webhooks, and a
-- receiver that echoes its input put them into the stored answers as well.
--
-- New deliveries are built field by field (lib/webhook-payloads.ts). This
-- migration takes the removed fields out of what is already stored, and
-- gives the log a column for "sent by the test button" (the mark used to be
-- the text "[TEST]" in `error`).
--
-- Every statement is idempotent.

-- 1. Test deliveries.
ALTER TABLE "webhook_deliveries" ADD COLUMN IF NOT EXISTS "test" boolean DEFAULT false NOT NULL;

UPDATE "webhook_deliveries"
SET "test" = true,
    "error" = NULLIF(btrim(substr("error", 7)), 'OK')
WHERE "error" LIKE '[TEST]%';

-- 2. The removed fields. A body is either the standard format (the rows
--    under "data") or the raw one (the rows at the top).
CREATE OR REPLACE FUNCTION pg_temp.platzeo_try_jsonb(value text) RETURNS jsonb
LANGUAGE plpgsql AS $f$
BEGIN
  RETURN value::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.platzeo_strip_webhook_v1(j jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $f$
  SELECT j
    #- '{data,card,qrToken}' #- '{data,card,appleSerialNumber}' #- '{data,card,googleObjectId}'
    #- '{data,card,adminNotes}' #- '{data,card,accountId}'
    #- '{data,guest,notes}' #- '{data,guest,noShowCount}' #- '{data,guest,accountId}' #- '{data,guest,restaurantId}'
    #- '{data,reservation,restaurantId}' #- '{data,reservation,reminderSentAt}'
    #- '{card,qrToken}' #- '{card,appleSerialNumber}' #- '{card,googleObjectId}'
    #- '{card,adminNotes}' #- '{card,accountId}'
    #- '{guest,notes}' #- '{guest,noShowCount}' #- '{guest,accountId}' #- '{guest,restaurantId}'
    #- '{reservation,restaurantId}' #- '{reservation,reminderSentAt}'
$f$;

-- The delivery log. Only bodies of the old shape name one of these keys. A
-- body that was cut off at 8000 characters is not JSON any more and cannot
-- be cleaned: it is emptied.
UPDATE "webhook_deliveries" d
SET "request_body" = (
  SELECT CASE WHEN parsed.j IS NULL THEN NULL ELSE pg_temp.platzeo_strip_webhook_v1(parsed.j)::text END
  FROM (SELECT pg_temp.platzeo_try_jsonb(d."request_body") AS j) parsed
)
WHERE d."request_body" ~ '"(qrToken|appleSerialNumber|googleObjectId|adminNotes|accountId|noShowCount|reminderSentAt)"';

-- What a receiver answered is free text (up to 2000 characters). An answer
-- that repeats one of the fields is emptied.
UPDATE "webhook_deliveries"
SET "response_body" = NULL
WHERE "response_body" ~ '(qrToken|appleSerialNumber|googleObjectId|adminNotes|noShowCount|reminderSentAt)';

-- Deliveries that are still waiting for a retry go out without the fields.
-- (Their body changes once between two attempts; the delivery id stays.)
UPDATE "webhook_outbox" o
SET "body" = (
  SELECT CASE WHEN parsed.j IS NULL THEN o."body" ELSE pg_temp.platzeo_strip_webhook_v1(parsed.j)::text END
  FROM (SELECT pg_temp.platzeo_try_jsonb(o."body") AS j) parsed
)
WHERE o."body" ~ '"(qrToken|appleSerialNumber|googleObjectId|adminNotes|accountId|noShowCount|reminderSentAt)"';
