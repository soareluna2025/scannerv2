// Test: statisticile live (șuturi, șuturi pe poartă, cornere, xG) îmbunătățesc „Încă un gol” față de formula instalată
// (λ × partea din goluri rămasă)? Coeficienții se învață pe primele 70% din meciuri, testul e pe ultimele 30%. DOAR citește.
// λ = v2 unde există (de la 01.12.2026), altfel λ clasic. Usage: node scripts/measure-live-shots.mjs [/cale/.env]
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=240000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = (t, p) => db.query(t, p), MIN = [20, 30, 45, 60, 75], t0 = Date.now();
const rest = (await q(`SELECT real_pct::float8[] AS r FROM calibration_live_exact WHERE score_state = 'toate' AND market = 'rest'`)).rows[0].r;
const D = {};
let corr = 0;   // λ clasic exagerează golurile: îl aducem la media reală, ca să nu strice coeficienții aplicați pe λ v2
for (const k of MIN) {
  D[k] = (await q(`SELECT DISTINCT ON (s.fixture_id) s.fixture_id, s.home_goals + s.away_goals AS g,
      COALESCE(s.home_sot, 0) + COALESCE(s.away_sot, 0) AS sot, COALESCE(s.home_shots, 0) + COALESCE(s.away_shots, 0) AS sh,
      COALESCE(s.home_corners, 0) + COALESCE(s.away_corners, 0) AS co, (COALESCE(s.home_xg, 0) + COALESCE(s.away_xg, 0))::float8 AS xg,
      h.match_date AS d, h.home_goals + h.away_goals AS f, v.fixture_id IS NOT NULL AS v2,
      COALESCE(v.lambda_home + v.lambda_away, p.lambda_home + p.lambda_away)::float8 AS l
    FROM live_stats s JOIN fixtures_history h ON h.fixture_id = s.fixture_id JOIN predictions p ON p.fixture_id = s.fixture_id
    LEFT JOIN lambda_v2 v ON v.fixture_id = s.fixture_id
    WHERE s.elapsed BETWEEN $1 - 2 AND $1 AND h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL AND p.lambda_home > 0 AND p.lambda_away > 0
    ORDER BY s.fixture_id, s.elapsed DESC, s.recorded_at DESC`, [k])).rows
    .map(r => ({ ...r, g: +r.g, f: +r.f, sot: +r.sot, sh: +r.sh, co: +r.co, d: Date.parse(r.d) }))
    .filter(r => r.sh > 0 && r.f >= r.g && r.l > 0);
  if (!corr) { const c = D[k].filter(r => !r.v2); corr = c.length > 200 ? c.reduce((s, r) => s + r.f, 0) / c.reduce((s, r) => s + r.l, 0) : 1; }
  D[k] = D[k].map(r => ({ ...r, y: r.f > r.g ? 1 : 0, o: Math.log(r.l * (r.v2 ? 1 : corr) * rest[k - 1] / 100) }));
}
// Regresie cu legătura potrivită pentru „cel puțin un gol”: P = 1 − exp(−exp(o + a + b·x)); o = formula instalată
const S = { 'doar recalibrat': () => [], 'sut pe poarta': r => [Math.log1p(r.sot)], 'suturi': r => [Math.log1p(r.sh)],
  'suturi+poarta+corn': r => [Math.log1p(r.sot), Math.log1p(r.sh), Math.log1p(r.co)], 'xG': r => [Math.log(Math.max(r.xg, .02))] };
