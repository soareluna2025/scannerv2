#!/usr/bin/env bash
# ================================================================
#  AlohaScan — Audit calibrare PROBABILITĂȚI (Over 1.5 / Over 2.5 / GG) (DOAR CITIRE)
#  Rulare pe VPS (fără pager, rezultat în fișier):
#    PAGER=cat PSQL_PAGER=cat bash /tmp/audit-prob-calibration.sh > /tmp/audit3.txt 2>&1; cat /tmp/audit3.txt
#  Opțional: DAYS=60 (fereastra de meciuri terminate, default 60)
#  Sesiune PostgreSQL read-only: nicio scriere posibilă. Exclude liga 10 (amicale).
#
#  IMPORTANT: separă rândurile create ÎNAINTE de start ("pre") de cele create după start
#  ("live": λ dinamic calculat în meci, nu e o predicție pre-meci). Auditul anterior nu le-a separat.
# ================================================================
set -euo pipefail

DAYS="${DAYS:-60}"
ENV_FILE="${ENV_FILE:-/root/scannerv2/.env}"

if [ -z "${PGDATABASE:-}" ]; then
  [ -f "$ENV_FILE" ] || { echo "EROARE: $ENV_FILE nu există." >&2; exit 1; }
  POSTGRES_URL=$(grep '^POSTGRES_URL=' "$ENV_FILE" | cut -d= -f2-)
  [ -n "$POSTGRES_URL" ] || { echo "EROARE: POSTGRES_URL lipsește din .env" >&2; exit 1; }
  export PGPASSWORD=$(echo "$POSTGRES_URL" | sed 's|.*://[^:]*:\([^@]*\)@.*|\1|')
  export PGUSER=$(echo "$POSTGRES_URL" | sed 's|.*://\([^:]*\):.*|\1|')
  export PGHOST=$(echo "$POSTGRES_URL" | sed 's|.*@\([^:/]*\).*|\1|')
  export PGPORT=$(echo "$POSTGRES_URL" | sed 's|.*:\([0-9]*\)/.*|\1|')
  export PGDATABASE=$(echo "$POSTGRES_URL" | sed 's|.*/\([^?]*\).*|\1|')
fi
export PGOPTIONS='-c default_transaction_read_only=on'

q() {
  echo
  echo "── $1"
  psql -X -v ON_ERROR_STOP=0 -c "$2" 2>&1 || true
}

# Baza comună. pre = rând creat înainte de start (sau fără created_at).
BASE="SELECT COALESCE(p.source,'NULL') AS sursa,
             (p.created_at IS NULL OR p.created_at <= fh.match_date) AS pre,
             p.league_id, p.lambda_total, p.over15_prob, p.over25_prob, p.gg_prob,
             (fh.home_goals + fh.away_goals) AS goluri,
             ((fh.home_goals + fh.away_goals) >= 2)::int AS y15,
             ((fh.home_goals + fh.away_goals) >= 3)::int AS y25,
             (fh.home_goals > 0 AND fh.away_goals > 0)::int AS ygg
        FROM predictions p
        JOIN fixtures_history fh ON fh.fixture_id = p.fixture_id
       WHERE fh.status_short IN ('FT','AET','PEN')
         AND fh.home_goals IS NOT NULL AND fh.away_goals IS NOT NULL
         AND p.lambda_total IS NOT NULL
         AND COALESCE(p.league_id,0) <> 10
         AND fh.match_date >= NOW() - INTERVAL '$DAYS days'"

echo "================================================================"
echo " AUDIT CALIBRARE PROBABILITĂȚI — $(date '+%d.%m.%Y %H:%M') — ultimele $DAYS zile"
echo "================================================================"

q "A. Pre-meci vs creat DUPĂ start, pe sursă: λ mediu vs goluri reale (refacere corectă a auditului 2)" \
  "WITH b AS ($BASE)
   SELECT sursa, CASE WHEN pre THEN 'pre-meci' ELSE 'dupa-start' END AS moment,
          COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale,
          ROUND(AVG(lambda_total) - AVG(goluri),2) AS bias
     FROM b GROUP BY 1,2 ORDER BY 1,2;"

q "B. DOAR pre-meci: pe sursă și interval λ" \
  "WITH b AS ($BASE)
   SELECT sursa,
          CASE WHEN lambda_total < 3 THEN '1) <3.0'
               WHEN lambda_total < 4 THEN '2) 3.0-4.0'
               ELSE '3) >=4.0' END AS interval_lambda,
          COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale,
          ROUND(AVG(lambda_total) - AVG(goluri),2) AS bias
     FROM b WHERE pre AND sursa IN ('NULL','collect-daily') GROUP BY 1,2 ORDER BY 1,2;"

