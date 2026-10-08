-- Old addresses of a restaurant, and days on which it is closed.
--
-- restaurant_slug_redirects
--   Changing the slug in the profile took the old address offline at once.
--   Every "Reservierung verwalten" link in mails already sent, every printed
--   QR code and every embed on the restaurant's own website carries the old
--   slug. The profile save now writes the old slug here, and the guest pages
--   (booking page, embed, manage, verify, loyalty) send a visitor of an old
--   address on to the current one. A row is valid until expires_at (twelve
--   months after the change); until then no other restaurant can take the
--   slug. The row points at the restaurant, not at a slug, so a second
--   change needs no update of the first row. Taking an old slug back deletes
--   its row.
--
-- restaurant_closures
--   The opening hours were a weekly pattern only: a public holiday or the
--   company holiday could not be entered, short of switching the whole
--   booking page off. One row closes the restaurant for online booking from
--   start_date to end_date (both included, restaurant's calendar days).
--   Reservations that already exist are not touched, and staff can still
--   enter reservations by hand.
--
-- Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS "restaurant_slug_redirects" (
  "old_slug" varchar(255) PRIMARY KEY,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone NOT NULL
);

CREATE INDEX IF NOT EXISTS "restaurant_slug_redirects_restaurant_idx"
  ON "restaurant_slug_redirects" ("restaurant_id");

CREATE TABLE IF NOT EXISTS "restaurant_closures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "note" varchar(200),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

DO $$ BEGIN
  ALTER TABLE "restaurant_closures"
    ADD CONSTRAINT "restaurant_closures_range" CHECK ("end_date" >= "start_date");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "restaurant_closures_restaurant_idx"
  ON "restaurant_closures" ("restaurant_id", "end_date");
