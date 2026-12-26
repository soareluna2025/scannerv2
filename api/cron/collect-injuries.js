// api/cron/collect-injuries.js — colectare AUTOMATĂ a indisponibililor (tabelul `injuries`).
// Până acum `injuries` se umplea doar când cineva deschidea analiza unui meci (api/enrich.js).
// Aici: pentru meciurile viitoare din următoarele 24h (din `fixtures`) → fetchAndStoreInjuries (1 apel API/meci,
// throttle 6h per meci prin api_markers). Cost: câteva sute de apeluri/zi. NU atinge scoring/NGP/whitelist —
// pură colectare; decizia de a folosi datele în scoring se ia după câteva săptămâni de măsurători.
// Cron: 07:30 și 16:30 — vezi scripts/setup-crontab.sh.
import { query } from '../db.js';
import { fetchAndStoreInjuries } from '../utils/injuries.js';
import { warnOnce } from '../utils/warn.js';
import { BLACKLIST } from '../utils/blacklist.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DEFAULT_LIMIT = 800, MAX_LIMIT = 2000, CONCURRENCY = 3, PAUSE_MS = 150;
let running = false;   // anti-suprapunere în același proces

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (running) return res.status(200).json({ ok: true, skipped: 'deja în rulare' });
  running = true;
  const t0 = Date.now();
  try {
    const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query?.limit, 10) || DEFAULT_LIMIT));
    const { rows } = await query(
      `SELECT f.fixture_id
         FROM fixtures f
        WHERE f.match_date >= NOW() - INTERVAL '1 hour'
          AND f.match_date <  NOW() + INTERVAL '24 hours'
          AND COALESCE(f.league_id, 0) <> ALL($2::int[])
          AND COALESCE(f.status_short, 'NS') IN ('NS', 'TBD', 'PST')
          AND NOT EXISTS (SELECT 1 FROM api_markers m
                           WHERE m.kind = 'injuries_fetch' AND m.ref_key = f.fixture_id::text
                             AND m.created_at > NOW() - INTERVAL '6 hours')
        ORDER BY f.match_date
        LIMIT $1`, [limit, BLACKLIST]);

    const st = { candidates: rows.length, fetched: 0, rows_inserted: 0, failed: 0 };
    let idx = 0;
    const worker = async () => {
      while (true) {
        const i = idx++;
        if (i >= rows.length) return;
        const fid = Number(rows[i].fixture_id);
        const r = await fetchAndStoreInjuries(fid);
        if (r.status === 'ok') { st.fetched++; st.rows_inserted += r.stored; }
        else if (r.status === 'error') { st.failed++; warnOnce('collect-injuries', new Error('fetch/insert eșuat'), `fixture=${fid}`); }
        await sleep(PAUSE_MS);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return res.status(200).json({ ok: true, ...st, limit, duration_s: Math.round((Date.now() - t0) / 1000) });
  } catch (e) {
    warnOnce('collect-injuries:fatal', e);
    return res.status(500).json({ ok: false, error: e.message });
  } finally {
    running = false;
  }
}
