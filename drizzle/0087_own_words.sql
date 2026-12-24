-- What restaurants write to their guests themselves.
--
-- 1. guest_mail_texts: the restaurant's own text above and below the facts
--    of a mail, one row per mail and language. No row: the mail as Platzeo
--    writes it.
-- 2. review_mail_settings: the mail after a visit that asks for a review,
--    off by default.
--    reservations.review_notice, waitlist_entries.review_notice: which
--    notice about that mail the guest read in the form. Without one there
--    is no mail.
--    guests.review_asked_at, review_ended_at: at most one such mail in 90
--    days, and none for a guest who does not want them.
--    guests.merged_ids: the records that went into this one, so the link in
--    a mail to one of them still ends the mails.
--
-- Only additions. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "guest_mail_texts" (
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  -- confirmation | reminder | cancellation | review
  "mail" varchar(16) NOT NULL,
  -- de | en
  "lang" varchar(2) NOT NULL,
  "above" text DEFAULT '' NOT NULL,
  "below" text DEFAULT '' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "guest_mail_texts_pk" PRIMARY KEY ("restaurant_id", "mail", "lang"),
  CONSTRAINT "guest_mail_texts_mail" CHECK ("mail" IN ('confirmation', 'reminder', 'cancellation', 'review')),
  CONSTRAINT "guest_mail_texts_lang" CHECK ("lang" IN ('de', 'en'))
);

CREATE TABLE IF NOT EXISTS "review_mail_settings" (
  "restaurant_id" uuid PRIMARY KEY NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT false NOT NULL,
  "url" varchar(500) DEFAULT '' NOT NULL,
  -- same_day | next_day | two_days, see lib/reviews/rules.ts
  "send_at" varchar(12) DEFAULT 'next_day' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "review_mail_settings_send_at" CHECK ("send_at" IN ('same_day', 'next_day', 'two_days'))
);

ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "review_asked_at" timestamp with time zone;
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "review_ended_at" timestamp with time zone;
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "merged_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "review_notice" varchar(16);
ALTER TABLE "waitlist_entries" ADD COLUMN IF NOT EXISTS "review_notice" varchar(16);
