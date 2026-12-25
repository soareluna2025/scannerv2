import { query } from './db.js';

// Starea și scorul unor meciuri după id (read-only, doar baza de date), pentru pagina Preferate.
// GET /api/fixture-status?ids=1,2,3 -> { ok, fx: { id: { s, h, a, ko } } }. fixtures_history (final) are prioritate față de fixtures.
export const SQL = `
  SELECT i.id, COALESCE(h.status_short, f.status_short) AS s, COALESCE(h.match_date, f.match_date) AS ko,
         CASE WHEN h.fixture_id IS NOT NULL THEN h.home_goals ELSE f.home_goals END AS hg,
         CASE WHEN h.fixture_id IS NOT NULL THEN h.away_goals ELSE f.away_goals END AS ag
    FROM unnest($1::int[]) AS i(id)
    LEFT JOIN fixtures f ON f.fixture_id = i.id
    LEFT JOIN fixtures_history h ON h.fixture_id = i.id AND h.status_short IN ('FT','AET','PEN','AWD','WO') AND h.home_goals IS NOT NULL
   WHERE f.fixture_id IS NOT NULL OR h.fixture_id IS NOT NULL`;

export default async function handler(req, res) {
  try {
    const ids = [...new Set(String(req.query?.ids || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 2147483648))].slice(0, 200);
    const fx = {};
    if (ids.length) (await query(SQL, [ids])).rows.forEach(r => { fx[r.id] = { s: r.s, h: r.hg, a: r.ag, ko: r.ko }; });
    res.setHeader('Cache-Control', 'no-cache');
    return res.status(200).json({ ok: true, fx });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
