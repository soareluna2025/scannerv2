// Cron: GET /api/cron/collect-squads
// Colecteaza loturile echipelor cu meciuri in urmatoarele 30 zile
// Rulare: zilnic 02:00 — ~200 apeluri API/run

import { query } from '../db.js';
import { fetchApiFootball, hasErrors } from '../utils/fetch-api.js';
import { blockedTeams } from '../utils/blacklist.js';
import { setMarker } from '../utils/markers.js';

import { seasonForTeam } from '../utils/season.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function logCron(status, msg = '') {
  try {
    await Promise.resolve(/* cron_logs → dispecer */);
  } catch (_) {}
}

export default async function handler(req, res) {
  try {
    const { rows: teams } = await query(
      // Întâi echipele neîncercate niciodată, apoi cele mai vechi: așa ajunge la toate, pe rând (300 pe zi). Înainte lua
      // mereu cam aceleași. Încercarea se notează și când API-ul nu are nimic, altfel acele echipe ar ocupa locul zilnic.
      `SELECT t.team_id FROM (
         SELECT home_team_id AS team_id FROM fixtures
         WHERE match_date >= NOW() AND match_date <= NOW() + INTERVAL '30 days'
         UNION
         SELECT away_team_id FROM fixtures
         WHERE match_date >= NOW() AND match_date <= NOW() + INTERVAL '30 days'
       ) t
       LEFT JOIN (SELECT team_id, MAX(updated_at)::timestamptz AS u FROM squads GROUP BY 1) d ON d.team_id = t.team_id
       LEFT JOIN api_markers k ON k.kind = 'squads_try' AND k.ref_key = t.team_id::text
       WHERE t.team_id IS NOT NULL AND t.team_id <> ALL($1::int[])
       ORDER BY GREATEST(d.u, k.created_at) ASC NULLS FIRST, t.team_id
       LIMIT 300`, [await blockedTeams()]
    );

    if (!teams.length) {
      await logCron('success', 'no teams');
      return res.status(200).json({ inserted: 0, teams: 0 });
    }

    let inserted = 0, failed = 0, stop = null;

    for (const { team_id } of teams) {
      try {
        const SEASON = await seasonForTeam(team_id); // sezon dinamic per echipă
        const r = await fetchApiFootball(`/players/squads?team=${team_id}`);
        const d = await r.json();
        if (hasErrors(d.errors)) { if (d.errors.plan || d.errors.token || d.errors.access || d.errors.requests) stop = JSON.stringify(d.errors).slice(0, 200); throw new Error('API'); }

        for (const item of (d.response || [])) {
          for (const pl of (item.players || [])) {
            if (!pl.id) continue;
            await query(
              `INSERT INTO squads (team_id, season, player_id, player_name, number, position, age, photo)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
               ON CONFLICT (team_id, season, player_id) DO UPDATE SET
                 number=EXCLUDED.number, position=EXCLUDED.position,
                 age=EXCLUDED.age, updated_at=NOW()`,
              [
                team_id, SEASON,
                pl.id, pl.name || null,
                pl.number || null,
                pl.position || null,
                pl.age || null,
                pl.photo || null,
              ]
            );
            inserted++;
          }
        }
        await setMarker('squads_try', team_id);
      } catch (_) { failed++; }
      if (stop) break;   // plan expirat sau cotă terminată: nu mai cerem degeaba
      await sleep(300);
    }

    await logCron('success', `inserted:${inserted} teams:${teams.length}`);
    return res.status(200).json({ inserted, teams: teams.length, errors: failed, ...(stop ? { ok: false, error: stop } : {}) });
  } catch (e) {
    await logCron('error', e.message);
    return res.status(500).json({ error: e.message });
  }
}
