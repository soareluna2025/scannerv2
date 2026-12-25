// Măsurătoare „Meciuri asemănătoare”: înainte / după, pe meciurile din ultimele 60 de zile (nefolosite la calcul).
// DOAR citește (sesiune read-only). Usage: node scripts/measure-live-history.mjs [/cale/.env]
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory, marketsFor, marketHit, MAX_GOALS } from '../api/utils/live-history.js';
import { ALLOWED_LEAGUE_IDS } from '../api/leagues.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p);
const CUT = Date.now() - 60 * 864e5, MIN = [15, 30, 45, 60, 70, 75, 85];
const pad = (v, n) => String(v).padStart(n);
const pct = v => v == null || !isFinite(v) ? '-' : v.toFixed(1);

const all = createHistory(), wl = createHistory(), full = createHistory();
const test = [], cov = new Map(), t0 = Date.now();
let own = [0, 0], miss = 0, wlN = 0, wlC = 0;
await eachMatch(q, (r, tl) => {
  const w = ALLOWED_LEAGUE_IDS.has(Number(r.league_id)), old = new Date(r.match_date).getTime() < CUT;
  full.add(r.h, r.a, tl);
  if (w) { wlN++; if (tl) wlC++; }
  if (r.ev && !tl) miss++;
  if (r.ev && /[HA]/.test(r.ev) && tl) {
    const raw = r.ev.split(','), cr = raw.filter(s => /[hA]$/.test(s)).length, di = raw.filter(s => /[hH]$/.test(s)).length;
    if (cr === r.h && di !== r.h) own[0]++; else if (di === r.h && cr !== r.h) own[1]++;
  }
  if (old) { all.add(r.h, r.a, tl); if (w) wl.add(r.h, r.a, tl); return; }
  if (!w) return;
  if (r.h + r.a > 0) { const c = cov.get(r.league_id) || [0, 0]; c[0]++; if (tl) c[1]++; cov.set(r.league_id, c); }
  if (tl) test.push({ id: r.fixture_id, lg: r.league_id, h: r.h, a: r.a, tl });
});
const okL = new Set([...cov].filter(([, c]) => c[0] >= 10 && c[1] / c[0] >= 0.95).map(([k]) => k));
const T = test.filter(x => okL.has(x.lg));
console.log(`Meciuri ${full.total}, complete ${full.complete}; lista noastra ${wlN}, complete ${wlC}`);
console.log(`Cu goluri salvate gresit/incomplet: ${miss}. Autogol: adversarului ${own[0]}, echipei scrise ${own[1]}`);
console.log(`Test: ${T.length} meciuri din ${okL.size} ligi. Citire ${((Date.now() - t0) / 1000).toFixed(0)}s, memorie ${Math.round(process.memoryUsage().rss / 1048576)}MB`);

const oldT = {};
(await q('SELECT minute_bucket, score_state, market, real_pct FROM calibration_live')).rows.forEach(r => { oldT[r.minute_bucket + '|' + r.score_state + '|' + r.market] = Number(r.real_pct); });
const mb = m => m <= 15 ? '0-15' : m <= 30 ? '16-30' : m <= 45 ? '31-45' : m <= 60 ? '46-60' : m <= 75 ? '61-75' : '76-90';
const st = (h, a) => h + a === 0 ? '0-0' : h === 1 && !a ? '1-0' : !h && a === 1 ? '0-1' : h === 1 && a === 1 ? '1-1' : h - a >= 2 ? 'home_+2' : a - h >= 2 ? 'away_+2' : 'other';
const at = (x, m) => { let h = 0, a = 0; for (const [k, s] of x.tl) if (k <= m) s === 'h' ? h++ : a++; return [h, a]; };
const A = all.result(), W = wl.result(), get = (R, s, mk, m) => R[s] && R[s][mk] ? R[s][mk][m - 1] : null;

// pred = formula dinainte de meci, pentru amestecul afișat azi
const P = {};
(await q(`SELECT p.fixture_id, p.over15_prob, p.over25_prob, p.lambda_home + p.lambda_away AS l, s.avg FROM predictions p
  LEFT JOIN LATERAL (SELECT max(avg_goals_per_match) AS avg FROM league_stats ls WHERE ls.league_id = p.league_id) s ON true
  WHERE p.match_date > NOW() - INTERVAL '61 days'`).catch(e => { console.log('Fara amestec:', e.message); return { rows: [] }; })).rows.forEach(r => { P[r.fixture_id] = r; });
