// Măsurătoare „Cine mai marchează” și „Încă un gol”: formula veche (λ clasic, scor, roșii, formă) vs λ v2 + timpul rămas.
// Meciurile cu λ v2 (de la 01.12.2026); partea de goluri rămase e învățată doar din meciurile dinainte. DOAR citește.
// Usage: node scripts/measure-live-goals.mjs [/cale/.env]
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p);
const L = new Map((await q(`SELECT v.fixture_id, v.lambda_home AS vh, v.lambda_away AS va, p.lambda_home AS lh, p.lambda_away AS la,
    p.home_score_rate AS rh, p.away_score_rate AS ra, h.home_team_id AS hid FROM lambda_v2 v JOIN predictions p ON p.fixture_id = v.fixture_id
    JOIN fixtures_history h ON h.fixture_id = v.fixture_id WHERE p.lambda_home > 0 AND p.lambda_away > 0`)).rows.map(r => [Number(r.fixture_id), r]));
const red = {};
(await q(`SELECT e.fixture_id, e.team_id, e.elapsed FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%')`)).rows.forEach(r => { (red[r.fixture_id] = red[r.fixture_id] || []).push(r); });
const START = Date.parse('2026-12-01T00:00:00Z'), hist = createHistory(), T = [];
await eachMatch(q, (r, tl) => {
  if (Date.parse(r.match_date) < START) hist.add(r.h, r.a, tl);
  else if (tl && L.has(Number(r.fixture_id))) T.push({ id: Number(r.fixture_id), h: r.h, a: r.a, tl });
});
const rest = hist.rest(), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), pad = (v, n) => String(v).padStart(n);
const MIN = [15, 30, 45, 60, 75, 85];
console.log(`Meciuri de test ${T.length}, cu cartonas rosu ${T.filter(x => red[x.id]).length}`);
console.log('Din goluri se dau dupa minutul: ' + MIN.map(m => m + ' -> ' + rest[m - 1] + '%').join(', '));
const G = new Map();
function put(k, x, y, p) {
  let g = G.get(k); if (!g) G.set(k, g = new Map());
  let c = g.get(x); if (!c) g.set(x, c = { n: 0, y: 0, p: [0, 0, 0], b: [0, 0, 0] });
  c.n++; c.y += y; p.forEach((v, i) => { c.p[i] += v; c.b[i] += (v - y) ** 2; });
}
for (const x of T) for (const m of MIN) {
  const l = L.get(x.id); let gh = 0, ga = 0, rdh = 0, rda = 0;
  for (const [t, s] of x.tl) if (t <= m) s === 'h' ? gh++ : ga++;
  for (const r of red[x.id] || []) if (Number(r.elapsed) <= m) String(r.team_id) === String(l.hid) ? rdh++ : rda++;
  const f = rest[m - 1] / 100, P = [];
  for (const s of ['h', 'a']) {
    const my = s === 'h' ? gh : ga, op = s === 'h' ? ga : gh, mr = s === 'h' ? rdh : rda, or = s === 'h' ? rda : rdh, d = my - op;
    const gs = d >= 2 ? .75 : d === 1 ? .9 : d === 0 ? 1 : d === -1 ? 1.15 : 1.25, rr = (mr >= 2 ? .45 : mr === 1 ? .7 : 1) * (or >= 2 ? 1.4 : or === 1 ? 1.2 : 1);
    const rate = s === 'h' ? l.rh : l.ra, form = rate == null ? 1 : clamp(1 + (Number(rate) - 50) / 500, .9, 1.1);
    const old = 1 - Math.exp(-Number(s === 'h' ? l.lh : l.la) * clamp((90 - m) / 90, .02, 1) * gs * rr * form);
    const v = Number(s === 'h' ? l.vh : l.va) * f, nw = 1 - Math.exp(-v), nr = 1 - Math.exp(-v * rr);
    const y = (s === 'h' ? x.h : x.a) > my ? 1 : 0, p = [old, nw, nr]; P.push(p);
    put('1 echipa, minutul ' + m, x.id, y, p);
    put('2 echipa, ' + (d === 0 ? 'egalitate' : d > 0 ? 'conduce' : 'pierde'), x.id, y, p);
    if (mr) put('3 echipa cu rosu', x.id, y, p); else if (or) put('3 adversar cu rosu', x.id, y, p);
  }
  put('4 inca un gol, min ' + m, x.id, x.h + x.a > gh + ga ? 1 : 0, [0, 1, 2].map(i => 1 - (1 - P[0][i]) * (1 - P[1][i])));
}
console.log('\n' + 'situatia'.padEnd(26) + 'meciuri  real | %veche  noua +rosu | Brier veche noua  +rosu | noua-veche (marja)');
for (const [k, g] of [...G].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) {
  let n = 0, y = 0; const p = [0, 0, 0], b = [0, 0, 0], d = [];
  for (const c of g.values()) { n++; y += c.y / c.n; c.p.forEach((v, i) => { p[i] += v / c.n; b[i] += c.b[i] / c.n; }); d.push((c.b[1] - c.b[0]) / c.n); }
  const md = d.reduce((s, v) => s + v, 0) / n, sd = Math.sqrt(d.reduce((s, v) => s + (v - md) ** 2, 0) / Math.max(1, n - 1));
  console.log(k.padEnd(26) + pad(n, 7) + pad((100 * y / n).toFixed(1), 6) + ' |' + p.map(v => pad((100 * v / n).toFixed(1), 6)).join('') + '  |' + b.map(v => pad((v / n).toFixed(4), 7)).join('') + ' |' + pad(md.toFixed(4), 8) + ' (' + (1.96 * sd / Math.sqrt(n)).toFixed(4) + ')');
}
await db.end();
