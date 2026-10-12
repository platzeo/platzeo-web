-- Area and tag names that differ only in a final sigma are one name (S3CC-3).
--
-- 0068 made names unique per restaurant as lower(btrim(name)). Postgres
-- lowers a capital sigma to the medial form, so "ΟΔΟΣ" becomes "οδοσ" while
-- "οδος" keeps its final form and passed as another name. The routes fold
-- the final sigma (chr(962)) into the medial one (chr(963)) since 63d5359;
-- the indexes now do the same, so every way a row is written holds the rule.
--
-- Names that clash under the new rule are told apart first, as in 0068: the
-- oldest keeps its name, later ones get " (2)", " (3)", ... When nothing
-- clashes (every database this was tried on) nothing is renamed. Then the
-- two indexes of 0068 are replaced by indexes on the folded name.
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
        row_number() OVER (PARTITION BY restaurant_id, translate(lower(btrim(name)), chr(962), chr(963)) ORDER BY created_at, id) AS nth
      FROM areas
    ) ranked
    WHERE nth > 1
    ORDER BY restaurant_id, translate(lower(btrim(name)), chr(962), chr(963)), nth
  LOOP
    base := btrim(dup.name);
    n := 2;
    LOOP
      candidate := left(base, 255 - length(' (' || n || ')')) || ' (' || n || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM areas a
        WHERE a.restaurant_id = dup.restaurant_id AND translate(lower(btrim(a.name)), chr(962), chr(963)) = translate(lower(candidate), chr(962), chr(963))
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
        row_number() OVER (PARTITION BY restaurant_id, translate(lower(btrim(name)), chr(962), chr(963)) ORDER BY created_at, id) AS nth
      FROM tags
    ) ranked
    WHERE nth > 1
    ORDER BY restaurant_id, translate(lower(btrim(name)), chr(962), chr(963)), nth
  LOOP
    base := btrim(dup.name);
    n := 2;
    LOOP
      candidate := left(base, 100 - length(' (' || n || ')')) || ' (' || n || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM tags t
        WHERE t.restaurant_id = dup.restaurant_id AND translate(lower(btrim(t.name)), chr(962), chr(963)) = translate(lower(candidate), chr(962), chr(963))
      );
      n := n + 1;
    END LOOP;
    UPDATE tags SET name = candidate WHERE id = dup.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "areas_restaurant_name_fold_idx" ON "areas" ("restaurant_id", translate(lower(btrim("name")), chr(962), chr(963)));
CREATE UNIQUE INDEX IF NOT EXISTS "tags_restaurant_name_fold_idx" ON "tags" ("restaurant_id", translate(lower(btrim("name")), chr(962), chr(963)));
DROP INDEX IF EXISTS "areas_restaurant_name_idx";
DROP INDEX IF EXISTS "tags_restaurant_name_idx";
