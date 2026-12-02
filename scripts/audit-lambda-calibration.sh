#!/usr/bin/env bash
# ================================================================
#  AlohaScan — Audit calibrare λ (DOAR CITIRE): λ prezis vs goluri reale
#  Rulare pe VPS (fără pager, rezultat în fișier):
#    PAGER=cat PSQL_PAGER=cat bash scripts/audit-lambda-calibration.sh > /tmp/audit2.txt 2>&1; cat /tmp/audit2.txt
#  Opțional: DAYS=60 (fereastra de meciuri terminate, default 60)
#  Sesiune PostgreSQL read-only: nicio scriere posibilă. Exclude liga 10 (amicale).
# ================================================================
set -euo pipefail

DAYS="${DAYS:-60}"
ENV_FILE="/root/scannerv2/.env"

[ -f "$ENV_FILE" ] || { echo "EROARE: $ENV_FILE nu există." >&2; exit 1; }
POSTGRES_URL=$(grep '^POSTGRES_URL=' "$ENV_FILE" | cut -d= -f2-)
[ -n "$POSTGRES_URL" ] || { echo "EROARE: POSTGRES_URL lipsește din .env" >&2; exit 1; }

export PGPASSWORD=$(echo "$POSTGRES_URL" | sed 's|.*://[^:]*:\([^@]*\)@.*|\1|')
export PGUSER=$(echo "$POSTGRES_URL" | sed 's|.*://\([^:]*\):.*|\1|')
export PGHOST=$(echo "$POSTGRES_URL" | sed 's|.*@\([^:/]*\).*|\1|')
export PGPORT=$(echo "$POSTGRES_URL" | sed 's|.*:\([0-9]*\)/.*|\1|')
export PGDATABASE=$(echo "$POSTGRES_URL" | sed 's|.*/\([^?]*\).*|\1|')
export PGOPTIONS='-c default_transaction_read_only=on'

q() {
  echo
  echo "── $1"
  psql -X -v ON_ERROR_STOP=0 -c "$2" 2>&1 || true
}

# Baza comună: predicții cu λ, meciuri terminate din ultimele $DAYS zile, fără amicale
BASE="SELECT p.fixture_id, p.league_id, COALESCE(p.source,'NULL') AS sursa,
             p.lambda_home, p.lambda_away, p.lambda_total, p.over25_prob,
             (fh.home_goals + fh.away_goals) AS goluri
        FROM predictions p
        JOIN fixtures_history fh ON fh.fixture_id = p.fixture_id
       WHERE fh.status_short IN ('FT','AET','PEN')
         AND fh.home_goals IS NOT NULL AND fh.away_goals IS NOT NULL
         AND p.lambda_total IS NOT NULL
         AND COALESCE(p.league_id,0) <> 10
         AND fh.match_date >= NOW() - INTERVAL '$DAYS days'"

echo "================================================================"
echo " AUDIT CALIBRARE λ — $(date '+%d.%m.%Y %H:%M') — ultimele $DAYS zile, meciuri terminate"
echo "================================================================"

q "A. Pe sursă: λ total mediu vs goluri reale medii (bias = λ - real; ideal ≈ 0)" \
  "WITH b AS ($BASE)
   SELECT sursa, COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale,
          ROUND(AVG(lambda_total) - AVG(goluri),2) AS bias
     FROM b GROUP BY sursa ORDER BY meciuri DESC;"

q "B. Pe interval de λ total (toate sursele): cât greșește când λ e mare" \
  "WITH b AS ($BASE)
   SELECT CASE WHEN lambda_total < 2 THEN '1) <2.0'
               WHEN lambda_total < 3 THEN '2) 2.0-3.0'
               WHEN lambda_total < 4 THEN '3) 3.0-4.0'
               WHEN lambda_total < 5 THEN '4) 4.0-5.0'
               ELSE '5) >=5.0' END AS interval_lambda,
          COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale,
          ROUND(AVG(lambda_total) - AVG(goluri),2) AS bias,
          ROUND(100.0 * AVG((goluri >= 3)::int),1) AS pct_real_over25,
          ROUND(AVG(over25_prob),1) AS pct_prezis_over25
     FROM b GROUP BY 1 ORDER BY 1;"

q "C. Pe interval de λ, doar sursa NULL (enrich/match) vs collect-daily" \
  "WITH b AS ($BASE)
   SELECT sursa,
          CASE WHEN lambda_total < 3 THEN '1) <3.0'
               WHEN lambda_total < 4 THEN '2) 3.0-4.0'
               ELSE '3) >=4.0' END AS interval_lambda,
          COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale
     FROM b WHERE sursa IN ('NULL','collect-daily') GROUP BY 1,2 ORDER BY 1,2;"

q "D. Ligile cu cel mai mare bias pozitiv (min. 8 meciuri): unde λ e cel mai umflat" \
  "WITH b AS ($BASE)
   SELECT league_id, COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale,
          ROUND(AVG(lambda_total) - AVG(goluri),2) AS bias
     FROM b GROUP BY league_id HAVING COUNT(*) >= 8
    ORDER BY bias DESC LIMIT 15;"

q "E. Cupele/ligile problemă cunoscute (81, 209, 45): λ vs real" \
  "WITH b AS ($BASE)
   SELECT league_id, COUNT(*) AS meciuri,
          ROUND(AVG(lambda_total),2) AS lambda_mediu,
          ROUND(AVG(goluri),2) AS goluri_reale
     FROM b WHERE league_id IN (81,209,45) GROUP BY league_id ORDER BY league_id;"

q "F. lambda_v2 (λ nou de pe cartonașe) vs predictions vs real, pe ACELEAȘI meciuri" \
  "WITH b AS ($BASE)
   SELECT COUNT(*) AS meciuri_comune,
          ROUND(AVG(b.lambda_total),2) AS lambda_predictions,
          ROUND(AVG(v.lambda_home + v.lambda_away),2) AS lambda_v2,
          ROUND(AVG(b.goluri),2) AS goluri_reale,
          ROUND(AVG(b.lambda_total) - AVG(b.goluri),2) AS bias_predictions,
          ROUND(AVG(v.lambda_home + v.lambda_away) - AVG(b.goluri),2) AS bias_v2
     FROM b JOIN lambda_v2 v ON v.fixture_id = b.fixture_id;"

q "G. Același test F doar unde predictions are λ >= 4" \
  "WITH b AS ($BASE)
   SELECT COUNT(*) AS meciuri,
          ROUND(AVG(b.lambda_total),2) AS lambda_predictions,
          ROUND(AVG(v.lambda_home + v.lambda_away),2) AS lambda_v2,
          ROUND(AVG(b.goluri),2) AS goluri_reale
     FROM b JOIN lambda_v2 v ON v.fixture_id = b.fixture_id
    WHERE b.lambda_total >= 4;"

q "H. Acoperire lambda_v2: câte predicții viitoare λ>4 au și rând în lambda_v2" \
  "SELECT COUNT(*) AS predictii_lambda_peste_4,
          COUNT(v.fixture_id) AS au_lambda_v2
     FROM predictions p LEFT JOIN lambda_v2 v ON v.fixture_id = p.fixture_id
    WHERE p.lambda_total > 4 AND p.match_date >= NOW() AND p.match_date <= NOW() + INTERVAL '4 days';"

echo
echo "================================================================"
echo " Gata. Nicio scriere efectuată (sesiune read-only)."
echo "================================================================"
