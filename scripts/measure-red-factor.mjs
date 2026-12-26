// Măsurătoare (DOAR citire): cât schimbă un cartonaș roșu golurile fiecărei echipe? Azi redK: 0,7 echipa în 10, 1,2 adversarul.
// Factorul se ÎNVAȚĂ pe meciurile mai vechi de 180 de zile și se JUDECĂ pe ultimele 180, pe care nu le-a văzut.
// Golurile așteptate = câte mai dau, în medie, gazdele și oaspeții la același scor și minut, în meciurile fără roșu până atunci.
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
req('dotenv').config({ path: APP + '/.env' });
const { eachMatch, createHistory } = await import(APP + '/api/utils/live-history.js');
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=300000' });
await db.connect();
const q = (t, p) => db.query(t, p), CUT = Date.now() - 180 * 864e5;
const red = new Map();
(await q(`SELECT e.fixture_id, e.elapsed, CASE WHEN e.team_id = h.home_team_id THEN 0 WHEN e.team_id = h.away_team_id THEN 1 END AS s
            FROM match_events e JOIN fixtures_history h ON h.fixture_id = e.fixture_id
           WHERE h.match_date > NOW() - INTERVAL '730 days' AND e.type = 'Card' AND e.detail ~* 'red|second yellow'`)).rows
  .forEach(r => { if (r.s == null) return; const k = Number(r.fixture_id); red.set(k, (red.get(k) || []).concat([[Number(r.elapsed), Number(r.s)]])); });
const L = new Map((await q('SELECT fixture_id, lambda_home::float8 AS lh, lambda_away::float8 AS la FROM lambda_v2')).rows.map(r => [Number(r.fixture_id), [r.lh, r.la]]));

const cap = v => Math.min(v, 9), fin = new Map(), hist = createHistory(), TR = [], TE = [];
await eachMatch(q, (r, tl) => {
  const c = red.get(Number(r.fixture_id)), old = new Date(r.match_date).getTime() < CUT;
  if (tl && c) (old ? TR : TE).push({ h: r.h, a: r.a, tl, c, l: L.get(Number(r.fixture_id)) });
  if (!old) return;
  hist.add(r.h, r.a, tl);
  const k = cap(r.h) * 10 + cap(r.a); let s = fin.get(k); if (!s) fin.set(k, s = { h: cap(r.h), a: cap(r.a), n: 0, c: 0, z: new Map() });
  s.n++; if (!tl) return; s.c++;
  const stop = c ? Math.min(...c.map(x => x[0])) : 99; let h = 0, a = 0, i = 0;
  for (let m = 1; m <= 89 && m < stop; m++) { while (i < tl.length && tl[i][0] <= m) { tl[i][1] === 'h' ? h++ : a++; i++; } const z = (h * 10 + a) * 100 + m; s.z.set(z, (s.z.get(z) || 0) + 1); }
});
const exp = new Map();   // scor+minut → [n, goluri gazde rămase, goluri oaspeți rămase], cu aceeași corecție ca în live-history.js
for (const s of fin.values()) for (const [z, n] of s.z) { const w = n * s.n / s.c, sc = Math.floor(z / 100), e = exp.get(z) || [0, 0, 0, 0]; e[0] += w; e[1] += w * (s.h - Math.floor(sc / 10)); e[2] += w * (s.a - sc % 10); e[3] += n; exp.set(z, e); }
const rest = hist.rest(), MIN = [20, 30, 40, 50, 60, 70, 80];
function cases(list) {
  const out = [];
  list.forEach((x, i) => { for (const m of MIN) {
    const R = [0, 0]; for (const [k, s] of x.c) if (k <= m) R[s]++;
    if (R[0] === R[1] || (R[0] && R[1])) continue;          // doar o echipă redusă
    let h = 0, a = 0; for (const [k, s] of x.tl) if (k <= m) s === 'h' ? h++ : a++;
    const e = exp.get((h * 10 + a) * 100 + m); if (!e || e[3] < 200) continue;
    const own = R[0] ? 0 : 1, E = [e[1] / e[0], e[2] / e[0]], G = [x.h - h, x.a - a], S = [h, a];
    out.push({ i, m, n: Math.max(R[0], R[1]), own, eo: E[own], ep: E[1 - own], go: G[own], gp: G[1 - own], d: Math.sign(S[own] - S[1 - own]), l: x.l });
  } });
  return out;
}
const A = cases(TR), B = cases(TE), one = A.filter(c => c.n === 1), sum = (l, k) => l.reduce((s, c) => s + c[k], 0), pad = (v, n) => String(v).padStart(n);
const fac = l => [sum(l, 'go') / sum(l, 'eo'), sum(l, 'gp') / sum(l, 'ep')];
console.log(`Istoric vechi ${hist.total} meciuri. Cu rosu: ${TR.length} pentru invatat, ${TE.length} pentru verificat (cu λ v2: ${TE.filter(x => x.l).length})`);
const F1 = fac(one), F2 = fac(A.filter(c => c.n === 2));
console.log(`\n1) Factori invatati: un rosu -> echipa in 10 ×${F1[0].toFixed(2)}, adversarul ×${F1[1].toFixed(2)} (azi 0.70 / 1.20)`);
console.log(`   doua rosii -> echipa in 9 ×${F2[0].toFixed(2)}, adversarul ×${F2[1].toFixed(2)} (azi 0.45 / 1.40; ${A.filter(c => c.n === 2).length} cazuri)`);
console.log('\n2) Sunt la fel in orice situatie? (un rosu)          invatat: in 10 / adversar    verificat: in 10 / adversar');
const show = (t, f) => { const a = one.filter(f), b = B.filter(c => c.n === 1 && f(c)); if (a.length < 50 || b.length < 20) return; const x = fac(a), y = fac(b); console.log('   ' + t.padEnd(34) + pad(a.length, 8) + ' cazuri  ' + x.map(v => v.toFixed(2)).join(' / ') + pad(b.length, 12) + ' cazuri  ' + y.map(v => v.toFixed(2)).join(' / ')); };
show('total', () => true); show('minutul 20-40', c => c.m <= 40); show('minutul 50-60', c => c.m > 40 && c.m <= 60); show('minutul 70-80', c => c.m > 60);
show('echipa in 10 conduce', c => c.d > 0); show('egal', c => c.d === 0); show('echipa in 10 e condusa', c => c.d < 0); show('in 10 gazdele', c => c.own === 0); show('in 10 oaspetii', c => c.own === 1);

