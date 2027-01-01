import { query } from './db.js';

// ISTORIC Over 0.5 (read-only), pentru pagina Istoric din aplicatie. GET /api/over05-history
//   bands   = pe trepte de λ v2 (inghetat la start): total meciuri terminate + cate s-au terminat 0-0
//   top     = totalul pentru λ >= min, pragul ales de Vlad in Ponturi (transmit_settings.min_lambda)
//   minutes = λ >= min: din meciurile inca 0-0 dupa minutul k, in cate a mai cazut gol
// La minute: un meci terminat 0-0 intra mereu (n-are nevoie de evenimente). Unul cu goluri, dar fara minutul primului gol (cat merge GOAL API),
// nu poate arata scorul la minut, dar nici nu se ignora: altfel 0-0-urile ar fi prea multe. De aceea fiecare meci cu minute cantareste
// (toate meciurile cu atatea goluri) / (cele cu minute si atatea goluri), ca in utils/live-history.js.
const MINUTES = [15, 20, 25, 30, 35, 40, 45, 60];
const TTL = 10 * 60 * 1000;
let cache = null, cacheTs = 0, running = null;

const BASE = `
  SELECT v.fixture_id, v.match_date, (v.lambda_home + v.lambda_away) AS l, h.home_goals + h.away_goals AS g
    FROM lambda_v2 v JOIN fixtures_history h ON h.fixture_id = v.fixture_id
   WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL`;

export const BANDS_SQL = `
  SELECT CASE WHEN l < 2 THEN 0 WHEN l < 2.5 THEN 1 WHEN l < $1::numeric THEN 2 WHEN l < $2::numeric THEN 3 ELSE 4 END AS band,
         count(*)::int AS n, count(*) FILTER (WHERE g = 0)::int AS zero, min(match_date) AS since
    FROM (${BASE}) b GROUP BY 1 ORDER BY 1`;

export const MINUTES_SQL = `
  WITH t AS (
    SELECT b.g, e.f FROM (${BASE}) b
      JOIN LATERAL (
        SELECT min(x.elapsed) FILTER (WHERE x.type = 'Goal' AND COALESCE(x.detail, '') NOT ILIKE '%miss%') AS f
          FROM match_events x WHERE x.fixture_id = b.fixture_id) e ON true
     WHERE b.l >= $2::numeric),
  w AS (
    SELECT g, f, CASE WHEN g = 0 THEN 1 ELSE count(*) OVER (PARTITION BY LEAST(g, 4))::numeric / NULLIF(count(f) OVER (PARTITION BY LEAST(g, 4)), 0) END AS w FROM t)
  SELECT k AS minute, round(sum(w))::int AS n, COALESCE(round(sum(w) FILTER (WHERE g > 0)), 0)::int AS goal
    FROM w CROSS JOIN unnest($1::int[]) AS k
   WHERE g = 0 OR f > k GROUP BY k ORDER BY k`;

// Treptele: 2 | 2,5 | pragul | inca una deasupra, ca pragul sa cada mereu pe o margine.
export const edgesOf = min => [2, 2.5, min, min < 3.2 ? 3.3 : Math.round((min + 0.4) * 10) / 10];
async function readMin() {
  const v = Number((await query('SELECT min_lambda FROM transmit_settings WHERE id=1').catch(() => ({ rows: [] }))).rows[0]?.min_lambda);
  return v > 2.5 && v < 5 ? v : 2.9;
}
async function load(min) {
  const edges = edgesOf(min), [b, m] = await Promise.all([query(BANDS_SQL, [edges[2], edges[3]]), query(MINUTES_SQL, [MINUTES, min])]);
  const bands = [0, 1, 2, 3, 4].map(i => {
    const r = b.rows.find(x => Number(x.band) === i);
    return { n: r ? r.n : 0, zero: r ? r.zero : 0 };
  });
  const since = b.rows.map(r => r.since).filter(Boolean).map(d => new Date(d)).sort((x, y) => x - y)[0] || null;
  const minutes = MINUTES.map(k => {
    const r = m.rows.find(x => Number(x.minute) === k);
    return { minute: k, n: r ? r.n : 0, goal: r ? r.goal : 0 };
  });
  return { min, edges, since, bands, top: { n: bands[3].n + bands[4].n, zero: bands[3].zero + bands[4].zero }, minutes };
}

export default async function handler(req, res) {
  try {
    const min = await readMin();
    if (running) await running.catch(() => {});   // o citire pornita cu alt prag se termina intai
    if (!cache || cache.min !== min || Date.now() - cacheTs > TTL) {
      running = running || load(min).then(d => { cache = d; cacheTs = Date.now(); }).finally(() => { running = null; });
      await running;
    }
    return res.status(200).json({ ok: true, ...cache });
  } catch (e) {
    console.error('[over05-history]', e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
