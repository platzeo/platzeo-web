-- The directory on www.platzeo.de/restaurants (lib/directory), and where a
-- reservation came from.
--
-- 1. restaurants.directory_listed: the restaurant wants to be found there.
--    Off by default, nobody is listed without having said so.
--    restaurants.cuisines: up to three keys of lib/directory/cuisines.ts.
--    restaurants.directory_text, directory_images: a sentence and up to five
--    pictures. Empty: the description and the hero picture stand in.
--    restaurants.menu_url: a link to the menu.
-- 2. booking_source 'directory': the guest came from the directory.
--
-- Only additions. Idempotent: safe to run more than once. The new enum value
-- is not used in here, so it can be added inside the transaction.

ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "directory_listed" boolean DEFAULT false NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "cuisines" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "directory_text" text;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "directory_images" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "menu_url" text;

CREATE INDEX IF NOT EXISTS "restaurants_directory_idx" ON "restaurants" USING btree ("name")
  WHERE "directory_listed";

ALTER TYPE "booking_source" ADD VALUE IF NOT EXISTS 'directory';
