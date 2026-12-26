// Măsurătoare (DOAR citire): „Încă un gol”, „În 15 min” și „Cine mai marchează” ar fi mai exacte dacă ar ține cont și de SCOR?
// acum = liveGoalP din app-state.js (λ v2 × partea de goluri rămasă × roșii) · nou = istoricul la același scor și minut,
// potrivit pe λ v2 (liveHistoryLam, aceleași puteri și reper, fără nimic ales aici) × roșii · mix = media lor.
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
req('dotenv').config({ path: APP + '/.env' });
const { eachMatch, createHistory, MAX_GOALS } = await import(APP + '/api/utils/live-history.js');
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p);
const L = new Map((await q('SELECT fixture_id, lambda_home::float8 AS lh, lambda_away::float8 AS la, match_date FROM lambda_v2')).rows.map(r => [Number(r.fixture_id), { ...r, t: new Date(r.match_date).getTime() }]));
const start = [...L.values()].reduce((a, r) => Math.min(a, r.t), Infinity);
const hist = createHistory(), test = [], cov = new Map();
await eachMatch(q, (r, tl) => {
  if (new Date(r.match_date).getTime() < start) return hist.add(r.h, r.a, tl);
  const l = L.get(Number(r.fixture_id)), id = Number(r.league_id);
  if (!l) return;
  if (r.h + r.a) { const c = cov.get(id) || [0, 0]; c[0]++; if (tl) c[1]++; cov.set(id, c); }
  if (tl) test.push({ f: Number(r.fixture_id), tl, id, l, red: [] });
});
const T = test.filter(x => { const c = cov.get(x.id); return c && c[0] >= 5 && c[1] / c[0] >= 0.95; });
const by = new Map(T.map(x => [x.f, x]));
(await q(`SELECT e.fixture_id, e.elapsed, CASE WHEN e.team_id = h.home_team_id THEN 0 WHEN e.team_id = h.away_team_id THEN 1 END AS s
            FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id JOIN fixtures_history h ON h.fixture_id = e.fixture_id
           WHERE e.type = 'Card' AND e.detail ~* 'red|second yellow'`)).rows.forEach(r => { const x = by.get(Number(r.fixture_id)); if (x && r.s != null) x.red.push([Number(r.elapsed), Number(r.s)]); });
const H = hist.result(), rest = hist.rest();
console.log(`Test ${T.length} meciuri cu λ v2, dupa ${new Date(start).toISOString().slice(0, 10)}; cu cartonas rosu: ${T.filter(x => x.red.length).length}`);

