// Salveaza pretul Over 0.5 al meciurilor terminate de pe Polymarket (la fiecare ora, max 60 de meciuri). Vezi api/utils/price-history.js.
// --proba = citeste 6 meciuri si arata ce raspunde Polymarket, fara sa scrie nimic in baza.
import pool, { query } from '../db.js';
import { createPriceHistory, PLAYED } from '../utils/price-history.js';
const job = createPriceHistory({ query });
try {
  if (process.argv.includes('--proba')) {
    const st = (await query(`SELECT (f.fixture_id IS NOT NULL) AS in_fixtures, f.status_short AS fx, a.status_short AS arhiva, count(*)::int AS n, min(COALESCE(f.match_date, a.match_date)) AS de_la
      FROM polymarket_links l LEFT JOIN fixtures f ON f.fixture_id = l.fixture_id LEFT JOIN fixtures_history a ON a.fixture_id = l.fixture_id GROUP BY 1,2,3 ORDER BY n DESC LIMIT 12`)).rows;
    for (const x of st) console.log('legaturi:', x.n, '| fixtures', x.in_fixtures ? x.fx : 'lipsa', '| arhiva', x.arhiva || 'lipsa', '| din', x.de_la ? new Date(x.de_la).toISOString().slice(0, 10) : '-');
    const { rows } = await query(`SELECT * FROM (SELECT f.*,
        row_number() OVER (PARTITION BY (f.match_date < now() - interval '156 hours') ORDER BY f.match_date DESC) n
      FROM ${PLAYED} f WHERE f.match_date BETWEEN now() - interval '30 days' AND now() - interval '3 hours') x WHERE n <= 3 ORDER BY match_date DESC`);
    for (const m of rows) {
      const name = `${m.home_team_name} - ${m.away_team_name} ${m.home_goals}-${m.away_goals} (${new Date(m.match_date).toISOString().slice(0, 16)})`;
      try {
        const h = await job.read(m), at = min => { let v = '-'; h.secs.forEach((s, i) => { if (s <= min * 60) v = Math.round(h.prices[i] * 100) + 'c'; }); return v; };
        console.log(name, '|', h.token ? h.secs.length + ' preturi la ' + h.bucket + 's' : 'fara piata Over 0.5', '| start', at(0), '| 15 min', at(15), '| 30', at(30), '| 45', at(45), '| final', at(150), '| volum', h.volume == null ? '-' : Math.round(h.volume));
      } catch (e) { console.log(name, '| EROARE', e.message); }
    }
    console.log('PROBA GATA: nu s-a scris nimic');
  } else console.log(new Date().toISOString(), JSON.stringify(await job.run()));
} catch (e) { console.log(new Date().toISOString(), 'eroare:', e.message); process.exitCode = 1; }
await pool.end();
