#!/bin/bash
# ============================================================================
#  setup-crontab.sh — instalează COMPLET crontab-ul AlohaScan (idempotent).
#
#  • Citește CRON_SECRET din /root/scannerv2/.env și îl injectează în headerul
#    `x-cron-secret` al FIECĂRUI apel /api/cron/* (guard din server.js).
#  • REPLACE total al crontab-ului utilizatorului (echo | crontab -) → lista de
#    mai jos devine CANONICĂ. Orice cron care NU e aici va fi ȘTERS din crontab.
#  • Secretul NU e în repo: e citit din .env LA RULARE. (Apare însă în
#    `crontab -l` pe VPS — acceptabil pe un VPS root privat.)
#
#  Rulează O SINGURĂ DATĂ pe VPS, după deploy SAU după ce adaugi un cron nou aici:
#     bash scripts/setup-crontab.sh
# ============================================================================

set -e
APP_DIR="/root/scannerv2"

# 1. Citește secretul din .env (KEY=VALUE). Fail-fast dacă lipsește → NU scriem
#    un crontab fără auth (ar lăsa endpoint-urile expuse / ar primi 401).
set -a
. "${APP_DIR}/.env"
set +a
if [ -z "${CRON_SECRET}" ]; then
  echo "EROARE: CRON_SECRET lipsește din ${APP_DIR}/.env — abort." >&2
  exit 1
fi

mkdir -p "${APP_DIR}/logs"
HDR="x-cron-secret: ${CRON_SECRET}"
BASE="http://localhost:3000"
LOG="${APP_DIR}/logs/cron.log"

