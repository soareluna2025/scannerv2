// GET /api/matches-history?date=YYYY-MM-DD[&tz=Europe/Berlin]   (tz = fusul telefonului; fără el, UTC)
// Calendar + Istoric meciuri — orice dată (trecut / azi / viitor).
//
// Branching:
//   date < azi → fixtures_history + fixtures terminate, dar încă nemutate în istoric, dedup pe fixture_id
//   date = azi → MERGE fixtures_history (terminate) + fixtures (restul zilei), dedup pe fixture_id
//   date > azi → fixtures (status_short NS/TBD/PST)
//
// Filtru: doar ligile din ALLOWED_LEAGUE_IDS.
// Grupare în răspuns: { groups: [{country, league_name, league_id, matches:[]}] }
// Pe meci, în plus: polymarket_slug; la cele terminate și `lam` (λ v2 total) + `pred` (ce era salvat ÎNAINTE de start).

import { query } from './db.js';
import { ALLOWED_LEAGUE_IDS } from './leagues.js';

const LOGO_BASE = 'https://media.api-sports.io/football/teams/';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const dateParam = String(req.query?.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return res.status(400).json({ ok: false, error: 'date param required: YYYY-MM-DD' });
  }

  const allowedIds = [...ALLOWED_LEAGUE_IDS];
  // Ziua se judecă în fusul telefonului: un meci de la 00:30 stă în ziua lui, nu în cea de dinainte.
  let tz = String(req.query?.tz || 'UTC'), today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); }
  catch (_) { tz = 'UTC'; today = new Date().toISOString().slice(0, 10); }
  const isPast  = dateParam < today;
  const isToday = dateParam === today;

  // Construiește query-ul pentru o sursă dată. fixtures_history NU are coloana `round`
  // (scripts/create-tables.sql) → NULL placeholder pe ramura istorică.
  const buildSql = (source) => {
    const roundExpr = source === 'fixtures_history' ? 'NULL::TEXT' : 'f.round';
    let extraWhere = '';
    if (source === 'fixtures_history') extraWhere = "AND f.status_short IN ('FT','AET','PEN')";
    else if (isPast)                   extraWhere = "AND f.status_short IN ('FT','AET','PEN') AND f.home_goals IS NOT NULL";
    else if (!isToday)                 extraWhere = "AND f.status_short IN ('NS','TBD','PST')";
    return `
      SELECT f.fixture_id,
             f.home_team_name, f.away_team_name,
             f.home_team_id,   f.away_team_id,
             f.home_goals,     f.away_goals,
             f.status_short,   f.match_date,
             f.league_id,      ${roundExpr} AS round,
             l.name    AS league_name,
             l.country AS country,
             th.logo   AS home_logo,
             ta.logo   AS away_logo
        FROM ${source} f
        JOIN leagues l ON l.league_id = f.league_id
        LEFT JOIN teams th ON th.team_id = f.home_team_id
        LEFT JOIN teams ta ON ta.team_id = f.away_team_id
       WHERE f.match_date >= ($1::date::timestamp AT TIME ZONE $3)
         AND f.match_date <  (($1::date + 1)::timestamp AT TIME ZONE $3)
         AND f.league_id = ANY($2)
         ${extraWhere}
       ORDER BY l.country, l.name, f.match_date
    `;
  };

  try {
    let sourceTable, rows;
    if (isPast || isToday) {
      // Azi → MERGE: meciurile deja terminate (fixtures_history, scor real) + cele rămase
      // (fixtures: NS/LIVE/etc.). Înainte, dacă existau ≥1 meciuri terminate azi, se returnau
      // DOAR ele și restul zilei dispărea din calendar. Dedup pe fixture_id, istoricul are prioritate.
      const hist = await query(buildSql('fixtures_history'), [dateParam, allowedIds, tz]);
      const fut  = await query(buildSql('fixtures'),         [dateParam, allowedIds, tz]);
      const seen = new Set(hist.rows.map(r => r.fixture_id));
      rows = [...hist.rows, ...fut.rows.filter(r => !seen.has(r.fixture_id))];
      rows.sort((a, b) =>
        String(a.country || '').localeCompare(String(b.country || '')) ||
        String(a.league_name || '').localeCompare(String(b.league_name || '')) ||
        new Date(a.match_date) - new Date(b.match_date));
      sourceTable = fut.rows.length ? (hist.rows.length ? 'fixtures_history+fixtures' : 'fixtures') : 'fixtures_history';
    } else {
      // Viitor → fixtures (NS/TBD/PST).
      sourceTable = 'fixtures';
      ({ rows } = await query(buildSql(sourceTable), [dateParam, allowedIds, tz]));
    }

    // Date în plus, doar pentru afișare. O tabelă lipsă nu strică lista.
    const ids = rows.map(r => r.fixture_id);
    const byId = async (sql) => {
      try { return new Map((await query(sql, [ids])).rows.map(r => [Number(r.fixture_id), r])); }
      catch (_) { return new Map(); }
    };
    const none = Promise.resolve(new Map());
    const [slugs, lams, preds] = !ids.length ? [new Map(), new Map(), new Map()] : await Promise.all([
      byId('SELECT fixture_id, slug FROM polymarket_links WHERE fixture_id = ANY($1)'),
      isPast || isToday ? byId('SELECT fixture_id, lambda_home + lambda_away AS lam FROM lambda_v2 WHERE fixture_id = ANY($1)') : none,
      isPast || isToday ? byId(`SELECT fixture_id, over15_prob, gg_prob FROM predictions
         WHERE fixture_id = ANY($1) AND (match_date IS NULL OR created_at IS NULL OR created_at <= match_date)`) : none,
    ]);
    const num = v => (v == null ? null : Number(v));

    const groups = new Map();
    for (const r of rows) {
      const key = `${r.country}__${r.league_name}__${r.league_id}`;
      if (!groups.has(key)) {
        groups.set(key, {
          country:     r.country     || '',
          league_id:   r.league_id,
          league_name: r.league_name || '',
          matches: [],
        });
      }
      groups.get(key).matches.push({
        fixture_id:   r.fixture_id,
        home_team_id: r.home_team_id,
        away_team_id: r.away_team_id,
        home_team:    r.home_team_name,
        away_team:    r.away_team_name,
        home_logo:    r.home_logo || (r.home_team_id ? `${LOGO_BASE}${r.home_team_id}.png` : null),
        away_logo:    r.away_logo || (r.away_team_id ? `${LOGO_BASE}${r.away_team_id}.png` : null),
        home_goals:   r.home_goals,
        away_goals:   r.away_goals,
        status_short: r.status_short,
        match_date:   r.match_date,
        round:        r.round || null,
        polymarket_slug: slugs.get(Number(r.fixture_id))?.slug || null,
        lam:          num(lams.get(Number(r.fixture_id))?.lam),
        pred:         preds.has(Number(r.fixture_id))
          ? { o15: num(preds.get(Number(r.fixture_id)).over15_prob), gg: num(preds.get(Number(r.fixture_id)).gg_prob) } : null,
      });
    }

    return res.json({
      ok: true,
      date:   dateParam,
      source: sourceTable,
      count:  rows.length,
      groups: [...groups.values()],
    });
  } catch (e) {
    console.error('[matches-history]', e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
