// Măsurătoare (DOAR citire): „Meciuri asemănătoare” ar fi mai exacte dacă ar ține cont de λ v2 sau de ligă?
// Test: meciurile terminate care au λ v2 (înghețat înainte de start). Istoricul: doar meciuri de dinaintea lor.
// Rulare fără instalare: vezi comanda din răspuns (git show … > /tmp/m.mjs). Nu scrie nimic.
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
req('dotenv').config({ path: APP + '/.env' });
const { eachMatch, createHistory, marketsFor, marketHit, MAX_GOALS } = await import(APP + '/api/utils/live-history.js');
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p);

const L = new Map((await q('SELECT fixture_id, lambda_home::float8 AS lh, lambda_away::float8 AS la, match_date FROM lambda_v2')).rows.map(r => [Number(r.fixture_id), r]));
const start = Math.min(...[...L.values()].map(r => new Date(r.match_date).getTime()));
const hist = createHistory(), lg = new Map(), test = [], cov = new Map();
let gH = 0, gA = 0, nH = 0;
await eachMatch(q, (r, tl) => {
  const t = new Date(r.match_date).getTime(), id = Number(r.league_id);
  if (t < start) {
    hist.add(r.h, r.a, tl); gH += r.h; gA += r.a; nH++;
    const x = lg.get(id) || [0, 0]; x[0]++; x[1] += r.h + r.a; lg.set(id, x);
    return;
  }
  const l = L.get(Number(r.fixture_id));
  if (!l) return;
  if (r.h + r.a) { const c = cov.get(id) || [0, 0]; c[0]++; if (tl) c[1]++; cov.set(id, c); }
  if (tl) test.push({ h: r.h, a: r.a, tl, id, l });
});
// Doar ligi cu minutele golurilor aproape mereu salvate; altfel 0-0-urile ar fi prea multe în test.
const T = test.filter(x => { const c = cov.get(x.id); return c && c[0] >= 5 && c[1] / c[0] >= 0.95; });
const avg = (gH + gA) / nH, aH = gH / nH, aA = gA / nH, H = hist.result();
console.log(`Istoric ${nH} meciuri (medie ${avg.toFixed(2)} goluri), pana la ${new Date(start).toISOString().slice(0, 10)}`);
console.log(`Test ${T.length} meciuri cu λ v2 din ${new Set(T.map(x => x.id)).size} ligi (din ${test.length} cu minute). λ mediu ${(T.reduce((s, x) => s + x.l.lh + x.l.la, 0) / T.length).toFixed(2)}, goluri reale ${(T.reduce((s, x) => s + x.h + x.a, 0) / T.length).toFixed(2)}`);

