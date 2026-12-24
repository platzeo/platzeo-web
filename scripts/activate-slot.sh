#!/usr/bin/env bash
# Puts a freshly uploaded slot live without a gap (blue/green).
#
#   sudo bash /opt/platzeo/slot-<port>/scripts/activate-slot.sh <port>
#
# The app runs in two slots, /opt/platzeo/slot-3600 and /opt/platzeo/slot-3601,
# each as an instance of the systemd template platzeo@.service listening on
# its own port. nginx sends traffic to the upstream platzeo_app, whose only
# server line lives in /etc/nginx/conf.d/platzeo-upstream.conf.
# /opt/platzeo/active-port names the live port.
#
# The deploy uploads the new build into the slot that is NOT live, installs
# its dependencies, applies migrations and then calls this script, which:
#   1. starts that slot and waits for its /api/health;
#   2. points the upstream at it and reloads nginx (graceful: requests that
#      are already running finish on the old process);
#   3. records the new port, moves /opt/platzeo/web to the new slot and
#      makes the new instance the one that starts on boot;
#   4. stops the old instance after a short drain. Open event streams on it
#      end then; their clients reconnect and land on the new process.
# If the new slot never turns healthy, it is stopped again and nothing else
# changes: the old version stays live.
set -euo pipefail

NEW=${1:?usage: activate-slot.sh <3600|3601>}
case "$NEW" in 3600|3601) ;; *) echo "port must be 3600 or 3601" >&2; exit 2 ;; esac

BASE=/opt/platzeo
UPSTREAM=/etc/nginx/conf.d/platzeo-upstream.conf
OLD=$(cat "$BASE/active-port" 2>/dev/null || echo "")
DRAIN_SECONDS=${DRAIN_SECONDS:-20}

if [ "$NEW" = "$OLD" ]; then
  echo "slot $NEW is already live; the deploy has to upload into the other one" >&2
  exit 1
fi

# Without this key nobody signs in with a code of the authenticator app and
# platform admins reach nothing but a page that says so. Same rule as
# twoFactorKey() in lib/two-factor/key.ts: 32 bytes, as base64 or hex. The
# value is never printed.
KEY=$(grep -m1 '^TWO_FACTOR_KEY=' "$BASE/shared/.env" | cut -d= -f2- | tr -d '"'"'"'\r ' || true)
if ! [[ "$KEY" =~ ^[0-9a-fA-F]{64}$ ]] &&
  [ "$(printf '%s' "$KEY" | tr -- '-_' '+/' | base64 -d 2>/dev/null | wc -c || true)" -ne 32 ]; then
  echo "TWO_FACTOR_KEY is missing in $BASE/shared/.env or is not 32 bytes long (openssl rand -base64 32); ${OLD:-the old slot} stays live" >&2
  exit 1
fi
unset KEY

echo "  Starting platzeo@$NEW ..."
systemctl restart "platzeo@$NEW"

healthy=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "http://[::1]:$NEW/api/health" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 2
done
if [ "$healthy" != 1 ]; then
  echo "  platzeo@$NEW never turned healthy; it is stopped again and ${OLD:-the old slot} stays live" >&2
  journalctl -u "platzeo@$NEW" -n 40 --no-pager >&2 || true
  systemctl stop "platzeo@$NEW" || true
  exit 1
fi
echo "  platzeo@$NEW answers /api/health"

# A few real pages, asked for under the public host names as nginx would
# send them: the home page, the login and the booking page of one live
# restaurant (a tenant host goes through the rewrite in proxy.ts, which is
# what breaks first when the bind host or the build is wrong). Any 4xx, 5xx
# or no answer stops the switch.
page_ok() {
  local host=$1 path=$2 code
  code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 \
    -H "Host: $host" -H "X-Forwarded-Proto: https" \
    "http://[::1]:$NEW$path" 2>/dev/null || echo 000)
  if [ "$code" -ge 200 ] 2>/dev/null && [ "$code" -lt 400 ]; then
    echo "  $host$path: $code"
    return 0
  fi
  echo "  $host$path: $code" >&2
  return 1
}

DB_URL=$(grep -m1 '^DATABASE_URL=' "$BASE/shared/.env" | cut -d= -f2- | tr -d '"'"'"'\r')
SLUG=$(psql "$DB_URL" -tAc "select slug from restaurants where status in ('active','trial') and booking_page_active order by created_at limit 1" 2>/dev/null || true)

checks_ok=1
page_ok www.platzeo.de / || checks_ok=0
page_ok www.platzeo.de /login || checks_ok=0
if [ -n "$SLUG" ]; then
  page_ok "$SLUG.platzeo.de" / || checks_ok=0
else
  echo "  no live restaurant found, booking page not checked"
fi
if [ "$checks_ok" != 1 ]; then
  echo "  platzeo@$NEW fails a page check; it is stopped again and ${OLD:-the old slot} stays live" >&2
  journalctl -u "platzeo@$NEW" -n 40 --no-pager >&2 || true
  systemctl stop "platzeo@$NEW" || true
  exit 1
fi

cp "$UPSTREAM" "$UPSTREAM.prev"
cat > "$UPSTREAM" <<EOF
# Written by activate-slot.sh on every deploy. Do not edit by hand.
upstream platzeo_app {
    server [::1]:$NEW;
}
EOF
# nginx -t warns about other sites on this VM on every run; its output is
# only shown when the test fails.
if ! NGINX_TEST=$(nginx -t 2>&1); then
  echo "$NGINX_TEST" >&2
  echo "  nginx -t failed; the upstream is put back and the old slot stays live" >&2
  mv "$UPSTREAM.prev" "$UPSTREAM"
  systemctl stop "platzeo@$NEW" || true
  exit 1
fi
systemctl reload nginx
rm -f "$UPSTREAM.prev"
echo "  nginx now sends traffic to [::1]:$NEW"

echo "$NEW" > "$BASE/active-port"
ln -sfn "slot-$NEW" "$BASE/web"
systemctl enable -q "platzeo@$NEW"

if [ -n "$OLD" ]; then
  systemctl disable -q "platzeo@$OLD" || true
  echo "  Letting requests on platzeo@$OLD finish (${DRAIN_SECONDS}s) ..."
  sleep "$DRAIN_SECONDS"
  # next start waits for open event streams before it exits on SIGTERM, so
  # systemd usually kills it after TimeoutStopSec. nginx no longer sends it
  # anything by then; the "failed" state that leaves is cleared.
  systemctl stop "platzeo@$OLD" || true
  systemctl reset-failed "platzeo@$OLD" 2>/dev/null || true
  echo "  platzeo@$OLD stopped"
fi
