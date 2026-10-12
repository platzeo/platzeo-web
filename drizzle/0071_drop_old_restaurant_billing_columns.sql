-- Drop the billing columns that stayed on restaurants after 0042 (W-101).
--
-- 0042 moved plan, trial end and Stripe ids to the organisation and copied
-- them there; since then no code reads these four columns of restaurants,
-- and the code that comes with this migration no longer names them at all:
--   restaurants.plan, stripe_customer_id, stripe_subscription_id,
--   trial_ends_at
-- The enum platform_plan stays (organisations.plan and pending_plan use it).
--
-- Deploy order: code that still has these columns in lib/db/schema.ts names
-- them in every `select()` of a restaurant and fails once they are gone. Run
-- this only when the code without them is live (see the findings of W-101).
--
-- Before the drop, a NOTICE says how many rows held a value that is not the
-- column default, so the deploy log shows what went.
--
-- Idempotent: safe to run more than once.

DO $$
DECLARE
  n_plan integer := 0;
  n_customer integer := 0;
  n_subscription integer := 0;
  n_trial integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'restaurants' AND column_name = 'plan') THEN
    EXECUTE 'SELECT count(*) FROM restaurants WHERE plan <> ''starter''' INTO n_plan;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'restaurants' AND column_name = 'stripe_customer_id') THEN
    EXECUTE 'SELECT count(*) FROM restaurants WHERE stripe_customer_id IS NOT NULL' INTO n_customer;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'restaurants' AND column_name = 'stripe_subscription_id') THEN
    EXECUTE 'SELECT count(*) FROM restaurants WHERE stripe_subscription_id IS NOT NULL' INTO n_subscription;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'restaurants' AND column_name = 'trial_ends_at') THEN
    EXECUTE 'SELECT count(*) FROM restaurants WHERE trial_ends_at IS NOT NULL' INTO n_trial;
  END IF;
  RAISE NOTICE '0071: dropping restaurants.plan (% not starter), stripe_customer_id (% set), stripe_subscription_id (% set), trial_ends_at (% set)',
    n_plan, n_customer, n_subscription, n_trial;
END $$;

ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "plan";
ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "stripe_customer_id";
ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "stripe_subscription_id";
ALTER TABLE "restaurants" DROP COLUMN IF EXISTS "trial_ends_at";
