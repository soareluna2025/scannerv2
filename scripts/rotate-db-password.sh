#!/usr/bin/env bash
# rotate-db-password.sh — schimbă parola PostgreSQL a userului din POSTGRES_URL, fără să o afișeze.
#
# Rulare (o singură linie, ca root):
#   cd /root/scannerv2 && bash scripts/rotate-db-password.sh
#
# Pași: verifică parola actuală → parolă nouă aleatoare → ALTER ROLE → .env → restart PM2 → verifică
# că aplicația s-a reconectat la bază. La orice eroare revine singur la parola veche.
# Parola nouă există doar în .env pe server; deploy.yml o păstrează la fiecare deploy.
set -u
umask 077
APP="${APP:-/root/scannerv2}"
ENV_FILE="$APP/.env"
HEALTH="${HEALTH:-http://localhost:3000/health}"
PM2_BIN="${PM2_BIN:-$(cat /root/.pm2_bin 2>/dev/null || true)}"
[ -n "$PM2_BIN" ] || PM2_BIN=pm2
export PATH="/snap/bin:/usr/local/bin:/usr/bin:/bin:$(dirname "$PM2_BIN"):$PATH"
say() { echo "[parola] $*"; }
die() { echo "[parola] EROARE: $*" >&2; exit 1; }

for tool in psql openssl curl flock ss awk "$PM2_BIN"; do
  command -v "$tool" >/dev/null 2>&1 || die "lipsește comanda: $tool"
done

# Același lacăt ca auto-deploy.sh: niciun deploy automat în timpul schimbării.
exec 9>"${LOCK:-/tmp/auto-deploy.lock}"
flock -w 120 9 || die "un deploy automat este în curs. Încearcă din nou peste un minut."

grep -q 'EXISTING_POSTGRES_URL' "$APP/.github/workflows/deploy.yml" 2>/dev/null \
  || die "deploy.yml de pe server este vechi și ar pune la loc parola veche. Fă întâi deploy."
OLD_URL=$(grep '^POSTGRES_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
part() { printf '%s' "$OLD_URL" | sed -nE "s#^postgres(ql)?://([^:/@]+):([^@]+)@([^:/]+)(:([0-9]+))?/([A-Za-z0-9_]+)\$#\\$1#p"; }
DB_USER=$(part 2); OLD_PASS=$(part 3); DB_HOST=$(part 4); DB_PORT=$(part 6); DB_NAME=$(part 7)
DB_PORT="${DB_PORT:-5432}"
[ -n "$DB_USER" ] && [ -n "$OLD_PASS" ] && [ -n "$DB_NAME" ] || die "POSTGRES_URL din .env nu are forma așteptată."
[[ "$DB_USER" =~ ^[a-z_][a-z0-9_]*$ ]] || die "numele userului bazei nu este cel așteptat."
case "$DB_HOST" in localhost|127.0.0.1) ;; *) die "baza nu este pe acest server ($DB_HOST)." ;; esac

