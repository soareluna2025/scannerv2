// api/cron/collect-teams-stats.js — actualizare ZILNICĂ a `teams_stats`.
// Până acum `teams_stats` se umplea doar manual (admin → „Extragere Echipă"), ultima dată 01.09.2026.
// Aici: pentru echipele cu meci în următoarele 3 zile (din `fixtures`; liga + sezonul sunt deja
// acolo) → UN apel /teams/statistics per (echipă, ligă, sezon) → upsert în teams_stats
// (același upsert ca extract-team.js, pas (d)). Sare peste rândurile actualizate în ultimele 20h.
// Cost API: ~1 apel per echipă/zi (plafon LIMIT, implicit 1500; buget zilnic 300.000).
// NU atinge scoring/NGP/whitelist — pură colectare. Idempotent (ON CONFLICT DO UPDATE).
// Cron: 07:00 (după collect-daily 06:00) — vezi scripts/setup-crontab.sh.
import { query } from '../db.js';
import { fetchApiFootball } from '../utils/fetch-api.js';
import { BLACKLIST } from '../utils/blacklist.js';
import { warnOnce } from '../utils/warn.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DEFAULT_LIMIT = 1500, MAX_LIMIT = 3000, CONCURRENCY = 3, PAUSE_MS = 150;
let running = false;   // anti-suprapunere în același proces

const g = (o, k) => (o && o[k] != null ? Number(o[k]) : null);

async function upsertTeamStats(teamId, leagueId, season, s) {
  await query(
    `INSERT INTO teams_stats
       (team_id, league_id, season, form,
        played_home, played_away, played_total,
        wins_home, wins_away, wins_total,
        draws_home, draws_away, draws_total,
        loses_home, loses_away, loses_total,
        goals_for_home, goals_for_away, goals_for_total,
        goals_against_home, goals_against_away, goals_against_total,
        avg_goals_for, avg_goals_against,
        clean_sheets_home, clean_sheets_away, clean_sheets_total, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,NOW())
     ON CONFLICT (team_id, league_id, season) DO UPDATE SET
       form=EXCLUDED.form,
       played_home=EXCLUDED.played_home, played_away=EXCLUDED.played_away, played_total=EXCLUDED.played_total,
       wins_home=EXCLUDED.wins_home, wins_away=EXCLUDED.wins_away, wins_total=EXCLUDED.wins_total,
       draws_home=EXCLUDED.draws_home, draws_away=EXCLUDED.draws_away, draws_total=EXCLUDED.draws_total,
       loses_home=EXCLUDED.loses_home, loses_away=EXCLUDED.loses_away, loses_total=EXCLUDED.loses_total,
       goals_for_home=EXCLUDED.goals_for_home, goals_for_away=EXCLUDED.goals_for_away, goals_for_total=EXCLUDED.goals_for_total,
       goals_against_home=EXCLUDED.goals_against_home, goals_against_away=EXCLUDED.goals_against_away, goals_against_total=EXCLUDED.goals_against_total,
       avg_goals_for=EXCLUDED.avg_goals_for, avg_goals_against=EXCLUDED.avg_goals_against,
       clean_sheets_home=EXCLUDED.clean_sheets_home, clean_sheets_away=EXCLUDED.clean_sheets_away, clean_sheets_total=EXCLUDED.clean_sheets_total,
       updated_at=NOW()`,
    [
      teamId, leagueId, season, s.form || null,
      g(s.fixtures?.played, 'home'), g(s.fixtures?.played, 'away'), g(s.fixtures?.played, 'total'),
      g(s.fixtures?.wins, 'home'), g(s.fixtures?.wins, 'away'), g(s.fixtures?.wins, 'total'),
      g(s.fixtures?.draws, 'home'), g(s.fixtures?.draws, 'away'), g(s.fixtures?.draws, 'total'),
      g(s.fixtures?.loses, 'home'), g(s.fixtures?.loses, 'away'), g(s.fixtures?.loses, 'total'),
      g(s.goals?.for?.total, 'home'), g(s.goals?.for?.total, 'away'), g(s.goals?.for?.total, 'total'),
      g(s.goals?.against?.total, 'home'), g(s.goals?.against?.total, 'away'), g(s.goals?.against?.total, 'total'),
      s.goals?.for?.average?.total != null ? parseFloat(s.goals.for.average.total) : null,
      s.goals?.against?.average?.total != null ? parseFloat(s.goals.against.average.total) : null,
      g(s.clean_sheet, 'home'), g(s.clean_sheet, 'away'), g(s.clean_sheet, 'total'),
    ]
  );
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (running) return res.status(200).json({ ok: true, skipped: 'deja în rulare' });
  running = true;
  const t0 = Date.now();
  try {
    const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query?.limit, 10) || DEFAULT_LIMIT));
    const { rows } = await query(
      `SELECT DISTINCT t.team_id, f.league_id, f.season
         FROM fixtures f
         CROSS JOIN LATERAL (VALUES (f.home_team_id), (f.away_team_id)) AS t(team_id)
        WHERE f.match_date >= NOW() - INTERVAL '2 hours'
          AND f.match_date <  NOW() + INTERVAL '3 days'
          AND COALESCE(f.status_short, 'NS') IN ('NS', 'TBD', 'PST', '1H', 'HT', '2H')
          AND t.team_id IS NOT NULL AND f.season IS NOT NULL
          AND COALESCE(f.league_id, 0) <> ALL($2::int[])
          AND NOT EXISTS (SELECT 1 FROM teams_stats s
                           WHERE s.team_id = t.team_id AND s.league_id = f.league_id AND s.season = f.season
                             AND s.updated_at > NOW() - INTERVAL '20 hours')
        LIMIT $1`, [limit, BLACKLIST]);

    const st = { candidates: rows.length, upserted: 0, empty: 0, failed: 0 };
    let idx = 0;
    const worker = async () => {
      while (true) {
        const i = idx++;
        if (i >= rows.length) return;
        const { team_id, league_id, season } = rows[i];
        try {
          const r = await fetchApiFootball(`/teams/statistics?league=${league_id}&team=${team_id}&season=${season}`);
          const d = await r.json();
          const s = d.response;
          if (!s || !s.league?.id) { st.empty++; }
          else { await upsertTeamStats(team_id, league_id, season, s); st.upserted++; }
        } catch (e) {
          st.failed++;
          warnOnce('collect-teams-stats', e, `team=${team_id} league=${league_id}`);
        }
        await sleep(PAUSE_MS);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return res.status(200).json({ ok: true, ...st, limit, duration_s: Math.round((Date.now() - t0) / 1000) });
  } catch (e) {
    warnOnce('collect-teams-stats:fatal', e);
    return res.status(500).json({ ok: false, error: e.message });
  } finally {
    running = false;
  }
}
