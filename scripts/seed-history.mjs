// Aduce din API-Football meciurile FT ale ligilor adăugate 24.12.2026 în fixtures_history (1 apel / ligă / sezon).
// Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && node scripts/seed-history.mjs
import { query } from '../api/db.js';

const LEAGUES = [41,42,43,50,51,110,183,206,301,322,384,407,408,417,496,542,551,559,561,720,730,731,738,757,1019,1156];
const SEASONS = [2022, 2023, 2024, 2025, 2026];
const KEY = process.env.API_FOOTBALL_KEY || process.env.FOOTBALL_API_KEY || process.env.APIFOOTBALL_KEY;
if (!KEY) { console.error('EROARE: cheia API-Football lipsește din .env'); process.exit(1); }

let total = 0, errors = 0;
for (const league of LEAGUES) {
  const counts = [];
  for (const season of SEASONS) {
    try {
      const r = await fetch(`https://v3.football.api-sports.io/fixtures?league=${league}&season=${season}&status=FT-AET-PEN`,
        { headers: { 'x-apisports-key': KEY }, signal: AbortSignal.timeout(30000) });
      const d = await r.json();
      const errs = d.errors && Object.keys(d.errors).length ? JSON.stringify(d.errors) : null;
      if (!r.ok || errs) throw new Error(errs || `HTTP ${r.status}`);
      let n = 0;
      for (const fx of d.response || []) {
        const h = fx.goals?.home, a = fx.goals?.away;
        if (h == null || a == null) continue;
        await query(
          `INSERT INTO fixtures_history
             (fixture_id, league_id, season, home_team_id, home_team_name,
              away_team_id, away_team_name, match_date, status_short, home_goals, away_goals)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (fixture_id) DO NOTHING`,
          [fx.fixture.id, league, season, fx.teams.home.id, fx.teams.home.name,
           fx.teams.away.id, fx.teams.away.name, fx.fixture.date, fx.fixture.status.short, h, a]);
        n++;
      }
      counts.push(`${season}:${n}`); total += n;
    } catch (e) { counts.push(`${season}:EROARE`); errors++; console.error(league, season, e.message); }
    await new Promise(res => setTimeout(res, 300));
  }
  console.log(`liga ${league} → ${counts.join('  ')}`);
}
console.log(`GATA: ${total} meciuri citite, ${errors} erori`);
process.exit(errors ? 1 : 0);
