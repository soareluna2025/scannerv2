#!/bin/bash
# ============================================================================
#  table-freshness.sh — VERIFICATOR DE PROASPĂȚIME A TABELELOR (read-only).
#  Pentru fiecare tabel important: când s-a scris ultima dată, câte rânduri noi
#  au intrat în ultimele 24h, și dacă vârsta ultimei scrieri depășește pragul.
#  Status: OK | STALE (prea vechi) | EMPTY (fără rânduri) | ERR (tabel/coloană lipsă).
#  Scopul: un tabel care se oprește (ex. `injuries`, înghețat din 22.05.2026) apare
#  în ziua în care s-a oprit, nu după luni.
#  Credențiale DB EXCLUSIV din .env (POSTGRES_URL) — nicio parolă în output.
#  Rulare:  cd /root/scannerv2 && bash scripts/table-freshness.sh
#  Opțiuni (variabile de mediu): APP_DIR, ENV_FILE, PGURL (pentru teste).
#  Exit: 0 = totul OK; 1 = există STALE/EMPTY/ERR (util pentru cron/alertă).
# ============================================================================
APP_DIR="${APP_DIR:-/root/scannerv2}"
ENV_FILE="${ENV_FILE:-${APP_DIR}/.env}"
if [ -z "${PGURL:-}" ]; then
  set -a; . "${ENV_FILE}" 2>/dev/null; set +a
  PGURL="${POSTGRES_URL:-}"
fi
if [ -z "${PGURL}" ]; then echo "POSTGRES_URL lipsește — abort."; exit 2; fi

# tabel | coloană-timp | prag maxim (ore) | notă
# Pragurile sunt estimări după ritmul cron-urilor; se ajustează aici fără alt cod.
TABLES='
cron_logs|ran_at|2|cron la ~5 min
prematch_enrichment_log|executed_at|6|enrichment prematch
prematch_data|collected_at|6|date prematch
fixtures|updated_at|30|meciuri viitoare (collect-daily)
fixtures_history|match_date|72|meciuri terminate (umplere cu întârziere)
live_stats|created_at|48|statistici live
match_snapshots|created_at|30|scanner live
predictions|created_at|30|predicții zilnice
prediction_log|created_at|30|jurnal predicții
pre_match_snapshots|created_at|30|snapshot prematch
ngp_shadow|created_at|30|jurnal NGP în umbră
odds|collected_at|48|cote
standings|updated_at|48|clasamente
form_stats|updated_at|48|formă
league_stats|updated_at|48|statistici ligă
elo_ratings|updated_at|72|Elo
leagues|updated_at|48|ligi
player_stats|created_at|72|statistici jucători
injuries|created_at|168|indisponibili (rar: majoritatea meciurilor n-au)
api_markers|created_at|30|markeri API
referee_stats|updated_at|168|arbitri
teams_stats|updated_at|48|statistici echipe (zilnic, 07:00)
top_scorers|updated_at|168|golgheteri
ml_features|computed_at|168|feature-uri ML
'

printf "TABLE FRESHNESS — %s\n" "$(date '+%Y-%m-%d %H:%M:%S')"
printf "%-24s %-8s %10s %8s %10s  %s\n" TABEL STATUS VARSTA_ORE PRAG_ORE RANDURI_24H NOTA
ok=0; bad=0
while IFS='|' read -r tbl col max note; do
  [ -z "${tbl}" ] && continue
  out=$(psql "${PGURL}" -X -tA -F'|' -v ON_ERROR_STOP=1 -P pager=off -c \
    "SELECT round((extract(epoch FROM (now() - max(${col}::timestamptz) FILTER (WHERE ${col}::timestamptz <= now())))/3600)::numeric,1), count(*) FILTER (WHERE ${col}::timestamptz > now() - interval '24 hours'), count(*) FROM ${tbl}" 2>/dev/null)
  if [ $? -ne 0 ] || [ -z "${out}" ]; then
    st="ERR"; age="-"; n24="-"
  else
    age=$(echo "${out}" | cut -d'|' -f1); n24=$(echo "${out}" | cut -d'|' -f2); tot=$(echo "${out}" | cut -d'|' -f3)
    if [ "${tot}" = "0" ] || [ -z "${age}" ]; then st="EMPTY"; age="-"
    elif awk "BEGIN{exit !(${age} > ${max})}"; then st="STALE"
    else st="OK"; fi
  fi
  printf "%-24s %-8s %10s %8s %10s  %s\n" "${tbl}" "${st}" "${age}" "${max}" "${n24}" "${note}"
  if [ "${st}" = "OK" ]; then ok=$((ok+1)); else bad=$((bad+1)); fi
done <<< "$(echo "${TABLES}" | sed '/^$/d')"

echo ""
echo "REZUMAT: ${ok} OK, ${bad} cu probleme (STALE/EMPTY/ERR)."
[ "${bad}" -eq 0 ]
