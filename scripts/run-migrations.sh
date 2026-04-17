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

# Create tracking table
psql "$DATABASE_URL" -c \
  "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());" \
  2>/dev/null || true

MIGRATION_DIR="scripts/migrations"
if [ ! -d "$MIGRATION_DIR" ]; then
  echo "  No migrations directory - skipping"
  exit 0
fi

for f in "$MIGRATION_DIR"/*.sql; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  already=$(psql "$DATABASE_URL" -tAc "SELECT 1 FROM _migrations WHERE name='$name'" 2>/dev/null || true)
  if [ "$already" != "1" ]; then
    echo "  Applying $name ..."
    psql "$DATABASE_URL" -f "$f"
    psql "$DATABASE_URL" -c "INSERT INTO _migrations(name) VALUES('$name');"
  else
    echo "  Skip $name (already applied)"
  fi
done

# Drizzle-generated SQL files in drizzle/ are tracked with a "drizzle:" prefix
# so they don't collide with the hand-written ones above. Historical files
# (0000-0022) were applied via db:push before this loop existed; they must be
# backfilled into _migrations on each environment the first time this runs.
DRIZZLE_DIR="drizzle"
if [ -d "$DRIZZLE_DIR" ]; then
  for f in "$DRIZZLE_DIR"/*.sql; do
    [ -f "$f" ] || continue
    name="drizzle:$(basename "$f")"
    already=$(psql "$DATABASE_URL" -tAc "SELECT 1 FROM _migrations WHERE name='$name'" 2>/dev/null || true)
    if [ "$already" != "1" ]; then
      echo "  Applying $name ..."
      psql "$DATABASE_URL" -f "$f"
      psql "$DATABASE_URL" -c "INSERT INTO _migrations(name) VALUES('$name');"
    else
      echo "  Skip $name (already applied)"
    fi
  done
fi
