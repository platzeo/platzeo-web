-- Guest newsletter / marketing opt-in captured at booking time.
ALTER TABLE "guests" ADD COLUMN IF NOT EXISTS "marketing_consent" boolean NOT NULL DEFAULT false;

-- Stored answers to the restaurant's configured custom booking-form fields.
-- Array of { label, value } so it survives later changes to the field config.
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;
