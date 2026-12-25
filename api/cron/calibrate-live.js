// „Meciuri asemănătoare” (ecranul meciului LIVE): din istoric, câte meciuri aveau același scor la același minut
// și în câte s-a împlinit fiecare piață. Regulile de numărare: api/utils/live-history.js.
//
// Scrie calibration_live_exact: un rând pe (scor, piață), cu 89 de valori (minutele 1–89), plus rândul ('toate', 'rest').
// Tabela veche calibration_live nu mai e scrisă și nici citită; rămâne pentru revenirea la varianta dinainte.
//
// GET /api/cron/calibrate-live — cron: 30 5 * * 0 (duminica 05:30). Dacă tabela e goală (prima instalare),
// /api/calibration pornește singur calculul.

import { query } from '../db.js';
import { createHistory, eachMatch } from '../utils/live-history.js';

let running = null;

export function rebuildLiveHistory() {
  running = running || build().finally(() => { running = null; });
  return running;
}

async function build() {
  await query(`
    CREATE TABLE IF NOT EXISTS calibration_live_exact (
      score_state   TEXT NOT NULL,
      market        TEXT NOT NULL,
      n_samples     INT[] NOT NULL,
      real_pct      NUMERIC(4,1)[] NOT NULL,
      generated_at  TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (score_state, market)
    )
  `);
  const hist = createHistory();
  await eachMatch(query, (r, timeline) => hist.add(r.h, r.a, timeline));
  const res = hist.result();
  // Rândul ('toate', 'rest') = ce parte din goluri se dă după fiecare minut; cu λ v2 dă „Încă un gol” și „Cine mai marchează”
  res.toate = { n: res['0-0']?.n || Array(89).fill(0), rest: hist.rest() };
  let rows = 0;
  for (const [score, o] of Object.entries(res)) {
    for (const [market, pct] of Object.entries(o)) {
      if (market === 'n') continue;
      await query(`
        INSERT INTO calibration_live_exact (score_state, market, n_samples, real_pct, generated_at)
        VALUES ($1, $2, $3::int[], $4::numeric[], NOW())
        ON CONFLICT (score_state, market) DO UPDATE SET
          n_samples = EXCLUDED.n_samples, real_pct = EXCLUDED.real_pct, generated_at = EXCLUDED.generated_at
      `, [score, market, o.n, pct]);
      rows++;
    }
  }
  return { matches: hist.total, complete: hist.complete, rows };
}

export default async function handler(req, res) {
  try {
    const r = await rebuildLiveHistory();
    return res.status(200).json({ ok: true, ...r });
  } catch (e) {
    console.error('[calibrate-live]', e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
