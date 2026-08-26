-- Display style for the time-slot picker on the booking page
-- ("buttons" | "dropdown" | "list"), mirroring guest_count_style.
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "time_slot_style" varchar(10) DEFAULT 'buttons';
