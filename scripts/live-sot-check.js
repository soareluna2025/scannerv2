// scripts/live-sot-check.js — DIAGNOSTIC (read-only): ajung statisticile (SOT) in /fixtures?live=all si in live_stats?
// Raspunde la: de ce λ dinamic de pe cartonas vede 0 sutaturi pe poarta?
// Rulare (o linie):  cd /root/scannerv2 && git pull && node scripts/live-sot-check.js arezzo
//   (argument = parte din numele unei echipe; fara argument = primele 15 meciuri live)
// Face 1 apel API-Football (/fixtures?live=all) + SELECT-uri. Nu scrie nimic.
import 'dotenv/config';
import { fetchApiFootball } from '../api/utils/fetch-api.js';
import pool, { query } from '../api/db.js';

const filt = (process.argv[2] || '').toLowerCase();
const stat = (st, idx, type) => {
  const t = st?.[idx]?.statistics;
  if (!Array.isArray(t)) return null;
  const e = t.find(s => s.type === type);
  return e ? e.value : null;
};

async function main() {
  if (!process.env.POSTGRES_URL) { console.error('POSTGRES_URL lipseste (.env)'); process.exit(1); }
  const j = await (await fetchApiFootball('/fixtures?live=all')).json();
  const all = j.response || [];
  let list = all.filter(m => !filt || `${m.teams?.home?.name} ${m.teams?.away?.name}`.toLowerCase().includes(filt));
  if (!filt) list = list.slice(0, 15);
  console.log(`live=all: ${all.length} meciuri live; afisez ${list.length}${filt ? ` (filtru "${filt}")` : ''}`);
  let withStats = 0;
  for (const m of all) if (Array.isArray(m.statistics) && m.statistics.length) withStats++;
  console.log(`din ele cu "statistics" in raspunsul live=all: ${withStats}/${all.length}\n`);
  for (const m of list) {
    const id = m.fixture?.id;
    const st = m.statistics;
    console.log(`#${id} ${m.teams?.home?.name} ${m.goals?.home}-${m.goals?.away} ${m.teams?.away?.name} | min ${m.fixture?.status?.elapsed} ${m.fixture?.status?.short}`);
    console.log(`  live=all.statistics: ${Array.isArray(st) ? `${st.length} echipe` : 'LIPSA'} | SOT ${stat(st, 0, 'Shots on Goal')}-${stat(st, 1, 'Shots on Goal')} | sut total ${stat(st, 0, 'Total Shots')}-${stat(st, 1, 'Total Shots')} | xG ${stat(st, 0, 'expected_goals')}-${stat(st, 1, 'expected_goals')}`);
    const r = (await query('SELECT elapsed, home_goals, away_goals, home_sot, away_sot, home_shots, away_shots, home_xg, away_xg, recorded_at FROM live_stats WHERE fixture_id=$1 ORDER BY recorded_at DESC LIMIT 1', [id])).rows[0];
    console.log(r
      ? `  live_stats (ultimul rand): min ${r.elapsed} | SOT ${r.home_sot}-${r.away_sot} | sut ${r.home_shots}-${r.away_shots} | xG ${r.home_xg}-${r.away_xg} | acum ${Math.round((Date.now() - new Date(r.recorded_at)) / 1000)} s`
      : '  live_stats: niciun rand pentru acest meci');
  }
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
