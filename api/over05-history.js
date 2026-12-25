import { query } from './db.js';

// ISTORIC Over 0.5 (read-only), pentru pagina Istoric din aplicatie. GET /api/over05-history
//   bands   = pe trepte de λ v2 (inghetat la start): total meciuri terminate + cate s-au terminat 0-0
//   top     = totalul pentru λ >= 2.9 (pragul din Ponturi)
//   minutes = λ >= 2.9: din meciurile inca 0-0 dupa minutul k, in cate a mai cazut gol
// La minute intra doar meciurile cu evenimente salvate; un meci cu goluri dar fara minutul primului gol se sare
// (altfel ar parea 0-0 pana la final).
const MINUTES = [15, 20, 25, 30, 35, 40, 45, 60];
const TTL = 10 * 60 * 1000;
let cache = null, cacheTs = 0, running = null;

const BASE = `
  SELECT v.fixture_id, v.match_date, (v.lambda_home + v.lambda_away) AS l, h.home_goals + h.away_goals AS g
    FROM lambda_v2 v JOIN fixtures_history h ON h.fixture_id = v.fixture_id
   WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL`;

export const BANDS_SQL = `
  SELECT CASE WHEN l < 2 THEN 0 WHEN l < 2.5 THEN 1 WHEN l < 2.9 THEN 2 WHEN l < 3.3 THEN 3 ELSE 4 END AS band,
         count(*)::int AS n, count(*) FILTER (WHERE g = 0)::int AS zero, min(match_date) AS since
    FROM (${BASE}) b GROUP BY 1 ORDER BY 1`;

export const MINUTES_SQL = `
  WITH t AS (
    SELECT b.g, e.f FROM (${BASE}) b
      JOIN LATERAL (
        SELECT count(*) AS c,
               min(x.elapsed) FILTER (WHERE x.type = 'Goal' AND COALESCE(x.detail, '') NOT ILIKE '%miss%') AS f
          FROM match_events x WHERE x.fixture_id = b.fixture_id) e ON e.c > 0
     WHERE b.l >= 2.9 AND (b.g = 0 OR e.f IS NOT NULL))
  SELECT k AS minute, count(*)::int AS n, count(*) FILTER (WHERE g > 0)::int AS goal
    FROM t CROSS JOIN unnest($1::int[]) AS k
   WHERE g = 0 OR f > k GROUP BY k ORDER BY k`;

async function load() {
  const [b, m] = await Promise.all([query(BANDS_SQL), query(MINUTES_SQL, [MINUTES])]);
  const bands = [0, 1, 2, 3, 4].map(i => {
    const r = b.rows.find(x => Number(x.band) === i);
    return { n: r ? r.n : 0, zero: r ? r.zero : 0 };
  });
  const since = b.rows.map(r => r.since).filter(Boolean).map(d => new Date(d)).sort((x, y) => x - y)[0] || null;
  const minutes = MINUTES.map(k => {
    const r = m.rows.find(x => Number(x.minute) === k);
    return { minute: k, n: r ? r.n : 0, goal: r ? r.goal : 0 };
  });
  return { since, bands, top: { n: bands[3].n + bands[4].n, zero: bands[3].zero + bands[4].zero }, minutes };
}

export default async function handler(req, res) {
  try {
    if (!cache || Date.now() - cacheTs > TTL) {
      running = running || load().then(d => { cache = d; cacheTs = Date.now(); }).finally(() => { running = null; });
      await running;
    }
    return res.status(200).json({ ok: true, ...cache });
  } catch (e) {
    console.error('[over05-history]', e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
