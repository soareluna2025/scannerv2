#!/usr/bin/env bash
# rotate-cron-secret.sh — schimbă CRON_SECRET (cheia /api/cron/*), fără să o afișeze.
# Rulare (o singură linie, ca root):  cd /root/scannerv2 && bash scripts/rotate-cron-secret.sh
# Pași: cheie nouă → .env → crontab → restart PM2 → verifică cheia nouă și cea veche. La eroare revine.
set -u
umask 077
APP="${APP:-/root/scannerv2}"
ENV_FILE="$APP/.env"
PROBE="${BASE:-http://localhost:3000}/api/backfill/status"   # doar citire; cere aceeași cheie
PM2_BIN="${PM2_BIN:-$(cat /root/.pm2_bin 2>/dev/null || true)}"
[ -n "$PM2_BIN" ] || PM2_BIN=pm2
export PATH="/snap/bin:/usr/local/bin:/usr/bin:/bin:$(dirname "$PM2_BIN"):$PATH"
say() { echo "[cheie] $*"; }
die() { echo "[cheie] EROARE: $*" >&2; exit 1; }
for tool in openssl curl flock awk crontab "$PM2_BIN"; do
  command -v "$tool" >/dev/null 2>&1 || die "lipsește comanda: $tool"
done
exec 9>"${LOCK:-/tmp/auto-deploy.lock}"
flock -w 120 9 || die "un deploy automat este în curs. Încearcă din nou peste un minut."

OLD=$(grep '^CRON_SECRET=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
[ -n "$OLD" ] || die "CRON_SECRET lipsește din .env. Nu am schimbat nimic."
code() { printf 'header = "x-cron-secret: %s"\n' "$1" | curl -s -o /dev/null -m 5 -w '%{http_code}' -K - "$PROBE" 2>/dev/null; }
accepted() { local c; c=$(code "$1"); [ -n "$c" ] && [ "$c" != 000 ] && [ "$c" != 401 ] && [ "$c" != 503 ]; }
apply() {   # $1 = cheia: .env, crontab, restart
  local tmp; tmp=$(mktemp "$APP/.env.XXXXXX") || return 1
  NEW="$1" awk '/^CRON_SECRET=/{if(!d)print "CRON_SECRET=" ENVIRON["NEW"];d=1;next}{print}' "$ENV_FILE" > "$tmp" \
    && chmod 600 "$tmp" && mv -f "$tmp" "$ENV_FILE" || { rm -f "$tmp"; return 1; }
  bash "$APP/scripts/setup-crontab.sh" >/dev/null 2>&1 9>&- || return 1
  if "$PM2_BIN" jlist 2>/dev/null 9>&- | grep -q '"CRON_SECRET"'; then
    CRON_SECRET="$1" "$PM2_BIN" restart alohascan --update-env >/dev/null 2>&1 9>&-
  else
    env -u CRON_SECRET "$PM2_BIN" restart alohascan >/dev/null 2>&1 9>&-
  fi
  "$PM2_BIN" save >/dev/null 2>&1 9>&-
  for _ in $(seq 1 "${WAIT_TRIES:-30}"); do accepted "$1" && return 0; sleep 2; done
  return 1
}

accepted "$OLD" || die "aplicația nu acceptă cheia actuală. Nu am schimbat nimic."
NEW_KEY=$(openssl rand -hex 32) && [ "${#NEW_KEY}" = 64 ] || die "nu am putut genera cheia."
undo() {
  trap - EXIT INT TERM HUP
  say "revin la cheia veche..."
  apply "$OLD" && say "revenit: cheia veche este activă." \
    || say "ATENȚIE: revenirea nu a reușit. Nu închide sesiunea și trimite acest text."
}
trap undo EXIT
trap 'exit 1' INT TERM HUP
say "schimb cheia cron-urilor"
apply "$NEW_KEY" || die "aplicația nu a acceptat cheia nouă."
[ "$(code "$OLD")" = 401 ] || die "cheia veche este încă acceptată."
trap - EXIT INT TERM HUP
say "OK: cheia nouă este activă în .env, crontab și aplicație. Cheia veche este refuzată."
