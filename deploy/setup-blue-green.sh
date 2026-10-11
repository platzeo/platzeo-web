#!/usr/bin/env bash
# One-time switch of the web VM from one app directory to two slots, so that
# deploys no longer cause a 502 (see scripts/activate-slot.sh).
#
#   sudo bash setup-blue-green.sh <dir>
#
# <dir> holds platzeo@.service and activate-slot.sh from this repository
# (deploy/ and scripts/), copied to the server beforehand.
#
# Before:  /opt/platzeo/web (real directory), platzeo.service on [::1]:3600,
#          nginx proxy_pass http://[::1]:3600 in its site files.
# After:   /opt/platzeo/shared   .env, uploads/, platzeo-staff*.apk
#          /opt/platzeo/slot-3600, /opt/platzeo/slot-3601   one copy each,
#              with .env, public/uploads and the APKs as links into shared/
#          /opt/platzeo/web      link to the live slot
#          /opt/platzeo/active-port
#          platzeo@.service      template, one instance per slot
#          /etc/nginx/conf.d/platzeo-upstream.conf   upstream platzeo_app
#          nginx site files      proxy_pass http://platzeo_app
#          /usr/local/bin/platzeo-cron.sh   calls the live port
#
# The site stays up the whole time: the old process keeps serving until the
# copy in slot-3601 answers, and only then does nginx move over. Every nginx
# file it changes is backed up first and put back if nginx -t fails.
set -euo pipefail

SRC=${1:?usage: setup-blue-green.sh <dir with platzeo@.service and activate-slot.sh>}
UNIT_SRC=$SRC/platzeo@.service
ACTIVATE_SRC=$SRC/activate-slot.sh
[ -f "$UNIT_SRC" ] && [ -f "$ACTIVATE_SRC" ] || { echo "$SRC must hold platzeo@.service and activate-slot.sh" >&2; exit 1; }
BASE=/opt/platzeo
UPSTREAM=/etc/nginx/conf.d/platzeo-upstream.conf
CRON_SCRIPT=/usr/local/bin/platzeo-cron.sh
BACKUP=/root/blue-green-backup-$(date +%Y%m%d-%H%M%S)

[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
[ -d "$BASE/web" ] && [ ! -L "$BASE/web" ] || { echo "$BASE/web is not a plain directory; already set up?" >&2; exit 1; }
[ -f "$BASE/web/.env" ] || { echo "$BASE/web/.env missing" >&2; exit 1; }
systemctl is-active -q platzeo || { echo "platzeo.service is not running" >&2; exit 1; }
NODE=$(command -v node) || { echo "node not found" >&2; exit 1; }

mkdir -p "$BACKUP"
cp -a /etc/nginx/sites-available /etc/nginx/conf.d "$BACKUP/"
cp -a /etc/systemd/system/platzeo.service "$BACKUP/"
[ -f "$CRON_SCRIPT" ] && cp -a "$CRON_SCRIPT" "$BACKUP/"
echo "backup in $BACKUP"

echo "> shared state"
install -d -o platzeo -g platzeo -m 700 "$BASE/shared"
mv "$BASE/web/.env" "$BASE/shared/.env"
ln -s "$BASE/shared/.env" "$BASE/web/.env"
if [ -d "$BASE/web/public/uploads" ]; then
  mv "$BASE/web/public/uploads" "$BASE/shared/uploads"
else
  install -d -o platzeo -g platzeo "$BASE/shared/uploads"
fi
ln -s "$BASE/shared/uploads" "$BASE/web/public/uploads"
for apk in "$BASE"/web/public/platzeo-staff*.apk; do
  [ -f "$apk" ] && [ ! -L "$apk" ] || continue
  mv "$apk" "$BASE/shared/"
  ln -s "$BASE/shared/$(basename "$apk")" "$apk"
done
chown -h platzeo:platzeo "$BASE/web/.env" "$BASE/web/public/uploads" "$BASE"/web/public/platzeo-staff*.apk 2>/dev/null || true

echo "> slots"
# The running process keeps working across the rename: its working
# directory follows the directory, and the old unit still finds it through
# the link.
mv "$BASE/web" "$BASE/slot-3600"
ln -s slot-3600 "$BASE/web"
# The live code predates the activate script; the next deploy brings it
# with everything else.
install -o platzeo -g platzeo -m 644 "$ACTIVATE_SRC" "$BASE/slot-3600/scripts/activate-slot.sh"
cp -a "$BASE/slot-3600" "$BASE/slot-3601"
echo 3600 > "$BASE/active-port"

echo "> systemd template"
sed "s#^ExecStart=/usr/bin/node #ExecStart=$NODE #" "$UNIT_SRC" > /etc/systemd/system/platzeo@.service
systemctl daemon-reload

echo "> nginx upstream (still the old process on 3600)"
cat > "$UPSTREAM" <<'EOF'
# Written by activate-slot.sh on every deploy. Do not edit by hand.
upstream platzeo_app {
    server [::1]:3600;
}
EOF
mapfile -t SITES < <(grep -rlE 'proxy_pass +http://(\[::1\]|127\.0\.0\.1|localhost):3600' /etc/nginx/sites-available /etc/nginx/snippets 2>/dev/null || true)
for f in "${SITES[@]}"; do
  echo "  $f"
  # Also the lines with a path after the port (oauth.platzeo.de); an
  # upstream name works there too, variables included.
  sed -i -E 's#proxy_pass +http://(\[::1\]|127\.0\.0\.1|localhost):3600([/;])#proxy_pass http://platzeo_app\2#' "$f"
done
if ! nginx -t; then
  echo "nginx -t failed; putting the nginx files back" >&2
  rm -f "$UPSTREAM"
  cp -a "$BACKUP/sites-available/." /etc/nginx/sites-available/
  exit 1
fi
systemctl reload nginx
if grep -rqE 'proxy_pass +http://[^;]*:3600' /etc/nginx/sites-available /etc/nginx/snippets 2>/dev/null; then
  echo "WARNING: some proxy_pass lines still name port 3600 directly:" >&2
  grep -rnE 'proxy_pass +http://[^;]*:3600' /etc/nginx/sites-available /etc/nginx/snippets >&2 || true
fi

echo "> cron script"
if [ -f "$CRON_SCRIPT" ]; then
  sed -i 's#^ENV_FILE=.*#ENV_FILE=/opt/platzeo/shared/.env#; s#http://\[::1\]:3600/#http://[::1]:$(cat /opt/platzeo/active-port)/#' "$CRON_SCRIPT"
fi

echo "> first switch: slot-3601 goes live"
bash "$BASE/slot-3601/scripts/activate-slot.sh" 3601

# activate-slot.sh stopped platzeo@3600, which never ran; the old
# platzeo.service is still on 3600 and now gets no traffic.
systemctl disable --now platzeo.service
echo "done; live slot: $(cat "$BASE/active-port")"
