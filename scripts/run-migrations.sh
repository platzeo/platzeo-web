#!/usr/bin/env bash
set -euo pipefail

# Run from the web app directory
cd "$(dirname "$0")/.."

# Load DATABASE_URL from .env if not already set
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
  export DATABASE_URL=$(grep -m1 '^DATABASE_URL=' .env | cut -d= -f2-)
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL not set" >&2
  exit 1
fi

# Create tracking table (fail loudly if the DB is unreachable)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());"

# All migrations are hand-written SQL files in drizzle/, applied in filename
# order and tracked in _migrations under the name "drizzle:<file>".
# Historical files (0000-0022) were applied via db:push before this loop
# existed and were backfilled into _migrations on each environment. The former
# scripts/migrations/ folder was merged into drizzle/0036-0038 as idempotent
# copies; rows recorded under the old bare names are simply left in place.
#
# Each file runs inside ONE transaction and the run aborts on the first
# failure - the bookkeeping row is only written after psql exits 0, so a
# failed file is retried on the next run.
DRIZZLE_DIR="drizzle"
if [ ! -d "$DRIZZLE_DIR" ]; then
  echo "ERROR: $DRIZZLE_DIR directory not found" >&2
  exit 1
fi

for f in "$DRIZZLE_DIR"/*.sql; do
  [ -f "$f" ] || continue
  name="drizzle:$(basename "$f")"
  already=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT 1 FROM _migrations WHERE name='$name'")
  if [ "$already" = "1" ]; then
    echo "  Skip $name (already applied)"
    continue
  fi
  echo "  Applying $name ..."
  if ! psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$f"; then
    echo "ERROR: migration $name failed - its transaction was rolled back and the run is aborted." >&2
    echo "       Nothing after it was applied. Fix the SQL (or the data it trips over) and re-run." >&2
    exit 1
  fi
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "INSERT INTO _migrations(name) VALUES('$name');"
done

echo "  Migrations up to date."
