// Masuratoare (DOAR citire): cate meciuri din ligile urmarite acum NU au suturi si cornere la API-Football.
// Intreaba direct API-ul, 20 de meciuri pe cerere. Rulare din /root/scannerv2: node scripts/measure-api-coverage.mjs 2026-10-01 2026-12-01
import 'dotenv/config';
import pool, { query } from '/root/scannerv2/api/db.js';
import { ALLOWED_LEAGUE_IDS } from '/root/scannerv2/api/leagues.js';
import { fetchApiFootball, hasErrors } from '/root/scannerv2/api/utils/fetch-api.js';
import { readAction } from '/root/scannerv2/api/utils/action-score.js';

const [from = '2026-10-01', to = '2026-12-01'] = process.argv.slice(2).filter(a => /^\d{4}-\d\d-\d\d$/.test(a));
const rows = (await query(
  `SELECT h.fixture_id::int id, h.league_id lg, to_char(h.match_date AT TIME ZONE 'UTC', 'YYYY-MM') luna, h.home_goals + h.away_goals AS g,
          (v.lambda_home + v.lambda_away)::float8 lam, l.country, l.name,
          EXISTS (SELECT 1 FROM live_stats s WHERE s.fixture_id = h.fixture_id) live
     FROM fixtures_history h LEFT JOIN lambda_v2 v ON v.fixture_id = h.fixture_id LEFT JOIN leagues l ON l.league_id = h.league_id
    WHERE h.status_short = 'FT' AND h.match_date >= $1 AND h.match_date < $2 AND h.league_id = ANY($3::int[]) ORDER BY h.fixture_id`,
  [from, to, [...ALLOWED_LEAGUE_IDS]])).rows;
console.log(`${rows.length} meciuri terminate, ${from} - ${to}, ligile urmarite acum. Cereri API: ${Math.ceil(rows.length / 20)}`);

const by = new Map(rows.map(r => [r.id, r]));
for (let i = 0; i < rows.length; i += 20) {
  const ids = rows.slice(i, i + 20).map(r => r.id);
  try {
    const d = await (await fetchApiFootball('/fixtures?ids=' + ids.join('-'), { prio: 1, signal: AbortSignal.timeout(60_000) })).json();
    if (hasErrors(d.errors)) throw new Error(JSON.stringify(d.errors).slice(0, 120));
    for (const m of d.response || []) {
      const r = by.get(m.fixture?.id), a = readAction(m.statistics, 0);
      if (r) r.has = !!a && a.shots + a.corners > 0;   // zero peste tot la un meci terminat = fara date
    }
  } catch (e) { console.log('cerere esuata, meciurile ei raman nenumarate:', e.message); }
  if (i % 1000 === 0 && i) console.log(`... ${i}`);
}

const ok = rows.filter(r => r.has !== undefined), pct = (n, d) => (d ? Math.round(1000 * n / d) / 10 : 0) + '%';
const line = (t, a) => { const n = a.filter(r => !r.has).length; console.log(`${t}: ${a.length} meciuri, FARA statistici ${n} (${pct(n, a.length)})`); };
console.log(`\nVerificate ${ok.length}, fara raspuns ${rows.length - ok.length}\n`);
for (const m of [...new Set(ok.map(r => r.luna))].sort()) line(m, ok.filter(r => r.luna === m));
line('TOTAL', ok);
line('Doar λ v2 >= 2.9', ok.filter(r => r.lam >= 2.9));
line('Terminate 0-0', ok.filter(r => Number(r.g) === 0));
const seen = new Set(ok.filter(r => r.live).map(r => r.lg)), foll = ok.filter(r => seen.has(r.lg) && r.has);
console.log(`Au statistici dupa final, dar nimic salvat live (doar ligi urmarite live atunci): ${foll.filter(r => !r.live).length} din ${foll.length}`);

const lg = new Map();
for (const r of ok) { const x = lg.get(r.lg) || { n: 0, f: 0, l: 0, t: `${(r.country || '').slice(0, 14)} ${(r.name || '?').slice(0, 24)}` }; x.n++; if (!r.has) { x.f++; if (r.lam >= 2.9) x.l++; } lg.set(r.lg, x); }
const miss = [...lg].filter(([, x]) => x.f).sort((a, b) => b[1].f - a[1].f);
console.log(`\nLigi cu lipsuri: ${miss.length} din ${lg.size} | complet fara statistici: ${miss.filter(([, x]) => x.f === x.n).length}\nid | liga | fara/total | din ele cu λ >= 2.9`);
for (const [id, x] of miss) console.log(`${id} | ${x.t} | ${x.f}/${x.n} | ${x.l}`);
await pool.end(); process.exit(0);
