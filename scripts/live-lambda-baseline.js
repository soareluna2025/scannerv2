// scripts/live-lambda-baseline.js — BASELINE (read-only): cat de buna e λ dinamic ACTUALA pe meciuri terminate.
// Pentru fiecare meci FT cu λ pre-meci inghetat (predictions) si instantanee live (live_stats) luam cateva minute
// (20/30/40/55/65/75/82), aplicam formula de pe card (calcDynamicLambda, identica cu enrich.js/match.js) si comparam
// "P(cel putin inca un gol)" prezis cu ce s-a intamplat in realitate. Raporteaza bias, Brier si calibrare.
// Variante: A = formula cu SUTURI REALE din live_stats; B = ca pe cartonas acum (SOT=0); N = naiv (frecventa globala pe minut).
// Rulare (o linie):  cd /root/scannerv2 && git pull && node scripts/live-lambda-baseline.js
// Doar SELECT; nu scrie nimic si nu modifica formulele. Baza de comparatie pentru viitorul λ live (Brier before/after).
import 'dotenv/config';
import pool, { query } from '../api/db.js';

const TARGETS = [20, 30, 40, 55, 65, 75, 82];
const TOL = 2;   // minute

// MIRROR calcDynamicLambda (api/enrich.js / api/match.js) — NEMODIFICAT, doar copiat pentru masurare.
function dyn(base, elapsed, goals, sot) {
  if (!elapsed || elapsed <= 0) return base;
  const fraction = Math.max(1, 90 - elapsed) / 90;
  const shotRate = (sot / Math.max(elapsed, 1)) * 90;
  const intensity = 1 + Math.min(shotRate / 25, 0.4);
  return goals + base * fraction * intensity;
}
const pAtLeast1 = l => 1 - Math.exp(-l);
const brier = (rows, key) => rows.reduce((s, r) => s + (r[key] - r.y) ** 2, 0) / rows.length;
const mean = (rows, f) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
const r3 = x => Math.round(x * 1000) / 1000;