const blend = (p, pc, m, n) => { const w = m / 90 * (n / (n + 300)), avg = Number(p.avg) > 0 ? Number(p.avg) : 2.5; return Math.min(95, Math.max(5, p.f * (1 - w) + Math.min(95, pc * Number(p.l) / avg) * w)); };

const cell = () => ({ n: 0, y: 0, p: [0, 0, 0], b: [0, 0, 0] });
function table(title, key, val) {
  const G = new Map();
  for (const x of T) for (const m of MIN) {
    const [h, a] = at(x, m); if (h + a > MAX_GOALS) continue;
    for (const v of val(x, m, h, a) || []) {
      if (v.p.some(p => p == null)) continue;
      const k = key(m, h, a, v.mk), c = G.get(k) || cell(); G.set(k, c);
      const y = marketHit(v.mk, x.h, x.a) ? 1 : 0; c.n++; c.y += y;
      v.p.forEach((p, i) => { c.p[i] += p; c.b[i] += (p / 100 - y) ** 2; });
    }
  }
  console.log('\n' + title);
  for (const [k, c] of [...G].filter(([, c]) => c.n >= 40).sort((a, b) => a[0] < b[0] ? -1 : 1))
    console.log(k.padEnd(14) + pad(c.n, 6) + pad(pct(c.y / c.n * 100), 6) + ' |' + c.p.map(p => pad(pct(p / c.n), 6)).join('') + ' |' + c.b.map(b => ' ' + (b / c.n).toFixed(3)).join(''));
}
const head = 'scor min  meciuri  real | %vechi  toate  lista | Brier la fel';
table('1) Piata afisata azi (vechi / nou toate ligile / nou lista noastra)\n' + head, (m, h, a) => h + '-' + a + ' ' + m, (x, m, h, a) => {
  const mk = 'over' + Math.max(1, h + a) + '5';
  return [{ mk, p: [oldT[mb(m) + '|' + st(h, a) + '|' + mk] ?? null, get(A, h + '-' + a, mk, m), get(W, h + '-' + a, mk, m)] }];
});
table('2) Inca un gol la 0-0 = Over 0.5 (coloana 1 = 50% fix, doar reper)\n' + head, m => '0-0 ' + m, (x, m, h, a) => h + a ? null : [{ mk: 'over05', p: [50, get(A, '0-0', 'over05', m), get(W, '0-0', 'over05', m)] }]);
table('3) Procentul mare: amestec vechi / amestec cu istoric nou / doar istoric nou\n' + head, (m, h, a) => h + '-' + a + ' ' + m, (x, m, h, a) => {
  const t = h + a, p = P[x.id]; if (t > 2 || !p || p.l == null) return null;
  const mk = t === 2 ? 'over25' : 'over15', f = Number(t === 2 ? p.over25_prob : p.over15_prob), o = oldT[mb(m) + '|' + st(h, a) + '|' + mk], n = get(A, h + '-' + a, mk, m);
  if (!f || o == null || n == null) return null;
  return [{ mk, p: [blend({ ...p, f }, o, m, 5000), blend({ ...p, f }, n, m, 5000), n] }];
});
// Total pe toate piețele și scorurile
const tot = [0, 0, 0];
for (const x of T) for (const m of MIN) { const [h, a] = at(x, m); if (h + a > MAX_GOALS) continue; for (const mk of marketsFor(h, a)) { const u = get(A, h + '-' + a, mk, m), v = get(W, h + '-' + a, mk, m); if (u == null || v == null) continue; const y = marketHit(mk, x.h, x.a) ? 1 : 0; tot[0]++; tot[1] += (u / 100 - y) ** 2; tot[2] += (v / 100 - y) ** 2; } }
console.log(`\n4) Toate pietele: Brier toate ligile ${(tot[1] / tot[0]).toFixed(5)}, lista noastra ${(tot[2] / tot[0]).toFixed(5)} (${tot[0]} cazuri)`);
console.log('\n5) Cum va arata in aplicatie (toate meciurile)\nscor min    din  | piete');
const F = full.result();
for (const sk of ['0-0', '1-0', '0-1', '1-1', '2-1']) for (const m of [15, 30, 45, 60, 75]) if (F[sk]) console.log(sk + ' ' + pad(m, 2) + pad(F[sk].n[m - 1], 8) + ' | ' + Object.keys(F[sk]).filter(k => k !== 'n').slice(0, 3).concat(F[sk].gg ? ['gg'] : []).map(k => k + ' ' + pct(F[sk][k][m - 1])).join('  '));
await db.end();
