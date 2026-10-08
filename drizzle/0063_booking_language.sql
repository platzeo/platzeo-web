-- The language a guest booked in, kept with the booking.
--
-- A restaurant has one booking language, but its form can be shown in the
-- other one (`/embed?lang=en`, the language setting of the WordPress
-- plugin). The mail sent by the booking request itself already follows the
-- form. Every later mail (the confirmation after the guest confirmed the
-- address, a confirmed or declined request, a change, a cancellation, the
-- reminder) followed the restaurant's language, because nothing remembered
-- what the guest had chosen.
--
-- `lang` is "de" or "en" when the form sent its language, otherwise NULL.
-- NULL means "the restaurant's booking language", which is what every
-- existing row gets and what a booking entered by staff keeps: this
-- migration adds three nullable columns without a default and changes no
-- row.
--
-- Safe to run again.

ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "lang" varchar(5);
ALTER TABLE "event_signups" ADD COLUMN IF NOT EXISTS "lang" varchar(5);
ALTER TABLE "resource_bookings" ADD COLUMN IF NOT EXISTS "lang" varchar(5);