q "C. Brier pe piață (pre-meci, pe sursă). skill>0 = mai bun decât rata medie constantă" \
  "WITH b AS ($BASE)
   SELECT sursa, 'Over 1.5' AS piata, COUNT(*) AS n,
          ROUND(AVG(over15_prob)::numeric,1) AS pct_prezis, ROUND(100.0*AVG(y15),1) AS pct_real,
          ROUND(AVG(POWER(over15_prob/100.0 - y15, 2))::numeric,4) AS brier,
          ROUND((AVG(y15)*(1-AVG(y15)))::numeric,4) AS brier_constant,
          ROUND((1 - AVG(POWER(over15_prob/100.0 - y15, 2)) / NULLIF(AVG(y15)*(1-AVG(y15)),0))::numeric,3) AS skill
     FROM b WHERE pre AND over15_prob IS NOT NULL GROUP BY sursa
   UNION ALL
   SELECT sursa, 'Over 2.5', COUNT(*),
          ROUND(AVG(over25_prob)::numeric,1), ROUND(100.0*AVG(y25),1),
          ROUND(AVG(POWER(over25_prob/100.0 - y25, 2))::numeric,4),
          ROUND((AVG(y25)*(1-AVG(y25)))::numeric,4),
          ROUND((1 - AVG(POWER(over25_prob/100.0 - y25, 2)) / NULLIF(AVG(y25)*(1-AVG(y25)),0))::numeric,3)
     FROM b WHERE pre AND over25_prob IS NOT NULL GROUP BY sursa
   UNION ALL
   SELECT sursa, 'GG', COUNT(*),
          ROUND(AVG(gg_prob)::numeric,1), ROUND(100.0*AVG(ygg),1),
          ROUND(AVG(POWER(gg_prob/100.0 - ygg, 2))::numeric,4),
          ROUND((AVG(ygg)*(1-AVG(ygg)))::numeric,4),
          ROUND((1 - AVG(POWER(gg_prob/100.0 - ygg, 2)) / NULLIF(AVG(ygg)*(1-AVG(ygg)),0))::numeric,3)
     FROM b WHERE pre AND gg_prob IS NOT NULL GROUP BY sursa
   ORDER BY 2, 1;"

q "D. Calibrare Over 2.5 (pre-meci): prezis vs real pe trepte de 10 puncte, toate sursele" \
  "WITH b AS ($BASE)
   SELECT (FLOOR(over25_prob/10)*10)::int AS treapta_prezis,
          COUNT(*) AS n,
          ROUND(AVG(over25_prob)::numeric,1) AS pct_prezis,
          ROUND(100.0*AVG(y25),1) AS pct_real,
          ROUND((AVG(over25_prob) - 100.0*AVG(y25))::numeric,1) AS diferenta
     FROM b WHERE pre AND over25_prob IS NOT NULL GROUP BY 1 ORDER BY 1;"

q "E. Calibrare Over 1.5 (pre-meci): prezis vs real pe trepte de 10 puncte, toate sursele" \
  "WITH b AS ($BASE)
   SELECT (FLOOR(over15_prob/10)*10)::int AS treapta_prezis,
          COUNT(*) AS n,
          ROUND(AVG(over15_prob)::numeric,1) AS pct_prezis,
          ROUND(100.0*AVG(y15),1) AS pct_real,
          ROUND((AVG(over15_prob) - 100.0*AVG(y15))::numeric,1) AS diferenta
     FROM b WHERE pre AND over15_prob IS NOT NULL GROUP BY 1 ORDER BY 1;"

q "F. Calibrare GG (pre-meci): prezis vs real pe trepte de 10 puncte, toate sursele" \
  "WITH b AS ($BASE)
   SELECT (FLOOR(gg_prob/10)*10)::int AS treapta_prezis,
          COUNT(*) AS n,
          ROUND(AVG(gg_prob)::numeric,1) AS pct_prezis,
          ROUND(100.0*AVG(ygg),1) AS pct_real,
          ROUND((AVG(gg_prob) - 100.0*AVG(ygg))::numeric,1) AS diferenta
     FROM b WHERE pre AND gg_prob IS NOT NULL GROUP BY 1 ORDER BY 1;"

q "G. Brier Over 2.5 pe interval de λ (pre-meci): unde se strică calibrarea" \
  "WITH b AS ($BASE)
   SELECT CASE WHEN lambda_total < 2 THEN '1) <2.0'
               WHEN lambda_total < 3 THEN '2) 2.0-3.0'
               WHEN lambda_total < 4 THEN '3) 3.0-4.0'
               ELSE '4) >=4.0' END AS interval_lambda,
          COUNT(*) AS n,
          ROUND(AVG(over25_prob)::numeric,1) AS pct_prezis,
          ROUND(100.0*AVG(y25),1) AS pct_real,
          ROUND(AVG(POWER(over25_prob/100.0 - y25, 2))::numeric,4) AS brier
     FROM b WHERE pre AND over25_prob IS NOT NULL GROUP BY 1 ORDER BY 1;"

q "H. Cine mai consumă probabilitățile: există tabele de calibrare / model_weights?" \
  "SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
      AND (table_name ILIKE '%calib%' OR table_name ILIKE '%weight%' OR table_name ILIKE '%recal%')
    ORDER BY 1;"

echo
echo "================================================================"
echo " Gata. Nicio scriere efectuată (sesiune read-only)."
echo "================================================================"
