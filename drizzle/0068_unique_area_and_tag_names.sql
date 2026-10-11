-- One name per area and per tag within a restaurant (ACF-05, V2M-D3, S2RA-2).
--
-- The routes already refuse a name that is taken, compared without case and
-- without surrounding spaces (lower(btrim(name))), and check and write under
-- one lock per restaurant (lib/area-names.ts). The unique indexes make the
-- database hold the same rule for every way a row is written.
--
-- Before an index can be built, names that already clash are told apart: in
-- each restaurant the oldest area (or tag) of a name keeps it, every later
-- one gets " (2)", " (3)", ... after its name, the first number that is still
-- free ("Terrasse" twice becomes "Terrasse" and "Terrasse (2)"). Tables
-- point at areas and tags by id, so nothing else changes. When no names
-- clash (the case in every database this was tried on) nothing is renamed.
--
-- Idempotent: safe to run more than once.

DO $$
DECLARE
  dup record;
  base text;
  candidate text;
  n integer;
BEGIN
  -- Areas: every row after the first of its name, oldest first.
  FOR dup IN
    SELECT id, restaurant_id, name
    FROM (
      SELECT id, restaurant_id, name,
        row_number() OVER (PARTITION BY restaurant_id, lower(btrim(name)) ORDER BY created_at, id) AS nth
      FROM areas
    ) ranked
    WHERE nth > 1
    ORDER BY restaurant_id, lower(btrim(name)), nth
  LOOP
    base := btrim(dup.name);
    n := 2;
    LOOP
      candidate := left(base, 255 - length(' (' || n || ')')) || ' (' || n || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM areas a
        WHERE a.restaurant_id = dup.restaurant_id AND lower(btrim(a.name)) = lower(candidate)
      );
      n := n + 1;
    END LOOP;
    UPDATE areas SET name = candidate WHERE id = dup.id;
  END LOOP;

  -- Tags: the same, with their shorter column.
  FOR dup IN
    SELECT id, restaurant_id, name
    FROM (
      SELECT id, restaurant_id, name,
        row_number() OVER (PARTITION BY restaurant_id, lower(btrim(name)) ORDER BY created_at, id) AS nth
      FROM tags
    ) ranked
    WHERE nth > 1
    ORDER BY restaurant_id, lower(btrim(name)), nth
  LOOP
    base := btrim(dup.name);
    n := 2;
    LOOP
      candidate := left(base, 100 - length(' (' || n || ')')) || ' (' || n || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM tags t
        WHERE t.restaurant_id = dup.restaurant_id AND lower(btrim(t.name)) = lower(candidate)
      );
      n := n + 1;
    END LOOP;
    UPDATE tags SET name = candidate WHERE id = dup.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "areas_restaurant_name_idx" ON "areas" ("restaurant_id", lower(btrim("name")));
CREATE UNIQUE INDEX IF NOT EXISTS "tags_restaurant_name_idx" ON "tags" ("restaurant_id", lower(btrim("name")));
