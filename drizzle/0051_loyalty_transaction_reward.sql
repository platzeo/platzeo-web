-- Which reward a redemption was for.
--
-- Redemptions were matched to their reward by comparing the ledger note with
-- the reward's current title. Renaming a reward therefore reset its limits
-- ("max. 2 in total, 1 per card"), and two rewards with the same title shared
-- one count. The ledger row now points at the reward. The main reward of a
-- programme has no row in loyalty_rewards and keeps reward_id NULL.
--
-- Rows written before this migration keep NULL. They are matched once, here,
-- by title within their programme, where exactly one reward has that title;
-- the route still counts unmatched old rows by title, so no limit gets
-- looser through the migration.
--
-- ON DELETE SET NULL: deleting a reward keeps the ledger.
--
-- Idempotent: safe to run more than once.

ALTER TABLE "loyalty_transactions"
  ADD COLUMN IF NOT EXISTS "reward_id" uuid;

DO $$ BEGIN
  ALTER TABLE "loyalty_transactions"
    ADD CONSTRAINT "loyalty_transactions_reward_id_loyalty_rewards_id_fk"
    FOREIGN KEY ("reward_id") REFERENCES "loyalty_rewards"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "loyalty_transactions_reward_idx"
  ON "loyalty_transactions" ("reward_id");

UPDATE "loyalty_transactions" t
SET "reward_id" = m.reward_id
FROM (
  SELECT t2.id AS tx_id, (array_agg(r.id))[1] AS reward_id
  FROM "loyalty_transactions" t2
  JOIN "loyalty_cards" c ON c.id = t2.card_id
  JOIN "loyalty_rewards" r ON r.program_id = c.program_id AND r.title = t2.note
  WHERE t2.type = 'redeem' AND t2.reward_id IS NULL
  GROUP BY t2.id
  HAVING count(*) = 1
) m
WHERE t.id = m.tx_id AND t.reward_id IS NULL;