const tailP = (mu, k) => { let t = Math.exp(-mu), s = t; for (let i = 1; i < k; i++) { t *= mu / i; s += t; } return 1 - s; };
const clamp = p => Math.min(0.995, Math.max(0.005, p)), P = l => 1 - Math.exp(-l), K = (own, opp) => (own > 1 ? .45 : own ? .7 : 1) * (opp > 1 ? 1.4 : opp ? 1.2 : 1);
const MIN = [10, 20, 30, 45, 55, 65, 75, 82], rows = [];
let noHist = 0;
T.forEach((x, i) => { for (const m of MIN) {
  let h = 0, a = 0; for (const [k, s] of x.tl) if (k <= m) s === 'h' ? h++ : a++;
  const R = [0, 0]; for (const [k, s] of x.red) if (k <= m) R[s]++;
  const r = rest[m - 1] / 100, end = rest[88] / 100, w = m <= 74 ? r - rest[m + 14] / 100 : r - end * (1 - Math.min(1, (m - 75) / 6));
  const kh = K(R[0], R[1]), ka = K(R[1], R[0]), lh = x.l.lh * kh, la = x.l.la * ka, l0 = x.l.lh + x.l.la;
  const p0 = h + a <= MAX_GOALS ? H[h + '-' + a]?.['over' + (h + a) + '5']?.[m - 1] : null;
  if (p0 == null) { noHist++; continue; }
  const mu = -Math.log(1 - clamp(p0 / 100)) * (l0 / 2.8) ** 0.75 * (lh + la) / l0, sh = lh / (lh + la), old = (lh + la) * r;
  const later = x.tl.filter(g => g[0] > m), y = [later.length > 0, later.some(g => g[0] <= m + 15 || m >= 75), later.some(g => g[1] === 'h'), later.some(g => g[1] === 'a')];
  const a0 = [P(old), P((lh + la) * w), P(lh * r), P(la * r)], n0 = [P(mu), P(mu * w / r), P(mu * sh), P(mu * (1 - sh))];
  ['1 inca un gol', '2 in 15 min', '3 gazdele', '4 oaspetii'].forEach((t, j) => rows.push({ i, m, t, y: y[j] ? 1 : 0, p: [a0[j], n0[j], (a0[j] + n0[j]) / 2], s: h + a === 0 ? '0-0' : h === a ? 'egal cu goluri' : Math.abs(h - a) === 1 ? 'diferenta 1' : 'diferenta 2+', l: l0, red: R[0] + R[1] > 0 }));
} });
console.log(`Cazuri ${rows.length / 4}, fara istoric la scorul lor: ${noHist}`);
const M = ['acum', 'nou', 'mix'], pad = (v, n) => String(v).padStart(n);
function table(title, key, list) {
  const G = new Map();
  for (const r of list) { const k = key(r), c = G.get(k) || { n: 0, y: 0, p: [0, 0, 0], b: [0, 0, 0] }; G.set(k, c); c.n++; c.y += r.y; r.p.forEach((v, j) => { c.p[j] += v; c.b[j] += (v - r.y) ** 2; }); }
  console.log('\n' + title + '\n' + ''.padEnd(16) + ' cazuri  real |' + M.map(s => pad(s, 6)).join('') + ' | Brier (mai mic = mai bun)');
  for (const [k, c] of [...G].sort((a, b) => a[0] < b[0] ? -1 : 1)) if (c.n >= 40)
    console.log(k.padEnd(16) + pad(c.n, 7) + pad((c.y / c.n * 100).toFixed(1), 6) + ' |' + c.p.map(p => pad((p / c.n * 100).toFixed(1), 6)).join('') + ' |' + c.b.map(b => ' ' + (b / c.n).toFixed(4)).join(''));
}
const one = rows.filter(r => r.t[0] === '1');
table('1) Pe intrebare', r => r.t, rows);
table('2) Inca un gol, pe scor', r => r.s, one);
table('3) In 15 min, pe scor', r => r.s, rows.filter(r => r.t[0] === '2'));
table('4) Inca un gol, pe minut', r => 'min ' + r.m, one);
table('5) Inca un gol, pe λ', r => r.l < 2.5 ? 'λ sub 2.5' : r.l < 2.9 ? 'λ 2.5-2.9' : r.l < 3.3 ? 'λ 2.9-3.3' : 'λ 3.3+', one);
table('6) Inca un gol, la 0-0 cu λ de la 2.9, pe minut', r => 'min ' + r.m, one.filter(r => r.s === '0-0' && r.l >= 2.9));
table('7) Inca un gol, cu cartonas rosu', r => r.red ? 'cu rosu' : 'fara rosu', one);
let seed = 7; const rnd = () => { let t = (seed = (seed + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const mid = T.map(x => x.l.t).sort((a, b) => a - b)[Math.floor(T.length / 2)];
console.log('\n8) Diferenta de Brier fata de „acum” (minus = mai bine), marja 95%');
for (const [name, list] of [...['1', '2', '3', '4'].map(k => [rows.find(r => r.t[0] === k)?.t, rows.filter(r => r.t[0] === k)]), ['1, a doua jumatate', one.filter(r => T[r.i].l.t >= mid)]]) {
  const per = new Map(); for (const r of list) { let v = per.get(r.i); if (!v) per.set(r.i, v = { n: 0, d: [0, 0, 0] }); v.n++; r.p.forEach((p, j) => { v.d[j] += (p - r.y) ** 2 - (r.p[0] - r.y) ** 2; }); }
  const X = [...per.values()];
  for (const j of [1, 2]) {
    const B = []; for (let b = 0; b < 1000; b++) { let s = 0, n = 0; for (let i = 0; i < X.length; i++) { const v = X[Math.floor(rnd() * X.length)]; s += v.d[j]; n += v.n; } B.push(s / n); }
    B.sort((a, b) => a - b); console.log(String(name).padEnd(20) + M[j].padEnd(5) + pad((X.reduce((s, v) => s + v.d[j], 0) / list.length).toFixed(5), 10) + `   intre ${B[25].toFixed(5)} si ${B[974].toFixed(5)}`);
  }
}
await db.end();
