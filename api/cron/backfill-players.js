// Cron/admin: POST|GET /api/cron/backfill-players
// Atacă GOLUL real: echipe care AU jucat meciuri (fixtures_history) dar NU au
// jucători în players_season. Pentru fiecare, sezonul cel mai recent JUCAT.
// Refolosește EXACT logica de colectare din collect-players-season.js
// (apel API-Football /players paginat + upsert).
//
// - Idempotent + reluabil: poziția salvată în app_settings (backfill_players_idx).
//   ON CONFLICT (player_id, league_id, season) DO UPDATE (cheia players_season).
// - no_data markers în app_settings când API nu întoarce nimic pt (team,season).
// - Rulează în fundal (fire-and-forget); endpoint-ul răspunde imediat cu starea.
// - Prioritate: ACOPERIRE completă, nu economie API. Doar rate-limit tehnic
//   gestionat de fetchApiFootball (retry 429) + sleep mic între apeluri.
//
// NU atinge scoring/funcții imutabile — doar POPULEAZĂ players_season, tabela pe
// care fallback-ul score7 (calcStrSeason) și pagina de echipă o folosesc deja.

import { query } from '../db.js';
import { fetchApiFootball, hasErrors } from '../utils/fetch-api.js';
import { blockedTeams } from '../utils/blacklist.js';
import { gateState } from '../utils/api-gate.js';
import { hasMarker, setMarker } from '../utils/markers.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// State în memorie (per proces) — evită rulări concurente.
let running = false;
let stopFlag = false;
const state = { running: false, season: null, teamIdx: 0, teamsTotal: 0,
                inserted: 0, teamsDone: 0, noData: 0, marked: null, startedAt: null, finishedAt: null, error: null, lastTeam: null };