const P = v => 1 - Math.exp(-v), NOW = n => n > 1 ? [.45, 1.4] : [.7, 1.2], NEW = n => n > 1 ? F2 : F1;
let seed = 7; const rnd = () => { let t = (seed = (seed + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function judge(title, list, base) {
  console.log('\n' + title + '\n' + ''.padEnd(24) + ' cazuri  real |  azi  nou |  Brier azi / nou     diferenta, marja 95% (minus = mai bine)');
  for (const [t, f, y] of [['adversarul mai marcheaza', (o, p, k) => p * k[1], c => c.gp > 0], ['echipa in 10 mai marc.', (o, p, k) => o * k[0], c => c.go > 0], ['inca un gol', (o, p, k) => o * k[0] + p * k[1], c => c.go + c.gp > 0]]) {
    const per = new Map(); let Y = 0, p0 = 0, p1 = 0, b0 = 0, b1 = 0;
    for (const c of list) { const [o, p] = base(c), a = P(f(o, p, NOW(c.n))), n = P(f(o, p, NEW(c.n))), v = y(c) ? 1 : 0, w = per.get(c.i) || [0, 0]; Y += v; p0 += a; p1 += n; b0 += (a - v) ** 2; b1 += (n - v) ** 2; w[0] += (n - v) ** 2 - (a - v) ** 2; w[1]++; per.set(c.i, w); }
    const X = [...per.values()], S = [], N = list.length; for (let b = 0; b < 1000; b++) { let s = 0, n = 0; for (let i = 0; i < X.length; i++) { const w = X[Math.floor(rnd() * X.length)]; s += w[0]; n += w[1]; } S.push(s / n); } S.sort((a, b) => a - b);
    console.log(t.padEnd(24) + pad(N, 7) + [Y, p0, p1].map((v, j) => (j === 1 ? ' |' : '') + pad((v / N * 100).toFixed(1), j ? 5 : 6)).join('') + ` |  ${(b0 / N).toFixed(4)} / ${(b1 / N).toFixed(4)}` + pad(((b1 - b0) / N).toFixed(4), 10) + `  (${S[25].toFixed(4)} .. ${S[974].toFixed(4)})`);
  }
}
judge('3) Verificare, ultimele 180 de zile, fata de istoric (scor si minut)', B, c => [c.eo, c.ep]);
judge('4) Verificare in formula din aplicatie: λ v2 × partea de goluri ramasa', B.filter(c => c.l), c => { const r = rest[c.m - 1] / 100; return [c.l[c.own] * r, c.l[1 - c.own] * r]; });
await db.end();
