import { query } from './db.js';
import { ALLOWED_LEAGUE_IDS } from './leagues.js';
import { isAllowedMatch } from './utils/league-filter.js';
import { poissonProbOver } from './calc-utils.js';

// Pagina „Generează" (read-only): meciurile neîncepute din următoarele 48 h care au λ v2. GET /api/top-matches
// Procentele pe goluri le face browserul din λ v2, ca în ecranul meciului; ordinea și filtrele tot acolo.
// Cartonașe / cornere: aceeași regulă ca în enrich.js (media arbitrului de la 5 meciuri în sus, altfel a ligii);
// dacă nu există nicio medie, câmpul e null (nu se inventează o valoare).
const TTL = 60 * 1000;
let cache = null, cacheTs = 0, running = null;

export const SQL = `
  SELECT f.fixture_id, f.match_date, f.league_id, f.home_team_id, f.away_team_id, f.referee,
         COALESCE(th.name, f.home_team_name) AS home, COALESCE(ta.name, f.away_team_name) AS away,
         th.logo AS home_logo, ta.logo AS away_logo, l.name AS league, l.country,
         v.lambda_home, v.lambda_away, p.slug IS NOT NULL AS pm,
         s.avg_yellow_cards, s.avg_corners
    FROM fixtures f
    JOIN lambda_v2 v ON v.fixture_id = f.fixture_id
    LEFT JOIN teams th ON th.team_id = f.home_team_id
    LEFT JOIN teams ta ON ta.team_id = f.away_team_id
    LEFT JOIN leagues l ON l.league_id = f.league_id
    LEFT JOIN league_stats s ON s.league_id = f.league_id
    LEFT JOIN polymarket_links p ON p.fixture_id = f.fixture_id
   WHERE f.status_short = 'NS' AND f.match_date > NOW() AND f.match_date < NOW() + INTERVAL '48 hours'
     AND f.league_id = ANY($1)
   ORDER BY f.match_date`;

async function load() {
  const rows = (await query(SQL, [[...ALLOWED_LEAGUE_IDS]])).rows
    .filter(r => isAllowedMatch({ league: { id: r.league_id, name: r.league, country: r.country }, teams: { home: { name: r.home }, away: { name: r.away } } }, ALLOWED_LEAGUE_IDS));
  const refName = r => String(r.referee || '').split(',')[0].trim();
  const names = [...new Set(rows.map(refName).filter(Boolean))], refs = {};
  if (names.length) {
    const q = await query('SELECT referee_name, total_matches, avg_yellow_cards, avg_corners FROM referee_stats WHERE referee_name = ANY($1)', [names]).catch(() => ({ rows: [] }));
    q.rows.forEach(x => { if (Number(x.total_matches) >= 5) refs[x.referee_name] = x; });
  }
  return rows.map(r => {
    const ref = refs[refName(r)] || {};
    const y = Number(ref.avg_yellow_cards) || Number(r.avg_yellow_cards) || 0, k = Number(ref.avg_corners) || Number(r.avg_corners) || 0;
    return {
      id: r.fixture_id, ko: r.match_date, hid: r.home_team_id, aid: r.away_team_id, h: r.home, a: r.away, hl: r.home_logo, al: r.away_logo,
      lg: r.league, co: r.country, lam: [Number(r.lambda_home), Number(r.lambda_away)], pm: !!r.pm,
      y35: y ? poissonProbOver(y, 3) : null, k85: k ? poissonProbOver(k, 8) : null,
    };
  }).filter(m => m.lam[0] > 0 && m.lam[1] > 0);
}

export default async function handler(req, res) {
  try {
    if (!cache || Date.now() - cacheTs > TTL) {
      running = running || load().finally(() => { running = null; });
      cache = await running; cacheTs = Date.now();
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.status(200).json({ ok: true, matches: cache });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
