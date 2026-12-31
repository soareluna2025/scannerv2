#!/bin/bash
# scripts/backup-db.sh — copia de rezervă a bazei: pe server și pe GitHub. Zilnic 03:30 (setup-crontab.sh).
#   1. o singură arhivă cu toată baza (pg_dump -Fc), verificată prin citire completă;
#   2. ultimele 7 nopți rămân în /root/backups;
#   3. arhiva urcă în repo-ul privat scannerv2-backups, ca fișier atașat (Releases), nu în git:
#      acolo limita e 2 GB pe fișier și nu se adună istoric (git ținea 17 GB și refuza fișierele peste 100 MB).
# Tabelele noi intră singure. Rămân doar cu structura, fără date, cele care se refac sau se cer din nou (SKIP_DATA).
# Starea pentru AlohaAdmin: /var/log/alohascan-backup.json; generated_at = ultima copie întreagă ajunsă și pe GitHub.
# Restaurare: pg_restore -h 127.0.0.1 -U alohascan -d elefant --clean --if-exists --no-owner -t NUME_TABEL arhiva.dump
# Parola bazei vine din .env, tokenul GitHub din /root/.github_backup_token; niciunul nu apare în comenzi sau jurnal.
set -uo pipefail
umask 077

APP_DIR="${APP_DIR:-/root/scannerv2}"
OUT_DIR="${BACKUP_OUT:-/root/backups}"
STATE="${BACKUP_STATE:-/var/log/alohascan-backup.json}"
DB_NAME="${BACKUP_DB:-elefant}" DB_USER="${BACKUP_USER:-alohascan}" DB_HOST="${BACKUP_HOST:-127.0.0.1}"
export BACKUP_TOKEN_FILE="${BACKUP_TOKEN_FILE:-/root/.github_backup_token}"
KEEP=7 PART=""
SKIP_DATA=(prematch_data match_snapshots pre_match_snapshots live_stats_backup api_markers ml_features)

log() { echo "[Backup $(date '+%F %T')] $*"; }
state() { python3 "$APP_DIR/scripts/backup_upload.py" state "$STATE" "$@" || log "WARN: starea pentru admin nu s-a scris"; }
fail() { log "ERROR: $1"; [ -n "$PART" ] && rm -f "$PART"; state error "$1"; exit 1; }

exec 9>"${BACKUP_LOCK:-/var/lock/alohascan-backup.lock}" && flock -n 9 || { log "ERROR: o altă copie rulează deja"; exit 1; }
mkdir -p "$OUT_DIR" || fail "folderul copiilor nu se poate crea"
( . "$APP_DIR/scripts/db-env.sh" ) 2>/dev/null || fail "parola bazei lipsește din .env"
. "$APP_DIR/scripts/db-env.sh"

NAME="alohascan-$(date +%F-%H%M).dump" FILE="$OUT_DIR/$NAME" PART="$OUT_DIR/$NAME.part"
rm -f "$OUT_DIR"/*.part
ARGS=(); for t in "${SKIP_DATA[@]}"; do ARGS+=("--exclude-table-data=$t"); done

log "Start: $NAME"
pg_dump -U "$DB_USER" -h "$DB_HOST" -d "$DB_NAME" -Fc --no-owner --no-acl "${ARGS[@]}" -f "$PART" || fail "copierea bazei nu a reușit"
pg_restore -f /dev/null "$PART" || fail "arhiva nu se poate citi până la capăt"
LIST=$(pg_restore -l "$PART")
N=$(grep -c ' TABLE DATA ' <<<"$LIST")
for t in fixtures_history lambda_v2 transmit_matches transmit_settings polymarket_links elo_history; do
  grep -q " TABLE DATA [^ ]* $t " <<<"$LIST" || fail "tabelul $t lipsește din copie"
done
mv "$PART" "$FILE" || fail "arhiva nu s-a putut salva"
log "Arhiva e întreagă: $N tabele, $(du -h "$FILE" | cut -f1)"

# Se șterge doar după o copie bună: rămân ultimele 7 (arhivele noi; folderele vechi 20xx-xx-xx pleacă după 7 zile).
ls -1 "$OUT_DIR" | grep -E '^alohascan-[0-9-]+\.dump$' | sort | head -n -$KEEP | while read -r f; do rm -f "$OUT_DIR/$f"; done
LIMIT=$(date -d "-$KEEP days" +%F)
ls -1 "$OUT_DIR" | grep -E '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' | while read -r d; do [[ "$d" < "$LIMIT" ]] && rm -rf "${OUT_DIR:?}/$d"; done

# De trei ori, cu pauză: noaptea nu e nimeni să o reia.
SENT=1
for try in 1 2 3; do
  if MSG=$(python3 "$APP_DIR/scripts/backup_upload.py" upload "$FILE" "$KEEP" 2>&1); then SENT=0; break; fi
  log "WARN: încercarea $try: $MSG"; [ $try -lt 3 ] && sleep "${BACKUP_PAUSE:-120}"
done
if [ $SENT -eq 0 ]; then
  log "$MSG"
  state ok "$NAME" "$(stat -c %s "$FILE")" "$N"
  log "Gata! Copia e pe server și pe GitHub."
else
  log "ERROR: pe GitHub nu a ajuns: $MSG"
  state local "$NAME" "$(stat -c %s "$FILE")" "$N" "pe GitHub nu a ajuns: $MSG"
  exit 1
fi
