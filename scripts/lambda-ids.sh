#!/usr/bin/env bash
# scripts/lambda-ids.sh — λ (lambda Poisson) pe echipa + total, pentru o lista de fixture_id. DOAR SELECT (read-only).
# Rulare (o linie Termius):  cd /root/scannerv2 && git pull && bash scripts/lambda-ids.sh 1555434 1555435 1597972
# Fara argumente: foloseste ID-urile din lista Preferate de pe 29.11.2026.
# Sursa λ: ultima predictie din tabela predictions (lambda_home / lambda_away), ca in ml/daily_picks.py.
cd "$(dirname "$0")/.." || exit 1
if [ -z "${POSTGRES_URL:-}" ] && [ -f .env ]; then set -a; . ./.env; set +a; fi
if [ -z "${POSTGRES_URL:-}" ]; then echo "EROARE: POSTGRES_URL lipsa (.env)"; exit 1; fi
IDS="$*"; [ -z "$IDS" ] && IDS="1555434 1555435 1597972 1552242 1494813 1494817 1561976 1584479 1647674"
LIST=""; for i in $IDS; do case "$i" in ''|*[!0-9]*) echo "ID invalid: $i"; exit 1;; esac; LIST="$LIST,$i"; done; LIST="${LIST#,}"
BASE="FROM fixtures f LEFT JOIN LATERAL (SELECT lambda_home, lambda_away FROM predictions WHERE fixture_id=f.fixture_id ORDER BY updated_at DESC NULLS LAST, id DESC LIMIT 1) p ON TRUE WHERE f.fixture_id IN ($LIST)"
echo "=== λ pe meci: gazda | oaspete | total ==="
psql "$POSTGRES_URL" -X -q -P pager=off -c "SELECT f.fixture_id AS id, left(f.home_team_name,16) AS gazda, round(p.lambda_home::numeric,2) AS l_gazda, left(f.away_team_name,16) AS oaspete, round(p.lambda_away::numeric,2) AS l_oaspete, round((p.lambda_home+p.lambda_away)::numeric,2) AS total $BASE ORDER BY (p.lambda_home+p.lambda_away) DESC NULLS LAST"
echo "=== TOTAL pe toate evenimentele ==="
psql "$POSTGRES_URL" -X -q -P pager=off -c "SELECT count(*) AS meciuri, count(p.lambda_home) AS cu_lambda, round(sum(p.lambda_home)::numeric,2) AS suma_gazde, round(sum(p.lambda_away)::numeric,2) AS suma_oaspeti, round(sum(p.lambda_home+p.lambda_away)::numeric,2) AS suma_totala, round(avg(p.lambda_home+p.lambda_away)::numeric,2) AS medie_pe_meci $BASE"
