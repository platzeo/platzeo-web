-- An archived restaurant: taken out of service by its organisation's owner.
-- Nothing is deleted. It no longer counts against the plan's restaurant
-- limit, its public pages show the "not bookable online" panel, and its
-- admin is read-only until it is restored.
--
-- Only the enum value lives here: a new enum value cannot be used in the
-- transaction that adds it. The columns that go with it are in
-- 0059_invitations_email_change_archive.sql.
--
-- Idempotent: safe to run more than once.

ALTER TYPE "restaurant_status" ADD VALUE IF NOT EXISTS 'archived';
