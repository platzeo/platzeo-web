-- One outbox for the mails to guests (findings A-1, A-5, A-7).
--
-- A mail to a guest used to be sent once, right after the booking. When the
-- mail server refused it or the process stopped, it was gone: the guest saw
-- "please confirm" and never got the link, or got no reminder.
--
-- guest_mail_outbox: one row per mail that is due, written in the
-- transaction of the booking and sent after commit
-- (lib/events/mail/guest-drain.ts), by the process itself and by the
-- per-minute cron as the net. It follows restaurant_mail_outbox (0057) and
-- is a table of its own on purpose: while a deploy switches slots, the old
-- slot still drains restaurant_mail_outbox and settles a kind it does not
-- know as skipped, which would lose exactly the mails this is for. The
-- mails about a guest account also belong to no restaurant.
--
-- Nothing is backfilled: whatever was booked before this was mailed by the
-- old code. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "guest_mail_outbox" (
  "id" bigserial PRIMARY KEY NOT NULL,
  -- Null for the mails about a guest account.
  "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE CASCADE,
  -- See GUEST_MAIL_KINDS in lib/events/mail/guest-kinds.ts.
  "kind" varchar(40) NOT NULL,
  -- The reservation, sign-up, activity booking, loyalty card or guest
  -- account; null when it is deleted already.
  "entity_id" uuid,
  -- What the mail is about, "2026-12-24T19:00": the visit when the row was
  -- written, and once it is sent the visit the mail named.
  "about" varchar(20),
  -- One mail per key.
  "dedupe_key" varchar(200) NOT NULL,
  -- Mostly empty: names and dates are read when the mail is sent. Only a
  -- mail about something that is deleted holds its facts here. Emptied as
  -- soon as the row is settled.
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  -- pending | sent | skipped | failed | expired
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  -- skipped: outdated, told, gone, no_address, locked. failed: refused.
  -- pending: away (the last attempt found no mail server), broken (the mail
  -- could not be built).
  "reason" varchar(32),
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  -- A worker has the row until then. Runs out by itself after a crash.
  "claimed_until" timestamp with time zone,
  -- From here on the mail is of no use and is given up.
  "expires_at" timestamp with time zone NOT NULL,
  -- The mail server's answer without any address in it.
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "guest_mail_outbox_dedupe_idx"
  ON "guest_mail_outbox" USING btree ("dedupe_key");
CREATE INDEX IF NOT EXISTS "guest_mail_outbox_pending_idx"
  ON "guest_mail_outbox" USING btree ("next_attempt_at") WHERE "status" = 'pending';
CREATE INDEX IF NOT EXISTS "guest_mail_outbox_entity_idx"
  ON "guest_mail_outbox" USING btree ("entity_id", "id");
CREATE INDEX IF NOT EXISTS "guest_mail_outbox_restaurant_idx"
  ON "guest_mail_outbox" USING btree ("restaurant_id");
CREATE INDEX IF NOT EXISTS "guest_mail_outbox_created_idx"
  ON "guest_mail_outbox" USING btree ("created_at");