# 2. Construiește crontab-ul complet. Fiecare apel /api/cron/* trimite headerul.
#    learning-analysis = POST; collect-venues/coaches = --max-time 120;
#    train_model.py = Python (sursează .env la run pt conexiunea DB).
NEW_CRONTAB=$(cat <<EOF
# ── AlohaScan crontab — GENERAT de scripts/setup-crontab.sh (nu edita manual) ──
# Oprite 26.12.2026 (Vlad): cazarma-router (scria a doua oara date deja salvate), collect-wc-qualifiers si collect-national-history
# (Mondialul 2026 s-a incheiat), fetch-uefa-coefficients (nu il citeste nimic). Fisierele si datele raman; se pot reporni de aici.
*/5 * * * * curl -sf -H "${HDR}" ${BASE}/api/cron/prematch-enrichment >> ${LOG} 2>&1
30 0 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/auto-predict >> ${LOG} 2>&1
0 2 * * * curl -sf -H "${HDR}" ${BASE}/api/update-results >> ${LOG} 2>&1
# PIT safety-net: fixture-urile noi terminate primesc pit_* (score7/6/confidence) în ml_features.
# 02:30, DUPĂ update-results (02:00). Reluabil (doar pit_players_n IS NULL) → delta zilnic = secunde.
30 2 * * * cd ${APP_DIR} && node scripts/pit-recompute.js --years=2025-2027 --batch=1000 >> ${APP_DIR}/logs/pit-recompute-daily.log 2>&1
5 2 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-squads >> ${LOG} 2>&1
0 23 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-finished >> ${LOG} 2>&1
0 6 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-daily >> ${LOG} 2>&1
# Seara, doar meciurile programate: ore schimbate, amânări, și a doua șansă dacă dimineața nu a mers.
0 18 * * * curl -sf -H "${HDR}" "${BASE}/api/cron/collect-daily?only=upcoming" >> ${LOG} 2>&1
# teams_stats zilnic: echipele cu meci in 3 zile, 1 apel /teams/statistics per echipa (~1-2k apeluri/zi). 07:00, DUPA collect-daily (06:00).
0 7 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-teams-stats >> ${LOG} 2>&1
# injuries (indisponibili) pentru meciurile din urmatoarele 24h: 1 apel/meci, throttle 6h. 07:30 si 16:30.
30 7,16 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-injuries >> ${LOG} 2>&1
0 1 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-top-scorers >> ${LOG} 2>&1
30 1 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/collect-players-season >> ${LOG} 2>&1
0 4 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/league-stats >> ${LOG} 2>&1
0 4 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/coach-stats >> ${LOG} 2>&1
30 4 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/referee-stats >> ${LOG} 2>&1
# referee-extended — metrici arbitru extinși (card_bias_score, over 3.5/4.5 cartonașe,
# yellow H1/H2, home/away/draw WR) din match_events. Sursă = DB/CPU, ZERO apeluri API →
# limit generos (200) pt refresh săptămânal complet. 04:45, DUPĂ referee-stats (04:30).
45 4 * * * curl -sf -H "${HDR}" "${BASE}/api/cron/referee-extended?limit=200" >> ${LOG} 2>&1
# build-ml-features — materializează ml_features (driver = predictions NOT EXISTS ml_features,
# INNER JOIN fixtures_history). DEPINDE de fixtures_history proaspăt: meciurile FT de ieri intră
# în fixtures_history abia la referee-stats (04:30). Mutat de la 03:00 → 05:00 (DUPĂ referee-stats
# 04:30, ÎNAINTE de train 05:30), altfel rula pe fixtures_history vechi → scria 0 rânduri.
0 5 * * * curl -sf -H "${HDR}" ${BASE}/api/cron/build-ml-features >> ${LOG} 2>&1
# Optimizare DB — VACUUM (ANALYZE) rapid pe tabelele mari, zilnic 04:45 (după backup 03:30, înainte de train 05:30).
45 4 * * * curl -sf -H "${HDR}" "${BASE}/api/cron/optimize-db?mode=rapid" >> ${LOG} 2>&1
30 3 * * * curl -sf --max-time 120 -H "${HDR}" ${BASE}/api/cron/collect-venues >> ${LOG} 2>&1
45 3 * * * curl -sf --max-time 120 -H "${HDR}" ${BASE}/api/cron/collect-coaches >> ${LOG} 2>&1
30 3 * * * curl -sf -X POST -H "${HDR}" ${BASE}/api/cron/learning-analysis >> ${LOG} 2>&1
0 5 * * 0 curl -sf -H "${HDR}" ${BASE}/api/cron/recalibrate-tables >> ${LOG} 2>&1
30 5 * * 0 curl -sf -H "${HDR}" ${BASE}/api/cron/calibrate-live >> ${LOG} 2>&1
# ELO: rebuild COMPLET luni 04:30 (fără query param) + backfill INCREMENTAL zilnic 05:00 (mode=backfill).
30 4 * * 1 curl -sf -H "${HDR}" ${BASE}/api/cron/build-elo >> ${LOG} 2>&1
0 5 * * * curl -sf -H "${HDR}" "${BASE}/api/cron/build-elo?mode=backfill" >> ${LOG} 2>&1
0 3 1 * * curl -sf -H "${HDR}" ${BASE}/api/cron/cleanup-settings >> ${APP_DIR}/ml/cleanup.log 2>&1
30 3 * * * /root/scripts/backup-db.sh >> /var/log/alohascan-backup.log 2>&1
# WHITELIST ML: regenerează ml/allowed_leagues.json din api/leagues.js (sursă unică)
# ÎNAINTE de fiecare antrenare → Python-ul antrenează exclusiv pe ligile oficiale.
30 5 * * * cd ${APP_DIR} && set -a && . ${APP_DIR}/.env && set +a && node scripts/export-allowed-leagues.mjs && python3 ml/train_model.py >> ${APP_DIR}/ml/train.log 2>&1
30 6 * * * cd /root/scannerv2 && node scripts/export-allowed-leagues.mjs && python3 -u ml/train_live_v2.py >> /root/.pm2/logs/train-live-v2.log 2>&1
50 6 * * * cd /root/scannerv2 && node scripts/export-allowed-leagues.mjs && python3 -u ml/calibrate.py >> /root/scannerv2/logs/calibrate.log 2>&1 && python3 -u ml/gg_calibrate_isotonic.py >> /root/scannerv2/logs/gg-calibrate.log 2>&1
# Ponturile Zilei → public/daily_picks.json (08:00, DUPĂ auto-predict 00:30 + build-ml-features 05:00 + calibrate 06:50).
*/10 * * * * cd ${APP_DIR} && set -a && . ${APP_DIR}/.env && set +a && python3 ml/daily_picks.py --write >> ${APP_DIR}/logs/daily-picks.log 2>&1
# λ STATIC NOU (rating-uri atac/aparare) -> lambda_v2, doar pt cartonase. La 6h (20 min) + dupa collect-daily 06:00; valoarea se ingheata la start; lipsa = fallback λ curat.
20 */6 * * * cd ${APP_DIR} && set -a && . ${APP_DIR}/.env && set +a && node scripts/export-allowed-leagues.mjs && python3 -u ml/lambda_v2_daily.py >> ${APP_DIR}/logs/lambda-v2.log 2>&1
# λ CU JUCATORI -> lambda_players: DOAR aduna date pentru comparatie (nu apare nicaieri). La 35, dupa λ v2; prioritate mica.
35 */6 * * * cd ${APP_DIR} && set -a && . ${APP_DIR}/.env && set +a && flock -n /tmp/lambda-players.lock nice -n 15 python3 -u ml/lambda_players_daily.py >> ${APP_DIR}/logs/lambda-players.log 2>&1
# RAPORT DE STARE (read-only) -> branch GitHub `reports` (nu declanseaza deploy). 07:10 (dupa lambda_v2 06:20 si cron-urile de dimineata) + 19:10.
10 7,19 * * * cd ${APP_DIR} && bash scripts/publish-report.sh >> ${APP_DIR}/logs/publish-report.log 2>&1
*/30 * * * * cd ${APP_DIR} && /snap/bin/node --env-file=${APP_DIR}/.env api/cron/polymarket-sync.js >> ${APP_DIR}/logs/polymarket-sync.log 2>&1
# PRETUL Over 0.5 pe Polymarket, minut cu minut, pentru meciurile terminate -> polymarket_price_history. DOAR pentru masurat regulile botului (niciodata in λ/ML).
12 * * * * cd ${APP_DIR} && flock -n /tmp/polymarket-history.lock /snap/bin/node --env-file=${APP_DIR}/.env api/cron/polymarket-history.js >> ${APP_DIR}/logs/polymarket-history.log 2>&1
# AUTO-DEPLOY pull-based (înlocuiește dependența de GitHub Actions SSH): la 1 min VPS-ul verifică origin/main
# și se actualizează singur (rollback automat dacă /health pică). flock = fără rulări suprapuse.
* * * * * flock -n /tmp/auto-deploy.lock bash ${APP_DIR}/scripts/auto-deploy.sh >> ${APP_DIR}/logs/auto-deploy.log 2>&1
# ALERTE pe Telegram: ce s-a oprit și ce și-a revenit. Fără cheie (scripts/set-telegram.sh) nu trimite nimic.
*/5 * * * * cd ${APP_DIR} && flock -n /tmp/alohascan-alerts.lock /snap/bin/node --env-file=${APP_DIR}/.env scripts/alerts.mjs >> ${APP_DIR}/logs/alerts.log 2>&1
# WATCHDOG: dacă /health nu răspunde (2 verificări) → pm2 restart alohascan.
*/5 * * * * bash ${APP_DIR}/scripts/watchdog.sh >> ${APP_DIR}/logs/watchdog.log 2>&1
EOF
)

# 3. Aplică (REPLACE total).
echo "$NEW_CRONTAB" | crontab -

# 4. Verifică.
echo "Crontab AlohaScan instalat. Total linii: $(crontab -l | wc -l)"
echo "Linii active (fără comentarii/goale): $(crontab -l | grep -vcE '^\s*#|^\s*$')"
# Cheia NU se afișează: ieșirea ajunge în jurnalul GitHub Actions, public la un repo public.
echo "--- crontab -l (cheia ascunsă) ---"
crontab -l | sed -E 's/(x-cron-secret: )[^"]+/\1***/g'