// Procentul din istoric → media Poisson care îl dă → înmulțită cu factorul meciului → înapoi în procent
const tailP = (mu, k) => { let t = Math.exp(-mu), s = t; for (let i = 1; i < k; i++) { t *= mu / i; s += t; } return 1 - s; };
const cache = new Map();
function scale(p, k, f) {
  const key = k + '|' + p; let mu = cache.get(key);
  if (mu == null) { let lo = 1e-6, hi = 15; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; tailP(m, k) < p ? lo = m : hi = m; } cache.set(key, mu = (lo + hi) / 2); }
  return tailP(mu * f, k);
}
// Reperul „centrat”: λ mediu al meciurilor din PRIMA jumatate a perioadei; se judeca pe a DOUA (sectiunea 6), unde nu a fost folosit.
const order = T.map(x => new Date(x.l.match_date).getTime()).sort((a, b) => a - b), mid = order[Math.floor(order.length / 2)];
const E1 = T.filter(x => new Date(x.l.match_date).getTime() < mid), mean = f => E1.reduce((s, x) => s + f(x), 0) / E1.length;
const rT = mean(x => x.l.lh + x.l.la), rH = mean(x => x.l.lh), rA = mean(x => x.l.la);
console.log(`Reper λ din prima jumatate (${E1.length} meciuri, pana la ${new Date(mid).toISOString().slice(0, 10)}): ${rT.toFixed(2)} = ${rH.toFixed(2)} + ${rA.toFixed(2)}`);
const M = ['acum', 'λ50 vechi', 'λ50 centr', 'λ75 centr', 'λ100 centr'];
function preds(x, h, a, mk, m) {
  const p0 = H[h + '-' + a]?.[mk]?.[m - 1]; if (p0 == null) return null;
  const p = Math.min(0.995, Math.max(0.005, p0 / 100));
  let f, k, g;
  if (mk === 'gg') { k = 1; g = !h && !a ? (x.l.lh + x.l.la) / rT : !h ? x.l.lh / rH : x.l.la / rA; f = !h && !a ? (x.l.lh + x.l.la) / avg : !h ? x.l.lh / aH : x.l.la / aA; }
  else { k = Number(mk[4]) - h - a + 1; g = (x.l.lh + x.l.la) / rT; f = (x.l.lh + x.l.la) / avg; }
  return [p, scale(p, k, f ** 0.5), scale(p, k, g ** 0.5), scale(p, k, g ** 0.75), scale(p, k, g)];
}
const MIN = [15, 23, 30, 45, 60, 75], rows = [];
T.forEach((x, i) => { for (const m of MIN) {
  let h = 0, a = 0; for (const [k, s] of x.tl) if (k <= m) s === 'h' ? h++ : a++;
  if (h + a > MAX_GOALS) continue;
  for (const mk of marketsFor(h, a)) {
    const t = mk === 'gg' ? 'ambele' : ['inca 1', 'inca 2', 'inca 3'][Number(mk[4]) - h - a]; if (!t) continue;
    const p = preds(x, h, a, mk, m); if (p) rows.push({ i, m, t, p, y: marketHit(mk, x.h, x.a) ? 1 : 0, l: x.l.lh + x.l.la, s: h + '-' + a });
  }
} });
const pad = (v, n) => String(v).padStart(n);
function table(title, key, list = rows) {
  const G = new Map();
  for (const r of list) { const k = key(r), c = G.get(k) || { n: 0, y: 0, p: M.map(() => 0), b: M.map(() => 0) }; G.set(k, c); c.n++; c.y += r.y; r.p.forEach((v, j) => { c.p[j] += v; c.b[j] += (v - r.y) ** 2; }); }
  console.log('\n' + title + '\n' + ''.padEnd(12) + '  cazuri  real |' + M.map(s => pad(s, 10)).join('') + ' | Brier (mai mic = mai bun)');
  for (const [k, c] of [...G].sort((a, b) => a[0] < b[0] ? -1 : 1)) if (c.n >= 40)
    console.log(k.padEnd(12) + pad(c.n, 8) + pad((c.y / c.n * 100).toFixed(1), 6) + ' |' + c.p.map(p => pad((p / c.n * 100).toFixed(1), 10)).join('') + ' |' + c.b.map(b => ' ' + (b / c.n).toFixed(4)).join(''));
}
table('1) Pe piata', r => r.t);
table('2) Inca un gol, pe trepte de λ', r => 'λ ' + (r.l < 2.5 ? '0 <2.5' : r.l < 2.9 ? '1 2.5-2.9' : r.l < 3.3 ? '2 2.9-3.3' : '3 3.3+'), rows.filter(r => r.t === 'inca 1'));
table('3) Inca doua goluri, pe trepte de λ', r => 'λ ' + (r.l < 2.5 ? '0 <2.5' : r.l < 2.9 ? '1 2.5-2.9' : r.l < 3.3 ? '2 2.9-3.3' : '3 3.3+'), rows.filter(r => r.t === 'inca 2'));
table('4) Inca un gol, pe minut', r => 'min ' + r.m, rows.filter(r => r.t === 'inca 1'));
// Diferenta fata de „acum”, cu marja ei: se trag la sorti MECIURI intregi (cazurile aceluiasi meci merg impreuna)
const late = T.map(x => new Date(x.l.match_date).getTime() >= mid);
let seed = 7; const rnd = () => { let t = (seed = (seed + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function total(title, list) {
  const per = new Map();
  for (const r of list) { let v = per.get(r.i); if (!v) per.set(r.i, v = { n: 0, d: M.map(() => 0) }); v.n++; r.p.forEach((p, j) => { v.d[j] += (p - r.y) ** 2 - (r.p[0] - r.y) ** 2; }); }
  const P = [...per.values()];
  console.log('\n' + title + ` (${P.length} meciuri)`);
  for (let j = 1; j < M.length; j++) {
    const B = []; for (let b = 0; b < 1000; b++) { let s = 0, n = 0; for (let i = 0; i < P.length; i++) { const x = P[Math.floor(rnd() * P.length)]; s += x.d[j]; n += x.n; } B.push(s / n); }
    B.sort((a, b) => a - b);
    console.log(M[j].padEnd(12) + pad((P.reduce((s, v) => s + v.d[j], 0) / list.length).toFixed(5), 10) + `   intre ${B[25].toFixed(5)} si ${B[974].toFixed(5)}`);
  }
}
total('5) Total: diferenta de Brier fata de „acum” (minus = mai bine), marja 95%', rows);
const R2 = rows.filter(r => late[r.i]);
total('6) DOAR a doua jumatate (reperul nu a vazut aceste meciuri)', R2);
table('7) A doua jumatate, pe piata', r => r.t, R2);
await db.end();
