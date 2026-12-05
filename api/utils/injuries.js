// api/utils/injuries.js — colectare indisponibili (accidentați/suspendați) per meci → tabelul `injuries`.
// Folosit de api/enrich.js (la deschiderea analizei unui meci) și de cron-ul api/cron/collect-injuries.js.
// Throttle 6h per meci prin api_markers (kind 'injuries_fetch'), valabil și pentru răspunsuri GOALE
// (majoritatea meciurilor n-au indisponibili → fără rânduri în `injuries`). Markerul se pune DOAR după un apel reușit.
// match_date se ia din `fixtures` (subselect) — înainte rămânea NULL.
import { query } from '../db.js';
import { fetchApiFootball } from './fetch-api.js';
import { isMarkerFresh, setMarker } from './markers.js';

// Întoarce { status: 'throttled' | 'ok', stored }. Aruncă la eroare doar dacă throwOnError=true.
export async function fetchAndStoreInjuries(fixtureId, { throwOnError = false } = {}) {
  try {
    if (await isMarkerFresh('injuries_fetch', fixtureId, 0.25)) return { status: 'throttled', stored: 0 };
    const r = await fetchApiFootball(`/injuries?fixture=${fixtureId}`);
    const data = await r.json();
    const list = data.response || [];
    let stored = 0;
    for (const item of list) {
      const ins = await query(
        `INSERT INTO injuries
           (fixture_id, league_id, season, team_id, team_name,
            player_id, player_name, type, reason, match_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,(SELECT match_date FROM fixtures WHERE fixture_id=$1))
         ON CONFLICT (fixture_id, player_id) DO NOTHING`,
        [
          fixtureId,
          item.league?.id      || null,
          item.league?.season  || null,
          item.team?.id        || null,
          item.team?.name      || null,
          item.player?.id      || null,
          item.player?.name    || null,
          item.player?.type    || null,
          item.player?.reason  || null,
        ]
      );
      stored += ins.rowCount || 0;
    }
    await setMarker('injuries_fetch', fixtureId);
    return { status: 'ok', stored };
  } catch (e) {
    // NU mai înghițim tăcut (cauza tabelului `injuries` înghețat din 22.05.2026).
    console.error('[injuries] fetchAndStoreInjuries fid=' + fixtureId + ': ' + (e && e.message ? e.message : e));
    if (throwOnError) throw e;
    return { status: 'error', stored: 0 };
  }
}
