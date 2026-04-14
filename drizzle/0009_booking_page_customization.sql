-- Booking Page Activation
ALTER TABLE "restaurants" ADD COLUMN "booking_page_active" boolean NOT NULL DEFAULT true;
ALTER TABLE "restaurants" ADD COLUMN "deactivation_message" text;

-- Design & Layout
ALTER TABLE "restaurants" ADD COLUMN "theme_mode" varchar(10) DEFAULT 'light';
ALTER TABLE "restaurants" ADD COLUMN "font_family" varchar(50) DEFAULT 'Inter';
ALTER TABLE "restaurants" ADD COLUMN "corner_radius" integer DEFAULT 8;
ALTER TABLE "restaurants" ADD COLUMN "button_style" varchar(20) DEFAULT 'filled';
ALTER TABLE "restaurants" ADD COLUMN "hero_style" varchar(20) DEFAULT 'gradient';
ALTER TABLE "restaurants" ADD COLUMN "custom_css" text;

-- Content & Text
ALTER TABLE "restaurants" ADD COLUMN "page_title" text;
ALTER TABLE "restaurants" ADD COLUMN "welcome_text" text;
ALTER TABLE "restaurants" ADD COLUMN "form_heading" text;
ALTER TABLE "restaurants" ADD COLUMN "step_labels" jsonb;
ALTER TABLE "restaurants" ADD COLUMN "confirmation_msg" text;
ALTER TABLE "restaurants" ADD COLUMN "pending_msg" text;
ALTER TABLE "restaurants" ADD COLUMN "footer_text" text;
ALTER TABLE "restaurants" ADD COLUMN "booking_language" varchar(5) DEFAULT 'de';

-- Form Fields
ALTER TABLE "restaurants" ADD COLUMN "phone_visible" boolean NOT NULL DEFAULT true;
ALTER TABLE "restaurants" ADD COLUMN "notes_visible" boolean NOT NULL DEFAULT true;
ALTER TABLE "restaurants" ADD COLUMN "occasion_visible" boolean NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "occasion_options" jsonb;
ALTER TABLE "restaurants" ADD COLUMN "custom_fields" jsonb;
ALTER TABLE "restaurants" ADD COLUMN "terms_enabled" boolean NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "terms_url" text;
ALTER TABLE "restaurants" ADD COLUMN "newsletter_enabled" boolean NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "newsletter_label" text;
ALTER TABLE "restaurants" ADD COLUMN "guest_count_style" varchar(10) DEFAULT 'buttons';

-- Widgets & Social
ALTER TABLE "restaurants" ADD COLUMN "og_title" text;
ALTER TABLE "restaurants" ADD COLUMN "og_description" text;
ALTER TABLE "restaurants" ADD COLUMN "og_image_url" text;
