// Endpoint public care returneaza tabela de calibrare actualizata din DB
// (generata de cron-ul recalibrate-tables). Frontend o foloseste pentru
// G2_CALIBRATION dinamica in loc de hardcoded.
//
// GET /api/calibration
// Response: { ok: true, generated_at, modules: {moduleKey: {buckets, n, brier}} }

import { query } from './db.js';
import { rebuildLiveHistory } from './cron/calibrate-live.js';

let _cache = null;
let _cacheTs = 0;
let _buildTs = 0;
const CACHE_TTL = 10 * 60 * 1000;  // 10 min

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (_cache && Date.now() - _cacheTs < CACHE_TTL) {
    return res.status(200).json({ ok: true, cached: true, ..._cache });
  }

  try {
    const { rows } = await query(`
      SELECT module, league_group, buckets, sample_size, brier_score, generated_at
      FROM calibration_tables
      ORDER BY module, league_group
    `).catch(() => ({ rows: [] }));

    // Cheie plată pentru frontend: 'goals_total_2.5' (global) sau 'goals_total_2.5_low'
    // Frontend caută întâi module_group, apoi fallback la module global.
    const modules = {};
    for (const r of rows) {
      const grp = r.league_group || 'global';
      const key = grp === 'global' ? r.module : `${r.module}_${grp}`;
      modules[key] = {
        buckets:      r.buckets,
        n:            Number(r.sample_size || 0),
        brier:        r.brier_score ? Number(r.brier_score) : null,
        updated:      r.generated_at,
        league_group: grp,
      };
    }

    // Istoric LIVE pe scor exact și minut: live['0-0'] = { n: [89], over05: [89], … } (index 0 = minutul 1)
    const { rows: liveRows } = await query(`
      SELECT score_state, market, n_samples, real_pct::float8[] AS pct FROM calibration_live_exact
    `).catch(() => ({ rows: [] }));
    const live = {};
    for (const r of liveRows) {
      const o = live[r.score_state] || (live[r.score_state] = { n: r.n_samples });
      o[r.market] = r.pct;
    }
    if (!live.toate && Date.now() - _buildTs > 60 * 60 * 1000) {   // prima instalare (sau rând nou): calculul pornește în fundal
      _buildTs = Date.now();
      rebuildLiveHistory()
        .then(r => { _cache = null; console.log('[calibration] istoric live calculat:', JSON.stringify(r)); })
        .catch(e => console.error('[calibration] istoric live:', e.message));
    }

    const { rows: cntRows } = await query(`
      SELECT COUNT(*) AS n FROM predictions
      WHERE result_over15 IS NOT NULL
    `).catch(() => ({ rows: [{ n: 0 }] }));

    const result = {
      generated_at: rows.length ? rows[0].generated_at : null,
      modules,
      live,
      predictions_count: Number(cntRows[0]?.n || 0),
    };
    _cache = result;
    _cacheTs = Date.now();

    return res.status(200).json({ ok: true, cached: false, ...result });
  } catch (e) {
    console.error('[calibration]', e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
