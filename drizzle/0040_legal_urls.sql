-- Legal links (Impressum / Datenschutz) shown in the footer of the hosted
-- booking page and the iframe embed. Plain text URLs, validated in the app.
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "impressum_url" text;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "privacy_url" text;