async function ensureSettings() {
  await query(`CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMP DEFAULT NOW())`).catch(() => {});
}
async function getSetting(key) {
  try { const r = await query('SELECT value FROM app_settings WHERE key=$1', [key]); return r.rows[0]?.value ?? null; }
  catch { return null; }
}
async function setSetting(key, value) {
  try {
    await query(`INSERT INTO app_settings (key, value) VALUES ($1,$2)
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [key, String(value)]);
  } catch (_) {}
}
async function logCron(status, msg = '') {
  try { await Promise.resolve(/* cron_logs → dispecer */); }
  catch (_) {}
}

// GOLUL REAL: echipe care AU jucat meciuri (fixtures_history) dar NU au jucători
// în players_season. Pentru fiecare, sezonul cel mai recent JUCAT (MAX(season) din
// fixtures_history) → garantăm un sezon în care echipa chiar a jucat (max șansă de
// date la /players). Sursa veche (standings JOIN leagues active) țintea aproape doar
// echipe care AVEAU deja date → gol real ratat.
// Cele deja marcate „fără date la API” ies din listă aici, deci totalul e munca reală. Întâi echipele care au jucat recent.
// Interogarea veche lega fiecare echipă de tot istoricul (OR pe gazde/oaspeți) și ținea minute întregi: butonul părea mort.
export async function teamsGap() {
  const r = await query(
    `WITH x AS (
       SELECT home_team_id AS t, MAX(season) AS s, MAX(match_date) AS d FROM fixtures_history GROUP BY 1
       UNION ALL
       SELECT away_team_id, MAX(season), MAX(match_date) FROM fixtures_history GROUP BY 1
     ), g AS (
       SELECT t, MAX(s) AS s, MAX(d) AS d FROM x
        WHERE t IS NOT NULL AND s IS NOT NULL AND NOT EXISTS (SELECT 1 FROM players_season p WHERE p.team_id = x.t)
        GROUP BY t
     )
     SELECT g.t AS team_id, g.s AS season, (m.ref_key IS NOT NULL) AS marked
       FROM g LEFT JOIN api_markers m ON m.kind = 'no_data:players' AND m.ref_key = g.t || ':' || g.s
      WHERE g.t <> ALL($1::int[])
      ORDER BY g.d DESC NULLS LAST, g.t`, [await blockedTeams()]);
  return { work: r.rows.filter(x => !x.marked).map(x => ({ teamId: Number(x.team_id), season: Number(x.season) })),
           marked: r.rows.filter(x => x.marked).length };
}

// Colectare players_season pt o echipă+sezon (paginat) — logică identică cu
// collect-players-season.js. Întoarce nr. de rânduri upsert-ate (-1 = no_data).
export async function collectTeamSeason(teamId, season) {
  let inserted = 0;
  let any = false;
  let page = 1;
  while (true) {
    const r = await fetchApiFootball(`/players?team=${teamId}&season=${season}&page=${page}`, { prio: 2, stop: () => stopFlag });
    const d = await r.json();
    if (hasErrors(d.errors)) throw Object.assign(new Error('API: ' + JSON.stringify(d.errors).slice(0, 200)), { halt: !!(d.errors.plan || d.errors.token || d.errors.access || d.errors.requests) });   // refuz ≠ „fără date”
    const totalPages = d.paging?.total || 1;

    for (const item of (d.response || [])) {
      const p = item.player;
      const s = item.statistics?.[0];
      if (!p?.id || !s?.league?.id) continue;
      any = true;
      await query(
        `INSERT INTO players_season
           (player_id, team_id, league_id, season, player_name, nationality, position, age,
            appearances, lineups, minutes, goals, assists, yellow_cards, red_cards, rating,
            pass_accuracy, shots_on_target)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (player_id, league_id, season) DO UPDATE SET
           goals=EXCLUDED.goals, assists=EXCLUDED.assists,
           appearances=EXCLUDED.appearances, rating=EXCLUDED.rating,
           minutes=EXCLUDED.minutes,
           pass_accuracy=EXCLUDED.pass_accuracy,
           shots_on_target=EXCLUDED.shots_on_target,
           updated_at=NOW()`,
        [
          p.id, s.team?.id || teamId, s.league.id, season,
          p.name || null, p.nationality || null,
          s.games?.position || null, p.age || null,
          s.games?.appearences || 0,
          s.games?.lineups || 0,
          s.games?.minutes || 0,
          s.goals?.total || 0,
          s.goals?.assists || 0,
          s.cards?.yellow || 0,
          s.cards?.red || 0,
          s.games?.rating ? parseFloat(s.games.rating) : null,
          s.passes?.accuracy != null ? parseFloat(s.passes.accuracy) : null,
          s.shots?.on || 0,
        ]
      );
      inserted++;
    }
    if (page >= totalPages || !(d.response?.length)) break;
    page++;
    await sleep(250);
  }
  return any ? inserted : -1;
}

const RUN_KEY = 'backfill_players_running';
// După o repornire a aplicației (instalare) colectarea întreruptă continuă singură, ca la meciuri.
export async function resumePlayersOnStartup() {
  if (running || await getSetting(RUN_KEY) !== 'true') return;
  console.log('[backfill-players] continuă după repornire');
  runLoop().catch(e => console.error('[backfill-players] fatal:', e.message));
}

async function runLoop() {
  running = true; stopFlag = false;
  state.running = true; state.startedAt = new Date().toISOString();
  state.error = null; state.inserted = 0; state.teamsDone = 0; state.noData = 0; state.teamsTotal = 0; state.finishedAt = null;

  await setSetting(RUN_KEY, 'true');

  try {
    // Lista = GOLUL real: o intrare per echipă (team_id + sezonul ei cel mai recent jucat).
    const { work, marked } = await teamsGap();
    state.teamsTotal = work.length; state.marked = marked;

    // Mereu de la început: lista are DOAR echipele care încă n-au jucători (cele terminate au ieșit din ea, cele fără date
    // la API au marcaj). Un loc salvat pe o listă care se scurtează sărea peste echipe nefăcute.
    for (let i = 0; i < work.length; i++) {
      if (stopFlag) break;
      const { season, teamId } = work[i];
      state.season = season; state.teamIdx = i; state.lastTeam = teamId;

      // no_data marker: sări echipele deja marcate fără date (idempotent) — api_markers.
      const ndRef = `${teamId}:${season}`;
      if (await hasMarker('no_data:players', ndRef)) { state.teamsDone++; continue; }

      try {
        const n = await collectTeamSeason(teamId, season);
        if (n === -1) { state.noData++; await setMarker('no_data:players', ndRef); }
        else { state.inserted += n; }
      } catch (e) {
        // eroare tranzitorie (rate-limit etc.) — NU marca no_data, reia data viitoare.
        if (e.stopped) break;
        console.error(`[backfill-players] team ${teamId} season ${season}: ${e.message}`);
        if (e.halt) { state.error = e.message; break; }
      }
      state.teamsDone++;
      await sleep(250);

      // Log progres periodic în cron_logs (la fiecare 50 echipe).
      if (state.teamsDone % 50 === 0) {
        await logCron('success', `progres ${state.teamsDone}/${state.teamsTotal} inserted:${state.inserted} noData:${state.noData}`);
      }
    }

    await logCron('success', `DONE ${state.teamsDone}/${state.teamsTotal} inserted:${state.inserted} noData:${state.noData}${stopFlag ? ' (stopped)' : ''}`);
  } catch (e) {
    console.error('[backfill-players]', e.message); state.error = e.message;   // se vede în panou, nu „lista e goală”
  } finally {
    await setSetting(RUN_KEY, 'false');   // terminat, oprit de tine sau refuzat de API: nu mai pornește singur
    running = false; stopFlag = false; state.running = false; state.finishedAt = new Date().toISOString();
  }
}

export default async function handler(req, res) {
  await ensureSettings();
  const action = (req.query?.action || '').toLowerCase();

  if (action === 'status') {
    return res.status(200).json({ ok: true, ...state, gate: gateState() });
  }
  if (action === 'stop') {
    if (running) stopFlag = true;   // altfel rămânea ridicat și oprea și „extrage o echipă”
    return res.status(200).json({ ok: true, stopping: true });
  }

  // START (default)
  if (running) {
    return res.status(200).json({ ok: true, already_running: true, ...state });
  }
  // Răspunde imediat; lista se caută în fundal, iar panoul arată „Caută echipele…”.
  runLoop().catch(e => { console.error('[backfill-players] fatal:', e.message); });
  return res.status(200).json({
    ok: true, started: true,
    note: 'Rulează în fundal (gol players_season). Verifică ?action=status pentru progres.',
  });
}