async function main() {
  if (!process.env.POSTGRES_URL) { console.error('POSTGRES_URL lipseste (.env)'); process.exit(1); }
  const cnt = async (label, sql) => { const r = (await query(sql)).rows[0]; console.log(`  ${label}: ${r.n}`); return Number(r.n); };
  console.log('--- diagnostic filtre ---');
  await cnt('predictions total', 'SELECT count(*) n FROM predictions');
  await cnt('  cu lambda_home/lambda_away', 'SELECT count(*) n FROM predictions WHERE lambda_home IS NOT NULL AND lambda_away IS NOT NULL');
  await cnt('  + creat inainte de ora meciului', 'SELECT count(*) n FROM predictions WHERE lambda_home IS NOT NULL AND lambda_away IS NOT NULL AND (match_date IS NULL OR created_at IS NULL OR created_at <= match_date)');
  await cnt('fixtures FT (fixtures)', "SELECT count(*) n FROM fixtures WHERE status_short='FT'");
  await cnt('fixtures FT (fixtures_history)', "SELECT count(*) n FROM fixtures_history WHERE status_short='FT'");
  await cnt('meciuri distincte in live_stats', 'SELECT count(DISTINCT fixture_id) n FROM live_stats');
  const BASE = `SELECT p.fixture_id, p.lambda_home AS lh, p.lambda_away AS la,
           COALESCE(f.home_goals, h.home_goals) AS fh, COALESCE(f.away_goals, h.away_goals) AS fa
      FROM predictions p
      LEFT JOIN fixtures f ON f.fixture_id = p.fixture_id
      LEFT JOIN fixtures_history h ON h.fixture_id = p.fixture_id
     WHERE (f.status_short = 'FT' OR h.status_short = 'FT')
       AND COALESCE(f.home_goals, h.home_goals) IS NOT NULL AND COALESCE(f.away_goals, h.away_goals) IS NOT NULL
       AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL`;
  const GUARD = ' AND (p.match_date IS NULL OR p.created_at IS NULL OR p.created_at <= p.match_date)';
  let fx = (await query(BASE + GUARD)).rows;
  console.log(`  FT + λ + creat inainte de meci: ${fx.length}`);
  if (!fx.length) {
    fx = (await query(BASE)).rows;
    console.log(`  ATENTIE: 0 cu garda "creat inainte de meci" -> folosesc λ din predictions FARA garda (${fx.length}); λ ar putea fi calculat dupa meci (backfill) — interpretare cu prudenta.`);
  }
  console.log('');
  console.log(`meciuri FT cu λ pre-meci inghetat: ${fx.length}`);
  const byId = new Map(fx.map(r => [r.fixture_id, r]));
  const ids = [...byId.keys()];
  const samples = [];
  let withSnaps = 0;
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = (await query(
      `SELECT fixture_id, elapsed, home_goals, away_goals, home_sot, away_sot
         FROM live_stats WHERE fixture_id = ANY($1) AND elapsed IS NOT NULL ORDER BY fixture_id, elapsed`, [chunk]
    )).rows;
    const per = new Map();
    for (const r of rows) { if (!per.has(r.fixture_id)) per.set(r.fixture_id, []); per.get(r.fixture_id).push(r); }
    for (const [id, snaps] of per) {
      withSnaps++;
      const m = byId.get(id), final = m.fh + m.fa;
      for (const t of TARGETS) {
        let best = null;
        for (const s of snaps) if (Math.abs(s.elapsed - t) <= TOL && (!best || Math.abs(s.elapsed - t) < Math.abs(best.elapsed - t))) best = s;
        if (!best) continue;
        const hg = best.home_goals || 0, ag = best.away_goals || 0, g = hg + ag, remActual = final - g;
        if (remActual < 0) continue;   // date inconsistente
        const lh = Number(m.lh), la = Number(m.la);
        const remA = (dyn(lh, best.elapsed, hg, best.home_sot || 0) - hg) + (dyn(la, best.elapsed, ag, best.away_sot || 0) - ag);
        const remB = (dyn(lh, best.elapsed, hg, 0) - hg) + (dyn(la, best.elapsed, ag, 0) - ag);
        samples.push({ t, remA, remB, pA: pAtLeast1(remA), pB: pAtLeast1(remB), y: remActual >= 1 ? 1 : 0, remActual,
                       sot: (best.home_sot || 0) + (best.away_sot || 0) });
      }
    }
  }
  console.log(`meciuri cu instantanee live_stats: ${withSnaps} | esantioane (meci x minut): ${samples.length}\n`);
  if (!samples.length) { console.log('Prea putine date pentru masurare.'); await pool.end(); return; }

  const out = [];
  for (const t of TARGETS) {
    const s = samples.filter(x => x.t === t);
    if (s.length < 30) continue;
    const freq = mean(s, x => x.y);
    s.forEach(x => { x.pN = freq; });
    out.push({
      minut: t, n: s.length,
      λ_rest_A: r3(mean(s, x => x.remA)), goluri_reale_rest: r3(mean(s, x => x.remActual)),
      bias_A: r3(mean(s, x => x.remA) - mean(s, x => x.remActual)),
      frecv_gol_urmator: r3(freq),
      brier_A: r3(brier(s, 'pA')), brier_B_SOT0: r3(brier(s, 'pB')), brier_naiv: r3(brier(s, 'pN')),
    });
  }
  console.log('=== pe minut: λ_rest prezis (A) vs goluri reale in restul meciului; Brier pe "cel putin inca un gol" ===');
  console.log('(bias_A > 0 = formula prezice prea multe goluri; < 0 = prea putine; Brier mai mic = mai bine)');
  console.table(out);

  const bins = Array.from({ length: 10 }, () => []);
  for (const x of samples) bins[Math.min(9, Math.floor(x.pA * 10))].push(x);
  console.log('\n=== calibrare A (toate minutele): cand zice X% de "inca un gol", cat s-a intamplat ===');
  console.table(bins.map((b, i) => b.length ? { prezis: `${i * 10}-${i * 10 + 10}%`, n: b.length, prezis_mediu: r3(mean(b, x => x.pA)), real: r3(mean(b, x => x.y)) } : null).filter(Boolean));

  const sotZero = samples.filter(x => x.sot === 0).length;
  console.log(`\nesantioane cu SOT total = 0 in live_stats: ${sotZero}/${samples.length} (${Math.round(100 * sotZero / samples.length)}%)`);
  console.log(`Brier total: A=${r3(brier(samples, 'pA'))} | B(SOT=0)=${r3(brier(samples, 'pB'))}`);
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
