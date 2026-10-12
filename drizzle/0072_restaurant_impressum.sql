-- M-015: the facts of the Impressum Platzeo generates for a restaurant that
-- has no Impressum link of its own (lib/legal/impressum.ts). One JSON value,
-- empty for every restaurant until its owner fills the form. No backfill:
-- existing rows keep NULL, nothing a guest sees changes by this migration.
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "impressum" jsonb;