const prob = e => 1 - Math.exp(-Math.exp(Math.min(3, e)));
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    [M[i], M[p]] = [M[p], M[i]];
    for (let j = 0; j < n; j++) if (j !== i) { const f = M[j][i] / M[i][i]; for (let c = i; c <= n; c++) M[j][c] -= f * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function fit(R, fx) {
  const X = R.map(r => [1, ...fx(r)]), n = X[0].length, mu = X[0].map((_, j) => j ? X.reduce((s, x) => s + x[j], 0) / X.length : 0);
  X.forEach(x => { for (let j = 1; j < n; j++) x[j] -= mu[j]; });
  let w = Array(n).fill(0);
  for (let it = 0; it < 30; it++) {
    const G = w.map((v, j) => j ? -v : 0), H = w.map((_, i) => w.map((__, j) => i === j ? (i ? 1 : 1e-6) : 0));
    R.forEach((r, i) => {
      const e = Math.min(3, r.o + X[i].reduce((s, v, j) => s + v * w[j], 0)), m = Math.exp(e), p = Math.min(1 - 1e-9, 1 - Math.exp(-m)), dp = m * (1 - p), z = dp / (p * (1 - p));
      for (let a = 0; a < n; a++) { G[a] += X[i][a] * z * (r.y - p); for (let b = 0; b < n; b++) H[a][b] += X[i][a] * X[i][b] * dp * z; }
    });
    const s = solve(H, G); w = w.map((v, j) => v + Math.max(-1, Math.min(1, s[j]))); if (Math.max(...s.map(Math.abs)) < 1e-6) break;
  }
  return { w, p: r => prob(r.o + [1, ...fx(r)].reduce((s, v, j) => s + (v - (j ? mu[j] : 0)) * w[j], 0)) };
}
const pad = (v, n) => String(v).padStart(n);
for (const zero of [true, false]) {
  console.log(`\n=== ${zero ? 'LA 0-0' : 'LA ORICE SCOR'} ===\nmin model              test   real  spune   Brier  fata de formula (marja)`);
  for (const k of MIN) {
    const R = D[k].filter(r => !zero || r.g === 0).sort((a, b) => a.d - b.d), c = Math.floor(R.length * .7), tr = R.slice(0, c), te = R.slice(c);
    if (te.length < 100) { console.log(k, 'prea putine meciuri:', te.length); continue; }
    const base = te.map(r => prob(r.o)), row = (nm, P) => {
      const n = te.length, d = te.map((r, i) => (P[i] - r.y) ** 2 - (base[i] - r.y) ** 2), m = d.reduce((s, v) => s + v, 0) / n, sd = Math.sqrt(d.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1));
      console.log(pad(k, 3) + ' ' + nm.padEnd(19) + pad(n, 5) + pad((100 * te.reduce((s, r) => s + r.y, 0) / n).toFixed(1), 7) + pad((100 * P.reduce((s, v) => s + v, 0) / n).toFixed(1), 7) + pad((te.reduce((s, r, i) => s + (P[i] - r.y) ** 2, 0) / n).toFixed(4), 8) + pad(m.toFixed(4), 9) + ' (' + (1.96 * sd / Math.sqrt(n)).toFixed(4) + ')');
    };
    row('formula instalata', base);
    for (const [nm, fx] of Object.entries(S)) {
      if (nm === 'xG' && (tr.filter(r => r.xg > 0).length < tr.length * .5)) { console.log(pad(k, 3) + ' xG: lipseste la prea multe meciuri (' + Math.round(100 * tr.filter(r => r.xg > 0).length / tr.length) + '%)'); continue; }
      row(nm, te.map(fit(tr, fx).p));
    }
  }
}
console.log('\n=== LA 0-0, dupa suturi pe poarta: in cate a mai cazut un gol (toate meciurile) ===\nmin   0-1 sut     2-3        4-5        6+');
for (const k of MIN) console.log(pad(k, 3) + [[0, 1], [2, 3], [4, 5], [6, 99]].map(([a, b]) => { const R = D[k].filter(r => r.g === 0 && r.sot >= a && r.sot <= b); return pad(R.length < 30 ? '-' : (100 * R.reduce((s, r) => s + r.y, 0) / R.length).toFixed(0) + '% (' + R.length + ')', 11); }).join(''));
console.log(`\nMeciuri la minutul 45: ${D[45].length}, cu λ v2: ${D[45].filter(r => r.v2).length}. Corectie λ clasic ${corr.toFixed(3)}. Durata ${((Date.now() - t0) / 1000).toFixed(0)}s`);
await db.end();
