-- When a guest gave the newsletter consent and the loyalty consent, and the
-- exact sentence that was shown next to the box (MF-13, part b).
--
-- guests.marketing_consent_at / marketing_consent_text: set when a new guest
-- ticks the newsletter box at an online booking (the restaurant's own label,
-- or the default sentence in the language of the form). Cleared with the
-- consent when it is withdrawn.
--
-- loyalty_cards.consent_at / consent_text: set when a card is issued: on the
-- public sign-up the sentence the guest ticked (the programme's own text or
-- the default one), when staff issue it the sentence staff confirmed in the
-- admin.
--
-- The sentences are kept as text, not as a key: the restaurant can change
-- its label at any time, and the consent was given to the words shown then.
--
-- No backfill: consents given before this migration have no time and no
-- sentence on record and stay NULL. Adds nullable columns only. Idempotent.

ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "marketing_consent_at" timestamp with time zone;
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "marketing_consent_text" text;

ALTER TABLE "loyalty_cards" ADD COLUMN IF NOT EXISTS "consent_at" timestamp with time zone;
ALTER TABLE "loyalty_cards" ADD COLUMN IF NOT EXISTS "consent_text" text;
