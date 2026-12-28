// Masuratoarea zilei (Vlad, 28.12.2026): meciurile alese pentru bot fata de cele nealese de pe Polymarket. DOAR citeste; merge si in timpul meciurilor.
// node masoara-azi.mjs [AAAA-LL-ZZ] [id,id,...]   (fara id-uri: cele 10 din 28.12)
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2', req = createRequire(APP + '/package.json'), pg = req('pg');
if (!process.env.POSTGRES_URL) req('dotenv').config({ path: APP + '/.env', quiet: true });
const { createPriceHistory } = await import(APP + '/api/utils/price-history.js');
const DAY = process.argv[2] || '2026-12-28';
const MINE = new Set((process.argv[3] || '1585435,1585425,1585428,1588539,1585431,1588536,1585429,1588533,1575586,1575584').split(',').map(Number));
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=60000' });
await db.connect();
const rows = (await db.query(`SELECT f.fixture_id::int id, l.slug, f.match_date, f.home_team_name h, f.away_team_name a, (v.lambda_home + v.lambda_away)::float lam,
    x.home_goals fh, x.away_goals fa, s.home_goals sh, s.away_goals sa, s.minute, s.status_short st
  FROM fixtures f JOIN polymarket_links l ON l.fixture_id = f.fixture_id LEFT JOIN lambda_v2 v ON v.fixture_id = f.fixture_id
  LEFT JOIN fixtures_history x ON x.fixture_id = f.fixture_id AND x.status_short = 'FT' LEFT JOIN match_snapshots s ON s.fixture_id = f.fixture_id
  WHERE (f.match_date AT TIME ZONE 'Europe/Berlin')::date = $1::date AND f.match_date < now() ORDER BY f.match_date`, [DAY])).rows;
await db.end();
const job = createPriceHistory({ query: async () => ({ rows: [] }) }), c = p => (p == null ? '  -' : String(Math.round(p * 100)).padStart(3) + 'c');
const LIMIT = 0.88, SCORED = 0.985, sec = m => (m <= 45 ? m : m + 18) * 60, minute = s => (s <= 47 * 60 ? Math.min(45, Math.round(s / 60)) : s <= 63 * 60 ? 45 : Math.round(s / 60) - 18);
async function one(r) {
  const done = r.fh != null, h = done ? r.fh : r.sh, a = done ? r.fa : r.sa, out = { ...r, done, goals: h == null ? null : h + a, score: h == null ? '?' : `${h}-${a}` };
  let d; try { d = await job.read({ match_date: r.match_date, slug: r.slug }); } catch (e) { return { ...out, err: e.message }; }
  if (!d.token) return { ...out, err: 'fara piata Over 0.5' };
  const P = d.secs.map((s, i) => [s, d.prices[i]]).sort((x, y) => x[0] - y[0]);
  for (const [s, p] of P) if (s <= 60) out.start = p;
  // Golul = primul pret de la care ramane peste 98,5c (doar daca stim ca s-a marcat).
  let g = -1; if (out.goals > 0) for (let i = P.length - 1; i >= 0 && P[i][1] >= SCORED; i--) if (P[i][0] > 0) g = i;
  out.goal = g >= 0 ? minute(P[g][0]) : null;
  const before = P.filter(([s], i) => s > 60 && (g < 0 || i < g)).filter(([s]) => s <= sec(90));
  out.min = before.length ? Math.min(...before.map(x => x[1])) : null;
  const b = before.find(([s, p]) => s <= sec(55) && p + 0.01 <= LIMIT); out.buy = b ? minute(b[0]) : null;
  return out;
}
const all = []; for (let i = 0; i < rows.length; i += 5) all.push(...await Promise.all(rows.slice(i, i + 5).map(one)));
const line = r => `${String(r.lam?.toFixed(2) ?? '  - ').padStart(4)} | ${(r.h + ' - ' + r.a).slice(0, 38).padEnd(38)} | ${r.score.padEnd(4)} ${(r.done ? 'final' : r.st ? `${r.st} ${r.minute ?? ''}'` : 'fara scor').padEnd(9)} | ${r.err || `start ${c(r.start)} | cel mai jos la 0-0 ${c(r.min)} | gol ${r.goal != null ? r.goal + "'" : r.goals === 0 ? 'inca nu' : '?'} | la 88c: ${r.buy != null ? 'min ' + r.buy + ' -> ' + (r.goals > 0 ? 'CASTIGAT' : r.done ? 'PIERDUT' : 'in joc') : 'nu a cumparat'}`}`;
for (const [name, S] of [['ALESE PENTRU BOT', all.filter(r => MINE.has(r.id))], ['NEALESE', all.filter(r => !MINE.has(r.id))]]) {
  S.sort((x, y) => (y.lam || 0) - (x.lam || 0)); console.log(`\n== ${name}: ${S.length} meciuri incepute`); S.forEach(r => console.log(line(r)));
  const F = S.filter(r => r.done), B = S.filter(r => r.buy != null), W = B.filter(r => r.goals > 0), L = B.filter(r => r.done && r.goals === 0);
  console.log(`Terminate ${F.length} | cu gol ${F.filter(r => r.goals > 0).length} | 0-0: ${F.filter(r => !r.goals).length} | 2+ goluri ${F.filter(r => r.goals > 1).length}`);
  console.log(`Cumparari posibile la 88c, pana in minutul 55: ${B.length} | castigate ${W.length} | pierdute ${L.length} | in joc ${B.length - W.length - L.length}`);
}
console.log('\nPretul e cel observat pe minut, plus 1c; minutul e aproximativ. Botul tine un singur pariu odata, deci n-ar fi luat toate cumpararile.');
