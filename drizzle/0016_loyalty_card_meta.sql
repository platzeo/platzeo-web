-- Per-card admin notes for internal tagging / reference.

ALTER TABLE "loyalty_cards"
  ADD COLUMN IF NOT EXISTS "admin_notes" text;