sql() { PGPASSWORD="$1" PGCONNECT_TIMEOUT=5 psql -w -X -q -tA -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME"; }
opens() { [ "$(echo 'SELECT 1' | sql "$1" 2>/dev/null)" = 1 ]; }
set_password() { printf "ALTER ROLE %s PASSWORD '%s';\n" "$DB_USER" "$2" | sql "$1" >/dev/null 2>&1; }
write_url() {   # înlocuiește doar linia POSTGRES_URL; restul .env rămâne la fel
  local tmp; tmp=$(mktemp "$APP/.env.XXXXXX") || return 1
  NEW_URL="$1" awk '/^POSTGRES_URL=/{if(!d)print "POSTGRES_URL=" ENVIRON["NEW_URL"];d=1;next}{print}' "$ENV_FILE" > "$tmp" \
    && chmod 600 "$tmp" && mv -f "$tmp" "$ENV_FILE" || { rm -f "$tmp"; return 1; }
}
restart_app() {   # $1 = URL. PM2 poate ține minte o valoare veche, care ar avea prioritate față de .env.
  if "$PM2_BIN" jlist 2>/dev/null | grep -q '"POSTGRES_URL"'; then
    POSTGRES_URL="$1" "$PM2_BIN" restart alohascan --update-env >/dev/null 2>&1 9>&-
  else
    env -u POSTGRES_URL "$PM2_BIN" restart alohascan >/dev/null 2>&1 9>&-
  fi
  "$PM2_BIN" save >/dev/null 2>&1 9>&-
}
app_connected() {   # $1 = parola, $2 = momentul dinaintea restartului
  # /health nu atinge baza, așa că se caută conexiunile acceptate ale procesului aplicației, nu ale unui cron.
  local pid ports
  for _ in $(seq 1 "${WAIT_TRIES:-30}"); do
    pid=$("$PM2_BIN" pid alohascan 2>/dev/null 9>&- | grep -E '^[1-9][0-9]*$' | head -1)
    ports=$(ss -tnpH state established "dport = :$DB_PORT" 2>/dev/null | grep "pid=${pid:-lipsa}," \
      | awk '{n=split($3,a,":"); print a[n]}' | paste -sd, -)
    if [ -n "$ports" ] && curl -sf -m 4 "$HEALTH" >/dev/null 2>&1 && [ "$(echo "SELECT count(*)>0 FROM pg_stat_activity
         WHERE usename=current_user AND client_port IN ($ports) AND backend_start>'$2'" | sql "$1" 2>/dev/null)" = t ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

opens "$OLD_PASS" || die "parola din .env nu deschide baza. Nu am schimbat nimic."
opens "parola-gresita-intentionat" && say "ATENȚIE: PostgreSQL acceptă orice parolă local (pg_hba.conf 'trust')."

NEW_PASS=$(openssl rand -hex 24) && [ "${#NEW_PASS}" = 48 ] || die "nu am putut genera parola."
NEW_URL="postgresql://$DB_USER:$NEW_PASS@$DB_HOST:$DB_PORT/$DB_NAME"

CHANGED=0
undo() {
  trap - EXIT INT TERM HUP
  [ "$CHANGED" = 1 ] || return 0
  say "revin la parola veche..."
  opens "$NEW_PASS" && set_password "$NEW_PASS" "$OLD_PASS"
  write_url "$OLD_URL"; restart_app "$OLD_URL"
  opens "$OLD_PASS" && say "revenit: parola veche este activă, aplicația a fost repornită." \
    || say "ATENȚIE: revenirea nu a reușit. Nu închide sesiunea și trimite acest text."
}
trap undo EXIT
trap 'exit 1' INT TERM HUP

say "schimb parola userului $DB_USER"
CHANGED=1
set_password "$OLD_PASS" "$NEW_PASS" || die "PostgreSQL a refuzat schimbarea."
opens "$NEW_PASS" || die "parola nouă nu deschide baza."
write_url "$NEW_URL" || die "nu am putut scrie .env."
SINCE=$(echo 'SELECT clock_timestamp()' | sql "$NEW_PASS")
restart_app "$NEW_URL"
app_connected "$NEW_PASS" "$SINCE" || die "aplicația nu s-a reconectat la bază în 60 s."
CHANGED=0
trap - EXIT INT TERM HUP

say "OK: parola nouă este activă, .env este actualizat, aplicația este conectată la bază."
opens "$OLD_PASS" && say "ATENȚIE: parola veche încă deschide baza!" || say "OK: parola veche este refuzată."
LEFT=$(grep -rlIF --exclude-dir={node_modules,.git,logs,backups,deploy-backups,scannerv2-backups} -e "$OLD_PASS" \
  ${SEARCH:-/root /etc /home /var/spool/cron} 2>/dev/null | head -20)
[ -n "$LEFT" ] && { say "fișiere de pe server care mai conțin parola veche (nu mai e valabilă):"; echo "$LEFT" | sed 's/^/  - /'; }
LISTEN=$(ss -ltnH "sport = :$DB_PORT" 2>/dev/null | awk '{print $4}' | grep -vE '^(127\.|\[::1\])' | sort -u | tr '\n' ' ')
[ -n "$LISTEN" ] && say "ATENȚIE: baza ascultă și în afara serverului: $LISTEN" || say "OK: baza ascultă doar local."
exit 0
