// Măsurătoare „În 15 min”: formula de acum (xG / forma echipelor, refăcută identic din api/utils/live-score.js) vs
// λ v2 × partea din goluri care se dă de obicei în următoarele 15 minute (cu factorul pentru cartonaș roșu). DOAR citește.
// Usage: node scripts/measure-next15.mjs [/cale/.env]
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';
import { calcNextGoalWindow } from '../api/utils/live-score.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=240000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = (t, p) => db.query(t, p), MIN = [15, 25, 35, 45, 55, 65, 75], pad = (v, n) => String(v).padStart(n);
const L = new Map((await q(`SELECT v.fixture_id, v.lambda_home AS vh, v.lambda_away AS va, h.home_team_id AS hid, h.away_team_id AS aid
    FROM lambda_v2 v JOIN fixtures_history h ON h.fixture_id = v.fixture_id`)).rows.map(r => [Number(r.fixture_id), r]));
// Forma = media golurilor din ultimele 10 meciuri acasă / în deplasare, dinainte de meci (ca getFormGoals din scanner)
const F = {};
(await q(`SELECT home_team_id AS h, away_team_id AS a, home_goals AS hg, away_goals AS ag, match_date AS d FROM fixtures_history
    WHERE status_short = 'FT' AND home_goals IS NOT NULL AND away_goals IS NOT NULL AND match_date > NOW() - INTERVAL '730 days' ORDER BY match_date`)).rows
  .forEach(r => { const d = Date.parse(r.d); (F['h' + r.h] = F['h' + r.h] || []).push([d, +r.hg]); (F['a' + r.a] = F['a' + r.a] || []).push([d, +r.ag]); });
const form = (k, d) => { const a = (F[k] || []).filter(x => x[0] < d).slice(-10); return a.length >= 3 ? a.reduce((s, x) => s + x[1], 0) / a.length || .35 : .35; };
const S = {}, red = {};
for (const k of MIN) (await q(`SELECT DISTINCT ON (s.fixture_id) s.fixture_id, s.elapsed, s.home_sot AS hs, s.away_sot AS as_, (COALESCE(s.home_xg,0) + COALESCE(s.away_xg,0))::float8 AS xg
    FROM live_stats s JOIN lambda_v2 v ON v.fixture_id = s.fixture_id WHERE s.elapsed BETWEEN $1 - 2 AND $1 ORDER BY s.fixture_id, s.elapsed DESC, s.recorded_at DESC`, [k])).rows
  .forEach(r => { S[r.fixture_id + '|' + k] = r; });
(await q(`SELECT e.fixture_id, e.team_id, e.elapsed FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%')`)).rows.forEach(r => { (red[r.fixture_id] = red[r.fixture_id] || []).push(r); });
const START = Date.parse('2026-12-01T00:00:00Z'), hist = createHistory(), T = [];
await eachMatch(q, (r, tl) => {
  const d = Date.parse(r.match_date);
  if (d < START) hist.add(r.h, r.a, tl); else if (tl && L.has(Number(r.fixture_id))) T.push({ id: Number(r.fixture_id), d, tl });
});
const rest = hist.rest(), win = m => (rest[m - 1] - rest[Math.min(m + 15, 89) - 1]) / 100;   // la 75: pana la 89', fara 90+
console.log('Partea din goluri in urmatoarele 15 minute: ' + MIN.map(m => m + ' -> ' + (100 * win(m)).toFixed(1) + '%').join(', '));
const f2 = (o, p) => (o > 1 ? .45 : o ? .7 : 1) * (p > 1 ? 1.4 : p ? 1.2 : 1);
const R = [];
for (const x of T) for (const m of MIN) {
  const s = S[x.id + '|' + m]; if (!s) continue;
  const l = L.get(x.id), mn = Number(s.elapsed), hs = Number(s.hs) || 0, as = Number(s.as_) || 0; let rh = 0, ra = 0;
  for (const c of red[x.id] || []) if (Number(c.elapsed) <= m) String(c.team_id) === String(l.hid) ? rh++ : ra++;
  const old = calcNextGoalWindow({ mn, txg: Number(s.xg) || 0, homeFormGoals: hs ? hs / mn * 9 : form('h' + l.hid, x.d), awayFormGoals: as ? as / mn * 9 : form('a' + l.aid, x.d) }, 15) / 100;
  const nw = 1 - Math.exp(-(Number(l.vh) * f2(rh, ra) + Number(l.va) * f2(ra, rh)) * win(m));
  R.push({ id: x.id, m, z: !x.tl.some(g => g[0] <= m), xg: Number(s.xg) > 0, old, nw, y: x.tl.some(g => g[0] > m && g[0] <= Math.min(m + 15, 89)) ? 1 : 0 });
}
const avg = (a, f) => a.reduce((s, v) => s + f(v), 0) / a.length, pc = v => (100 * v).toFixed(1);
function line(nm, a) {
  if (a.length < 40) return;
  const by = new Map(); a.forEach(r => { const d = (r.nw - r.y) ** 2 - (r.old - r.y) ** 2, c = by.get(r.id) || [0, 0]; c[0] += d; c[1]++; by.set(r.id, c); });
  const d = [...by.values()].map(c => c[0] / c[1]), md = avg(d, v => v), sd = Math.sqrt(avg(d, v => (v - md) ** 2));
  console.log(nm.padEnd(20) + pad(by.size, 6) + pad(pc(avg(a, r => r.y)), 7) + pad(pc(avg(a, r => r.old)), 8) + pad(pc(avg(a, r => r.nw)), 7) + pad(avg(a, r => (r.old - r.y) ** 2).toFixed(4), 9) + pad(avg(a, r => (r.nw - r.y) ** 2).toFixed(4), 8) + pad(md.toFixed(4), 9) + ' (' + (1.96 * sd / Math.sqrt(d.length)).toFixed(4) + ')');
}
console.log('\nsituatia           meciuri  real   veche   noua   Brier v  Brier n  noua-veche (marja)');
for (const m of MIN) line('minutul ' + m, R.filter(r => r.m === m));
for (const m of MIN) line('la 0-0, min ' + m, R.filter(r => r.m === m && r.z));
line('fara xG', R.filter(r => !r.xg)); line('cu xG', R.filter(r => r.xg)); line('TOTAL', R);
console.log('\nPe trepte: cand formula spune X, golul a cazut in 15 minute in Y\ntreapta     veche spune / real (obs)      noua spune / real (obs)');
for (const [a, b] of [[0, .15], [.15, .2], [.2, .25], [.25, .3], [.3, .35], [.35, .4], [.4, .45], [.45, .7]]) {
  const c = k => { const g = R.filter(r => r[k] >= a && r[k] < b); return g.length < 40 ? pad('-', 24) : pad(pc(avg(g, r => r[k])) + ' / ' + pc(avg(g, r => r.y)) + ' (' + g.length + ')', 24); };
  console.log((100 * a + '-' + Math.round(100 * b) + '%').padEnd(9) + c('old') + '   ' + c('nw'));
}
await db.end();
