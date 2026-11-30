// scripts/lambda-drift.js — DIAGNOSTIC (read-only): λ PRE-MECI vs goluri reale. Raspunde la:
//  (1) λ pre-meci sta mai sus decat golurile reale, mai ales in lunile recente? (drift in timp)
//  (2) cand λ e mare/mic, golurile reale urmeaza? (λ prea "extrem" => coeficient negativ pe log λ in ml/live_lambda_fit.py)
// Folosit pentru a intelege de ce toate modelele live au bias +0.14..+0.16 goluri pe meciurile cele mai noi.
// Rulare (o linie):  cd /root/scannerv2 && git fetch -q origin main && git checkout origin/main -- scripts/lambda-drift.js ml/allowed_leagues.json && node scripts/lambda-drift.js
// Doar SELECT; nu scrie nimic. Ligi: doar cele din ml/allowed_leagues.json. Nu modifica nicio formula λ.
import 'dotenv/config';
import fs from 'node:fs';
import pool, { query } from '../api/db.js';

const r3 = x => Math.round(Number(x) * 1000) / 1000;

async function main() {
  if (!process.env.POSTGRES_URL) { console.error('POSTGRES_URL lipseste (.env)'); process.exit(1); }
  let allowed = null;
  try { allowed = JSON.parse(fs.readFileSync(new URL('../ml/allowed_leagues.json', import.meta.url), 'utf8')); } catch { console.log('ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile'); }
  const where = `
      FROM predictions p
      LEFT JOIN fixtures f ON f.fixture_id = p.fixture_id
      LEFT JOIN fixtures_history h ON h.fixture_id = p.fixture_id
     WHERE (f.status_short = 'FT' OR h.status_short = 'FT')
       AND COALESCE(f.home_goals, h.home_goals) IS NOT NULL AND COALESCE(f.away_goals, h.away_goals) IS NOT NULL
       AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.match_date IS NOT NULL
       AND (p.created_at IS NULL OR p.created_at <= p.match_date)
       ${allowed ? 'AND p.league_id = ANY($1)' : ''}`;
  const args = allowed ? [allowed] : [];
  const G = 'COALESCE(f.home_goals, h.home_goals) + COALESCE(f.away_goals, h.away_goals)';
  const L = '(p.lambda_home + p.lambda_away)';

  const tot = (await query(`SELECT count(*) n, avg(${L}) lam, avg(${G}) g ${where}`, args)).rows[0];
  console.log(`meciuri FT cu λ pre-meci inghetat (ligi permise): ${tot.n} | λ total mediu ${r3(tot.lam)} | goluri reale medii ${r3(tot.g)} | raport real/λ ${r3(tot.g / tot.lam)}\n`);

  console.log('=== (1) pe luna: λ pre-meci vs goluri reale (raport < 1 = λ prea mare) ===');
  const m = (await query(`SELECT to_char(date_trunc('month', p.match_date), 'YYYY-MM') luna, count(*) n, avg(${L}) lam, avg(${G}) g
                           ${where} GROUP BY 1 ORDER BY 1`, args)).rows;
  console.table(m.map(x => ({ luna: x.luna, n: Number(x.n), lambda_total: r3(x.lam), goluri_reale: r3(x.g), raport: r3(x.g / x.lam) })));

  console.log('=== (2) pe decile de λ total: cand λ e mic/mare, golurile reale urmeaza? ===');
  const d = (await query(`SELECT dec, count(*) n, avg(lam) lam, avg(g) g FROM (
                            SELECT ntile(10) OVER (ORDER BY ${L}) dec, ${L} lam, ${G} g ${where}) t GROUP BY dec ORDER BY dec`, args)).rows;
  console.table(d.map(x => ({ decila: Number(x.dec), n: Number(x.n), lambda_total: r3(x.lam), goluri_reale: r3(x.g), raport: r3(x.g / x.lam) })));

  console.log('=== (3) ultimele 30% vs primele 70% (aceeasi taiere ca in ml/live_lambda_fit.py) ===');
  const s = (await query(`SELECT grp, count(*) n, avg(lam) lam, avg(g) g FROM (
                            SELECT CASE WHEN pct > 0.70 THEN 'test (noi)' ELSE 'train (vechi)' END grp, lam, g FROM (
                              SELECT percent_rank() OVER (ORDER BY p.match_date) pct, ${L} lam, ${G} g ${where}) a) b GROUP BY grp ORDER BY grp DESC`, args)).rows;
  console.table(s.map(x => ({ grup: x.grp, n: Number(x.n), lambda_total: r3(x.lam), goluri_reale: r3(x.g), raport: r3(x.g / x.lam) })));
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
