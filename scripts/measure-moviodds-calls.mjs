// Simulare (DOAR citire): cate apeluri MoviOdds ar fi cerut fiecare zi. Un apel aduce toate meciurile, deci numaram
// minutele in care exista cel putin un meci 0-0, in joc, fara statistici la API-Football. Nu face nicio cerere la MoviOdds.
// Rulare din /root/scannerv2: node scripts/measure-moviodds-calls.mjs 2026-12-01 2026-12-27
import 'dotenv/config';
import pool, { query } from '/root/scannerv2/api/db.js';
import { ALLOWED_LEAGUE_IDS } from '/root/scannerv2/api/leagues.js';
import { fetchApiFootball, hasErrors } from '/root/scannerv2/api/utils/fetch-api.js';
import { readAction } from '/root/scannerv2/api/utils/action-score.js';

const [from = '2026-12-01', to = '2026-12-27'] = process.argv.slice(2).filter(a => /^\d{4}-\d\d-\d\d$/.test(a));
const FREE = 160, LITE = 1000, CAP = 50;
const rows = (await query(
  `SELECT h.fixture_id::int id, h.match_date d, (h.home_goals + h.away_goals)::int g, (v.lambda_home + v.lambda_away)::float8 lam,
          EXISTS (SELECT 1 FROM polymarket_links p WHERE p.fixture_id = h.fixture_id) pm,
          (SELECT MIN(e.elapsed) FROM match_events e WHERE e.fixture_id = h.fixture_id AND e.type = 'Goal' AND e.detail NOT ILIKE '%missed%')::int first
     FROM fixtures_history h LEFT JOIN lambda_v2 v ON v.fixture_id = h.fixture_id
    WHERE h.status_short = 'FT' AND h.match_date >= $1 AND h.match_date < $2 AND h.league_id = ANY($3::int[]) ORDER BY h.fixture_id`,
  [from, to, [...ALLOWED_LEAGUE_IDS]])).rows;
console.log(`${rows.length} meciuri din whitelist, ${from} - ${to}. Cereri API-Football: ${Math.ceil(rows.length / 20)}`);
const by = new Map(rows.map(r => [r.id, r]));
for (let i = 0; i < rows.length; i += 20) try {
  const j = await (await fetchApiFootball('/fixtures?ids=' + rows.slice(i, i + 20).map(r => r.id).join('-'), { prio: 1, signal: AbortSignal.timeout(60_000) })).json();
  if (hasErrors(j.errors)) throw new Error(JSON.stringify(j.errors).slice(0, 120));
  for (const m of j.response || []) {
    const r = by.get(m.fixture?.id), a = readAction(m.statistics, 0); if (!r) continue;
    r.has = !!a && a.shots + a.corners > 0;
    const goals = (m.events || []).filter(e => e.type === 'Goal' && !/missed/i.test(e.detail || '')).map(e => e.time?.elapsed).filter(Number.isFinite);
    if (goals.length) r.first = Math.min(...goals);
  }
} catch (e) { console.log('cerere esuata:', e.message); }

const miss = rows.filter(r => r.has === false), noMin = miss.filter(r => r.g > 0 && r.first == null).length;
console.log(`Fara statistici la API-Football: ${miss.length}; pe Polymarket: ${miss.filter(r => r.pm).length}; pe Polymarket cu λ >= 2.9: ${miss.filter(r => r.pm && r.lam >= 2.9).length}; cu gol, dar minut necunoscut (socotite pana la final): ${noMin}`);
const real = m => (m > 45 ? m + 17 : m);                 // pauza si prelungirile primei reprize
function perDay(list, cap) {
  const days = new Map(); for (let t = Date.parse(from); t < Date.parse(to); t += 86_400_000) days.set(new Date(t).toISOString().slice(0, 10), new Set());
  for (const r of list) {
    const ko = Math.round(new Date(r.d).getTime() / 60_000), end = Math.min(cap, r.first ?? 90);
    for (let m = 3; m < real(end); m++) days.get(new Date((ko + m) * 60_000).toISOString().slice(0, 10))?.add(ko + m);
  }
  return [...days].map(([d, s]) => [d, s.size]);
}
const S = [
  ['A. acum: tot ce e pe Polymarket, pana la gol', miss.filter(r => r.pm), 90],
  [`B. pe Polymarket, doar pana in minutul ${CAP}`, miss.filter(r => r.pm), CAP],
  ['C. doar pe Polymarket cu λ >= 2.9 (cam ce ajunge la bot), pana la gol', miss.filter(r => r.pm && r.lam >= 2.9), 90],
  [`D. ca C, doar pana in minutul ${CAP}`, miss.filter(r => r.pm && r.lam >= 2.9), CAP],
  ['E. maximul: tot whitelist-ul, pana la gol', miss, 90],
].map(([t, l, c]) => ({ t, x: perDay(l, c) }));
console.log(`\nApeluri pe zi, unul pe minut | Free = ${FREE}/zi (5000/luna) | Lite = ${LITE}/zi`);
for (const s of S) {
  const v = s.x.map(y => y[1]), sum = v.reduce((a, b) => a + b, 0), top = [...s.x].sort((a, b) => b[1] - a[1])[0];
  console.log(`${s.t}\n   media ${Math.round(sum / v.length)}/zi | maxim ${top[1]} (${top[0]}) | peste ${FREE}: ${v.filter(n => n > FREE).length} zile din ${v.length} | luna de 31 de zile: ${Math.round(sum / v.length * 31)}; la 2 minute: ${Math.round(sum / v.length * 31 / 2)}`);
}
console.log('\nzi | A | B | C | D | E');
S[0].x.forEach(([d], i) => console.log(`${d.slice(5)} ${['du', 'lu', 'ma', 'mi', 'jo', 'vi', 'sa'][new Date(d).getUTCDay()]} | ${S.map(s => s.x[i][1]).join(' | ')}`));
await pool.end(); process.exit(0);
