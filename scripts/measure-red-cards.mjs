// Măsurătoare (DOAR citire): „Meciuri asemănătoare” cu și fără cartonașul roșu, DOAR pe momentele în care o echipă are deja roșu.
// Factorii sunt cei din liveGoalP (0,7 echipa în 10, 1,2 adversarul; 0,45 / 1,4 la două roșii), nimic ales aici.
// A) ultimele 180 de zile, istoricul făcut din meciurile de dinainte, fără λ (multe meciuri) · B) meciurile cu λ v2.
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
req('dotenv').config({ path: APP + '/.env' });
const { eachMatch, createHistory, marketsFor, marketHit, MAX_GOALS } = await import(APP + '/api/utils/live-history.js');
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=300000' });
await db.connect();
const q = (t, p) => db.query(t, p), CUT = Date.now() - 180 * 864e5;
const red = new Map();
(await q(`SELECT e.fixture_id, e.elapsed, CASE WHEN e.team_id = h.home_team_id THEN 0 WHEN e.team_id = h.away_team_id THEN 1 END AS s
            FROM match_events e JOIN fixtures_history h ON h.fixture_id = e.fixture_id
           WHERE h.match_date > NOW() - INTERVAL '180 days' AND e.type = 'Card' AND e.detail ~* 'red|second yellow'`)).rows
  .forEach(r => { if (r.s == null) return; const k = Number(r.fixture_id); red.set(k, (red.get(k) || []).concat([[Number(r.elapsed), Number(r.s)]])); });
const L = new Map((await q('SELECT fixture_id, lambda_home::float8 AS lh, lambda_away::float8 AS la FROM lambda_v2')).rows.map(r => [Number(r.fixture_id), [r.lh, r.la]]));
const hist = createHistory(), T = [];
await eachMatch(q, (r, tl) => {
  if (new Date(r.match_date).getTime() < CUT) return hist.add(r.h, r.a, tl);
  const c = red.get(Number(r.fixture_id)); if (tl && c) T.push({ h: r.h, a: r.a, tl, c, l: L.get(Number(r.fixture_id)) });
});
const H = hist.result(), REF = [1.53, 1.27];
console.log(`Istoric ${hist.total} meciuri; test ${T.length} meciuri cu rosu in ultimele 180 de zile, din care cu λ v2: ${T.filter(x => x.l).length}`);
const tailP = (mu, k) => { let t = Math.exp(-mu), s = t; for (let i = 1; i < k; i++) { t *= mu / i; s += t; } return 1 - s; };
const scale = (p, k, f) => { p = Math.min(.995, Math.max(.005, p)); let a = 1e-6, b = 15; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; tailP(m, k) < p ? a = m : b = m; } return tailP((a + b) / 2 * f, k); };
const K = (own, opp) => (own > 1 ? .45 : own ? .7 : 1) * (opp > 1 ? 1.4 : opp ? 1.2 : 1);
const MIN = [30, 45, 55, 65, 75], pad = (v, n) => String(v).padStart(n), M = ['fara rosu', 'cu rosu'];
function run(title, list, lam) {
  const rows = [];
  list.forEach((x, i) => { for (const m of MIN) {
    const R = [0, 0]; for (const [k, s] of x.c) if (k <= m) R[s]++; if (!R[0] && !R[1]) continue;
    let h = 0, a = 0; for (const [k, s] of x.tl) if (k <= m) s === 'h' ? h++ : a++; if (h + a > MAX_GOALS) continue;
    const v = lam ? x.l : REF, f = (v[0] + v[1]) / (REF[0] + REF[1]), kh = K(R[0], R[1]), ka = K(R[1], R[0]);
    for (const mk of marketsFor(h, a)) {
      const p = H[h + '-' + a]?.[mk]?.[m - 1]; if (p == null) continue;
      let t, k, f0, fr;
      if (mk === 'gg') { k = 1; f0 = (!h && !a ? f : !h ? v[0] / REF[0] : v[1] / REF[1]) ** .5; fr = !h && !a ? kh * ka : !h ? kh : ka; t = !h && !a ? '4 ambele, la 0-0' : R[!h ? 0 : 1] > R[!h ? 1 : 0] ? '5 ambele, in 10 cea fara gol' : '6 ambele, in 10 cealalta'; }
      else { k = Number(mk[4]) - h - a + 1; if (k > 3) continue; f0 = f ** .75; fr = (v[0] * kh + v[1] * ka) / (v[0] + v[1]); t = k + ' inca ' + k + (k > 1 ? ' goluri' : ' gol'); }
      rows.push({ i, t, y: marketHit(mk, x.h, x.a) ? 1 : 0, p: [scale(p / 100, k, f0), scale(p / 100, k, f0 * fr)] });
    }
  } });
  const G = new Map(), add = (k, r) => { const c = G.get(k) || { n: 0, y: 0, p: [0, 0], b: [0, 0], per: new Map() }; G.set(k, c); c.n++; c.y += r.y; r.p.forEach((v, j) => { c.p[j] += v; c.b[j] += (v - r.y) ** 2; }); const w = c.per.get(r.i) || [0, 0]; w[0] += (r.p[1] - r.y) ** 2 - (r.p[0] - r.y) ** 2; w[1]++; c.per.set(r.i, w); };
  for (const r of rows) { add(r.t, r); add('9 TOTAL', r); }
  console.log('\n' + title + '\n' + ''.padEnd(30) + ' cazuri  real |' + M.map(s => pad(s, 10)).join('') + ' |  Brier fara / cu    diferenta, marja 95% (minus = mai bine)');
  let seed = 7; const rnd = () => { let t = (seed = (seed + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (const [k, c] of [...G].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const X = [...c.per.values()], B = []; for (let b = 0; b < 500; b++) { let s = 0, n = 0; for (let i = 0; i < X.length; i++) { const w = X[Math.floor(rnd() * X.length)]; s += w[0]; n += w[1]; } B.push(s / n); } B.sort((a, b) => a - b);
    console.log(k.slice(2).padEnd(30) + pad(c.n, 7) + pad((c.y / c.n * 100).toFixed(1), 6) + ' |' + c.p.map(p => pad((p / c.n * 100).toFixed(1), 10)).join('') + ' |  ' + c.b.map(b => (b / c.n).toFixed(4)).join(' / ') + pad(((c.b[1] - c.b[0]) / c.n).toFixed(4), 9) + `  (${B[12].toFixed(4)} .. ${B[487].toFixed(4)})`);
  }
}
run('A) Toate meciurile cu rosu, fara λ', T, false);
run('B) Doar cele cu λ v2, ca in aplicatie', T.filter(x => x.l), true);
await db.end();
