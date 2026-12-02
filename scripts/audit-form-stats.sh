#!/usr/bin/env bash
# ================================================================
#  AlohaScan — Audit calitate form_stats / predictions (DOAR CITIRE)
#  Rulare pe VPS: cd /root/scannerv2 && git pull && bash scripts/audit-form-stats.sh
#  Opțional: LEAGUE=81 bash scripts/audit-form-stats.sh   (default 81 = DFB Pokal)
#            FIXTURE=1648358 bash scripts/audit-form-stats.sh
#  Sesiune PostgreSQL read-only: nicio scriere posibilă.
# ================================================================
set -euo pipefail

LEAGUE="${LEAGUE:-81}"
FIXTURE="${FIXTURE:-1648358}"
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

echo "================================================================"
echo " AUDIT form_stats / predictions — $(date '+%d.%m.%Y %H:%M') — liga $LEAGUE, fixture $FIXTURE"
echo "================================================================"

q "1. league_stats pentru liga $LEAGUE (dacă lipsește => shrinkage SĂRIT în enrich.js)" \
  "SELECT league_id, league_name, season, total_matches, avg_home_goals, avg_away_goals, updated_at FROM league_stats WHERE league_id = $LEAGUE;"

q "2. Câte ligi din fixtures_history NU au league_stats valid (avg_home/away > 0)" \
  "SELECT COUNT(DISTINCT fh.league_id) AS ligi_fara_league_stats
     FROM fixtures_history fh
     LEFT JOIN league_stats ls ON ls.league_id = fh.league_id AND ls.avg_home_goals > 0 AND ls.avg_away_goals > 0
    WHERE fh.status_short = 'FT' AND fh.season >= 2025 AND ls.league_id IS NULL;"

q "3. Cele mai active ligi fără league_stats valid (sezon >= 2025)" \
  "SELECT fh.league_id, COUNT(*) AS meciuri_ft
     FROM fixtures_history fh
     LEFT JOIN league_stats ls ON ls.league_id = fh.league_id AND ls.avg_home_goals > 0 AND ls.avg_away_goals > 0
    WHERE fh.status_short = 'FT' AND fh.season >= 2025 AND ls.league_id IS NULL
    GROUP BY fh.league_id ORDER BY meciuri_ft DESC LIMIT 15;"

q "4. Meciul $FIXTURE — rândul din predictions" \
  "SELECT fixture_id, home_team, away_team, league_id, lambda_home, lambda_away, lambda_total, h2h_sample, source, created_at, updated_at
     FROM predictions WHERE fixture_id = $FIXTURE;"

q "5. form_stats pentru echipele meciului $FIXTURE (liga $LEAGUE)" \
  "SELECT fs.team_id, fs.league_id, fs.season, fs.avg_scored_home, fs.avg_conceded_home, fs.avg_scored_away, fs.avg_conceded_away, fs.last5_home, fs.last5_away, fs.updated_at
     FROM form_stats fs
     JOIN fixtures f ON f.fixture_id = $FIXTURE AND fs.team_id IN (f.home_team_id, f.away_team_id)
    WHERE fs.league_id = $LEAGUE ORDER BY fs.team_id, fs.season;"

q "6. Meciurile REALE (fixtures_history) din liga $LEAGUE pentru cele 2 echipe — baza adevărată a mediilor" \
  "SELECT fh.fixture_id, fh.season, fh.match_date::date AS data, fh.home_team_name, fh.home_goals, fh.away_goals, fh.away_team_name
     FROM fixtures_history fh
     JOIN fixtures f ON f.fixture_id = $FIXTURE
    WHERE fh.league_id = $LEAGUE AND fh.status_short = 'FT'
      AND (fh.home_team_id IN (f.home_team_id, f.away_team_id) OR fh.away_team_id IN (f.home_team_id, f.away_team_id))
    ORDER BY fh.match_date DESC LIMIT 20;"

q "7. form_stats: rânduri cu 0 pe TOATE cele 4 medii (zero = lipsă confundată cu dată)" \
  "SELECT COUNT(*) AS total,
          COUNT(*) FILTER (WHERE COALESCE(avg_scored_home,0)=0 AND COALESCE(avg_conceded_home,0)=0 AND COALESCE(avg_scored_away,0)=0 AND COALESCE(avg_conceded_away,0)=0) AS toate_zero,
          COUNT(*) FILTER (WHERE avg_scored_home = 0 OR avg_conceded_home = 0 OR avg_scored_away = 0 OR avg_conceded_away = 0) AS macar_un_zero,
          COUNT(*) FILTER (WHERE avg_scored_home >= 4 OR avg_scored_away >= 4) AS medie_scoruri_ge_4
     FROM form_stats WHERE season >= 2026;"

q "8. form_stats: sezoane duplicate per echipă+ligă (risc season=getFullYear() din scanner.js)" \
  "SELECT season, COUNT(*) AS randuri FROM form_stats GROUP BY season ORDER BY season DESC LIMIT 6;"

q "9. predictions viitoare cu lambda_total > 4 (ultimele 3 zile ± 4 zile), pe sursă" \
  "SELECT COALESCE(source,'NULL') AS sursa, COUNT(*) AS predictii, ROUND(AVG(lambda_total),2) AS medie_lambda_total, MAX(lambda_total) AS max_lambda_total
     FROM predictions
    WHERE lambda_total > 4 AND match_date >= NOW() - INTERVAL '3 days' AND match_date <= NOW() + INTERVAL '4 days'
    GROUP BY 1 ORDER BY 2 DESC;"

q "10. Distribuția surselor în predictions (ultimele 30 zile)" \
  "SELECT COALESCE(source,'NULL') AS sursa, COUNT(*) AS predictii, ROUND(AVG(lambda_total),2) AS medie_lambda_total
     FROM predictions WHERE match_date >= NOW() - INTERVAL '30 days' GROUP BY 1 ORDER BY 2 DESC;"

q "11. Top 15 lambda_total cele mai mari, viitoare (să vedem dacă 4.64 e izolat)" \
  "SELECT fixture_id, home_team, away_team, league_id, lambda_home, lambda_away, lambda_total, h2h_sample, COALESCE(source,'NULL') AS sursa
     FROM predictions WHERE match_date >= NOW() - INTERVAL '1 day' AND match_date <= NOW() + INTERVAL '4 days'
    ORDER BY lambda_total DESC NULLS LAST LIMIT 15;"

echo
echo "================================================================"
echo " Gata. Nicio scriere efectuată (sesiune read-only)."
echo "================================================================"
