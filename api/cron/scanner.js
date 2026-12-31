// api/cron/scanner.js
// Modul continuu — pornit din server.js la startup via startScanner().
// Înlocuiește crontab-ul "* * * * *" al cron/scan.js cu 3 timere setInterval.
//
// Ciclu 1 — scanLive10s   — la fiecare  10 secunde
// Ciclu 2 — scanLiveStats — la fiecare  60 secunde
// Ciclu 3 — scanPreMatch  — la fiecare  60 minute
//
// scan.js rămâne neschimbat (disponibil manual la /api/cron/scan).

import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { query } from '../db.js';
import { gate, noteHeaders, noteLimited } from '../utils/api-gate.js';
import { warnCatch } from '../utils/warn.js';
import { seasonForDate } from '../utils/season.js';
import { logPrediction } from '../log-prediction.js';
import { ALLOWED_LEAGUE_IDS } from '../leagues.js';
import { isAllowedMatch } from '../utils/league-filter.js';
import { guardUrl } from '../utils/blacklist.js';
import { apiOff, goalOn, goalOnNow } from '../utils/api-switch.js';
import { createGoalFeed } from '../utils/goal-feed.js';
import { createPolyScores, isSwapped } from '../utils/polymarket-score.js';
import { noteLiveOk, noteLiveFail } from '../utils/live-state.js';
import { readAction, actionOf, pointsOf } from '../utils/action-score.js';
import { createHistory } from '../utils/action-history.js';
import { createActionKeep } from '../utils/action-keep.js';
import { createBackup, needsBackup, keepBackup, isNil, localDay, MONTH_LIMIT, LAST_MINUTE } from '../utils/backup-stats.js';
import { calcFeatures, calcNextGoal, calcNextGoalWindow, calcGG, calcMarkets } from '../utils/live-score.js';
import { calibrateNgp, isShadowFixture, calibrateNgpWithTimedecay, ngpFromTable } from '../utils/ngp-calibration.js';
import { resolveThreshold } from '../adaptive-threshold.js';
import { trackElapsed, freezeReason, maybeLogFrozen, clearFreeze, snapshotFreeze, restoreFreeze } from '../utils/freeze-state.js';

const FOOTBALL_KEY = process.env.FOOTBALL_API_KEY || process.env.APIFOOTBALL_KEY || process.env.API_FOOTBALL_KEY;

// ── GOAL API: sursa live provizorie, doar meciurile de pe Polymarket (utils/goal-feed.js) ──
// Cheia stă în /root/.goal-api, pusă de Vlad; nu intră în repo, în .env sau în jurnal.
let _goalKey = '', _goalKeyAt = 0;
function goalKey() {
  if (Date.now() - _goalKeyAt > 60_000) {
    _goalKeyAt = Date.now();
    try { _goalKey = readFileSync(process.env.GOAL_KEY_FILE || '/root/.goal-api', 'utf8').trim().split(/\s+/).pop(); } catch { _goalKey = ''; }
  }
  return _goalKey;
}
const OURS_SQL = `SELECT f.fixture_id, p.slug, p.title, f.match_date, f.league_id, f.home_team_id, f.away_team_id, l.name AS league, l.country, l.logo AS flag,
            COALESCE(th.name, f.home_team_name) AS home, th.logo AS home_logo, COALESCE(ta.name, f.away_team_name) AS away, ta.logo AS away_logo
       FROM fixtures f JOIN polymarket_links p ON p.fixture_id = f.fixture_id
       LEFT JOIN leagues l ON l.league_id = f.league_id
       LEFT JOIN teams th ON th.team_id = f.home_team_id LEFT JOIN teams ta ON ta.team_id = f.away_team_id
      WHERE f.status_short NOT IN ('FT','AET','PEN','PST','CANC','ABD','AWD','WO')
        AND NOT EXISTS (SELECT 1 FROM fixtures_history h WHERE h.fixture_id = f.fixture_id AND h.status_short = 'FT')`;
const toMatch = r => ({
    _pm: { slug: r.slug, swap: isSwapped(r.title, r.home, r.away) },
    fixture: { id: Number(r.fixture_id), date: new Date(r.match_date).toISOString(), referee: null },
    league: { id: r.league_id, name: r.league || '', country: r.country || '', flag: r.flag || '' },
    teams: { home: { id: r.home_team_id, name: r.home, logo: r.home_logo || null }, away: { id: r.away_team_id, name: r.away, logo: r.away_logo || null } },
});
const polymarketBetween = async (from, to) => (await query(`${OURS_SQL} AND f.match_date BETWEEN NOW() - $1::interval AND NOW() + $2::interval ORDER BY f.match_date`, [from, to]))
  .rows.map(toMatch).filter(m => isAllowedMatch(m, ALLOWED_LEAGUE_IDS));
// Punctele din ultimele 10 minute jucate, pentru fiecare meci live; aceleasi cifre pe cartonase si la bot (api/transmit.js).
const actionLog = createHistory({ query, log });
const actionKeep = createActionKeep({ query, log });   // suturile si cornerele raman dupa repornire
global.recentAction = id => actionLog.recent(id);
const poly = createPolyScores({ Socket: WebSocket, log });
const goalFeed = createGoalFeed({ key: goalKey, loadFixtures: () => polymarketBetween('3 hours 30 minutes', '10 minutes'), Socket: WebSocket, log, poly,
  priority: () => global.botPriority?.() || null });   // Alese și meciul cu pariu (api/transmit.js)
// Pentru bot: întâi ce știe canalul, apoi finalurile deja salvate în bază.
global.goalByIds = async ids => {
  const out = goalFeed.byIds(ids), have = new Set(out.map(m => Number(m.fixture.id))), rest = ids.map(Number).filter(id => !have.has(id));
  if (rest.length) for (const r of (await query(`SELECT fixture_id, match_date, home_goals, away_goals, home_team_id, away_team_id FROM fixtures_history
      WHERE fixture_id = ANY($1::bigint[]) AND status_short = 'FT' AND home_goals IS NOT NULL AND away_goals IS NOT NULL`, [rest])).rows)
    out.push({ fixture: { id: Number(r.fixture_id), date: new Date(r.match_date).toISOString(), status: { short: 'FT', elapsed: 90, extra: null } },
      teams: { home: { id: r.home_team_id }, away: { id: r.away_team_id } }, goals: { home: r.home_goals, away: r.away_goals } });
  return out;
};
// Meciurile jucate cât n-am avut date (sau pe care GOAL nu le-a găsit): scorul final de la Polymarket, ca să intre în λ v2 și să se închidă la bot.
const _finalAsk = new Map();
let _finalDayAt = 0;
async function catchUpFinals() {
  if (!await goalOn()) return;
  const t = Date.now(), list = (await polymarketBetween('40 hours', '-105 minutes'))
    .filter(m => !goalFeed.byIds([m.fixture.id]).length && t >= (_finalAsk.get(m.fixture.id) || 0)).slice(0, 40);
  let saved = 0;
  const save = async (m, s, from) => {
    const done = { ...m, fixture: { ...m.fixture, status: { short: 'FT', elapsed: 90 } }, goals: s };
    await saveFormStats(done);
    await freshenFixtureFinal(done, m.fixture.id, 'FT');
    await resolveOutcome(m.fixture.id, s.home + s.away >= 2 ? 'WIN' : 'LOSS', s.home, s.away);
    saved++; log(`final ${from}: ${m.teams.home.name} ${s.home}-${s.away} ${m.teams.away.name}`);
  };
  const none = [];   // Polymarket nu ține scorul la toate meciurile: restul se cer de la GOAL
  for (let i = 0; i < list.length; i += 5) await Promise.all(list.slice(i, i + 5).map(async ({ _pm, ...m }) => {
    _finalAsk.set(m.fixture.id, t + 10 * 60_000);
    try {
      const s = await poly.final(_pm.slug, _pm.swap, Date.parse(m.fixture.date));
      if (s) await save(m, s, 'Polymarket'); else none.push(m);
    } catch (e) { log(`final Polymarket ${m.fixture.id}: ${e.message}`); }
  }));
  const late = none.filter(m => t - Date.parse(m.fixture.date) > 135 * 60_000);
  if (late.length && t - _finalDayAt > 45 * 60_000) {
    _finalDayAt = t;
    try {
      for (const day of new Set(late.map(m => m.fixture.date.slice(0, 10)))) {
        const mine = late.filter(m => m.fixture.date.startsWith(day)), got = await goalFeed.finals(day, mine);
        for (const m of mine) if (got.has(m.fixture.id)) await save(m, got.get(m.fixture.id), 'GOAL');
      }
    } catch (e) { log(`finaluri GOAL: ${e.message}`); }
  }
  if (_finalAsk.size > 500) _finalAsk.clear();
  if (list.length) log(`finaluri: ${saved} din ${list.length}`);
}
export const goalStatus = () => goalFeed.status();
export function goalReset() { _goalKeyAt = 0; _finalAsk.clear(); _finalDayAt = 0; goalFeed.stop(); global.liveAction?.clear(); global._emptyLiveStreak = 99; }   // schimbarea sursei: nimic din cea veche nu rămâne
async function readLive() {
  if (!await goalOn()) return fetchWithRetry('/fixtures?live=all');
  goalFeed.work().catch(e => log(`GOAL: ${e.message}`));   // în fundal: o cerere lentă nu ține scannerul pe loc
  return goalFeed.live();
}
// Media vine de pe canalul GOAL; meciurile fără șuturi și cornere acolo trec la MoviOdds, ca până acum.
async function scanGoalStats() {
  const actions = (global.liveAction ||= new Map());
  for (const [id, a] of actions) if (Date.now() - (a.seen ?? a.at) > 600_000) actions.delete(id);
  apiEmpty.clear();
  for (const id of Object.keys(liveCache)) {
    const s = goalFeed.stats(id);
    if (!s) apiEmpty.add(Number(id));
    else if (!keepBackup(actions.get(Number(id)), s, Date.now())) actions.set(Number(id), s);
  }
  fillMissingStats(actions).catch(e => log(`fillMissingStats: ${e.message}`));
}

const LIVE_STATUS = new Set(['1H', '2H', 'HT', 'ET', 'BT', 'P', 'LIVE', 'INT']);
const DONE_STATUS = new Set(['FT', 'AET', 'PEN']);
// Statusuri terminale EXTRA (meci ne-jucat/anulat/amânat) — scoatem cardul din live.
// NU includem SUSP/INT (pot relua — prune-by-absence le acoperă dacă chiar dispar).
const TERMINAL_EXTRA = new Set(['CANC', 'ABD', 'PST', 'WO', 'AWD']);
const LIVE_PRUNE_MS = 90_000;  // prune-by-absence: șterge din liveCache dacă nu mai e văzut 90s
// Freeze-detection (minut înghețat): stare PARTAJATĂ în utils/freeze-state.js
// (_lastElapsed/_frozenSince persistă între re-add-uri). Aici DOAR tracking + filtrare
// la ieșire — NU mai ștergem liveCache pe motiv de îngheț (evită bucla delete/re-add).

// Stare în memorie
const liveCache         = {}; // { [fixtureId]: { home_goals, away_goals, status, minute, lineupsFetched } }
const prematchCache     = {}; // { [fixtureId]: { ts, composite } }
const _lastBroadcastSnap = {}; // { [fixtureId]: snap string } — pentru delta updates

let _scanCounter = 0;

function getMatchPriority(m) {
  const sh  = m.fixture?.status?.short || '';
  const mn  = m.fixture?.status?.elapsed ?? 0;
  const hg  = m.goals?.home ?? 0;
  const ag  = m.goals?.away ?? 0;
  const diff = Math.abs(hg - ag);
  if (DONE_STATUS.has(sh) || sh === 'HT') return 'low';
  // Aliniat cu matchPriorityBucket: mn≥50 OR diff≤1 → HIGH (un meci HIGH în bucket
  // nu mai e throttle-uit la fetch-ul de detaliu). NGP nu e disponibil aici (fără
  // input prevNg), deci folosim doar minut + diferența de scor.
  if (mn >= 50 || diff <= 1) return 'high';
  return 'medium';
}

async function fetchWithRetry(path, maxRetries = 2) {
  await guardUrl(path);
  const url = `https://v3.football.api-sports.io${path}`;
  const headers = { 'x-apisports-key': FOOTBALL_KEY };
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      await gate(path.includes('live=') ? 0 : 1);   // scorurile live trec mereu; statisticile live, înaintea backfill-ului, fără vârfuri
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
      noteHeaders(r.headers);
      // Limita pe minut: backfill-ul se oprește (noteLimited), live-ul reîncearcă după 2 s, nu după 30–60 s.
      if (r.status === 429) { noteLimited(); throw new Error('HTTP 429'); }
      const d = await r.json();
      if (d?.errors?.rateLimit) noteLimited();
      // API-Football întoarce 200 + {errors:{...}, response:[]} la rate-limit/eroare internă.
      // Înainte = „0 meciuri live" → scanner-ul trimitea removal pentru TOATE meciurile (ecran gol).
      const errs = d && d.errors;
      const hasErr = Array.isArray(errs) ? errs.length > 0 : (errs && typeof errs === 'object' && Object.keys(errs).length > 0);
      if (hasErr) throw new Error('API errors: ' + JSON.stringify(errs).slice(0, 160));
      return d.response || [];
    } catch (e) {
      if (attempt === maxRetries) throw e;
      await sleep(2000);
    }
  }
  return [];
}

const formCache = {}; // { [key]: { ts, val } }
const FORM_CACHE_TTL = 3_600_000; // 1 hour
const FORM_CACHE_MAX = 500;

function evictFormCache() {
  const keys = Object.keys(formCache);
  if (keys.length > FORM_CACHE_MAX) {
    keys.slice(0, Math.floor(FORM_CACHE_MAX / 2)).forEach(k => delete formCache[k]);
  }
}

function log(msg) { console.log(`[scanner] ${new Date().toISOString()} ${msg}`); }

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function getFormGoals(teamId, isHome) {
  const cKey = `${teamId}:${isHome ? 'h' : 'a'}`;
  const hit = formCache[cKey];
  if (hit && (Date.now() - hit.ts) < FORM_CACHE_TTL) return hit.val;
  try {
    // Încearcă tabelul fixtures (dacă e populat)
    const col   = isHome ? 'home_goals' : 'away_goals';
    const idCol = isHome ? 'home_team_id' : 'away_team_id';
    const r = await query(
      `SELECT AVG(sub.g::numeric) AS avg_g, COUNT(*) AS cnt FROM (
         SELECT ${col} AS g FROM fixtures_history
         WHERE ${idCol} = $1 AND status_short = 'FT' AND ${col} IS NOT NULL
         ORDER BY match_date DESC LIMIT 10
       ) sub`,
      [teamId]
    );
    const row = r.rows[0];
    if (row && parseInt(row.cnt) >= 3) {
      const val = parseFloat(row.avg_g) || 0.35;
      formCache[cKey] = { ts: Date.now(), val };
      return val;
    }
    // Fallback: player_stats — suma goluri per meci pentru această echipă
    const r2 = await query(
      `SELECT AVG(team_goals::numeric) AS avg_g, COUNT(*) AS cnt FROM (
         SELECT fixture_id, SUM(goals) AS team_goals
         FROM player_stats
         WHERE team_id = $1
         GROUP BY fixture_id
         ORDER BY fixture_id DESC
         LIMIT 10
       ) sub`,
      [teamId]
    );
    const row2 = r2.rows[0];
    const val = (row2 && parseInt(row2.cnt) >= 3) ? (parseFloat(row2.avg_g) || 0.35) : 0.35;
    evictFormCache();
    formCache[cKey] = { ts: Date.now(), val };
    return val;
  } catch (_) {
    return 0.35;
  }
}

async function apiFetch(path) {
  await guardUrl(path);
  await gate(1);
  const r = await fetch(`https://v3.football.api-sports.io${path}`, {
    headers: { 'x-apisports-key': FOOTBALL_KEY },
  });
  noteHeaders(r.headers);
  const d = await r.json();
  return d.response || [];
}

// ── Scoring — extras în api/utils/live-score.js ───────────────────────────────
// Funcțiile poissonProb/mkt/getStat/calcFeatures/calcNextGoal/calcGG/calcMarkets
// sunt importate la începutul fișierului din ../utils/live-score.js

// ── DB helpers — copiate verbatim din cron/scan.js ────────────────────────────

// Asigura coloana ng_15min exista (idempotent, la boot).
let _ng15ColumnEnsured = false;
async function ensureNg15Column() {
  if (_ng15ColumnEnsured) return;
  try {
    await query(`ALTER TABLE match_snapshots ADD COLUMN IF NOT EXISTS ng_15min INTEGER`);
    _ng15ColumnEnsured = true;
  } catch (e) {
    log(`ALTER TABLE ng_15min skipped: ${e.message}`);
  }
}

// Împarte NGP total pe echipe proporțional cu xG-ul live (fallback 50/50 dacă xG=0).
// Folosită DOAR de saveLiveStats: live_stats.ngp_home+ngp_away = NGP total (citit de enrich.js
// pentru score4 live și de worldcup.js). Split-ul NU mai e afișat/alertat/servit în feed.
function splitNgp(ngTotal, hxg, axg) {
  if (!(ngTotal > 0)) return { home: null, away: null };
  const h = Math.max(0, hxg || 0);
  const a = Math.max(0, axg || 0);
  const sum = h + a;
  if (sum > 0) {
    return { home: +(ngTotal * (h / sum)).toFixed(2), away: +(ngTotal * (a / sum)).toFixed(2) };
  }
  return { home: +(ngTotal / 2).toFixed(2), away: +(ngTotal / 2).toFixed(2) };
}

async function upsertSnapshot(row) {
  await ensureNg15Column();
  await query(
    `INSERT INTO match_snapshots
       (fixture_id, league_id, home_team, away_team,
        status_short, minute, home_goals, away_goals,
        ng, over15, outcome, ng_15min)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (fixture_id) DO UPDATE SET
       status_short=EXCLUDED.status_short,
       minute=EXCLUDED.minute,
       home_goals=EXCLUDED.home_goals,
       away_goals=EXCLUDED.away_goals,
       ng=EXCLUDED.ng,
       over15=EXCLUDED.over15,
       outcome=EXCLUDED.outcome,
       ng_15min=EXCLUDED.ng_15min`,
    [
      row.fixture_id, row.league_id, row.home_team, row.away_team,
      row.status_short, row.minute, row.home_goals, row.away_goals,
      row.ng, row.over15, row.outcome || 'LIVE', row.ng_15min ?? null,
    ]
  );
}

// [FEATURE_NGP_TABLE_LOG] Jurnal de umbra: valoarea de pe card vs tabelul empiric, pe minut.
// Doar INSERT intr-un tabel nou; NU schimba ce vede utilizatorul si nu intra in alerte.
let _ngpShadowEnsured = false;
const _ngpShadowLast = new Map();      // fixture_id -> ultimul minut logat (1 rand/minut)
async function logNgpShadow(id, leagueId, minute, ngProd, ngRaw, ngTable, goals) {
  if (!_ngpShadowEnsured) {
    await query(`CREATE TABLE IF NOT EXISTS ngp_shadow (
      fixture_id INTEGER NOT NULL, minute INTEGER NOT NULL, league_id INTEGER,
      ng_prod INTEGER, ng_raw INTEGER, ng_table NUMERIC(5,1), goals_total INTEGER,
      created_at TIMESTAMP DEFAULT NOW(), PRIMARY KEY (fixture_id, minute))`);
    _ngpShadowEnsured = true;
  }
  await query(
    `INSERT INTO ngp_shadow (fixture_id, minute, league_id, ng_prod, ng_raw, ng_table, goals_total)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (fixture_id, minute) DO NOTHING`,
    [id, minute, leagueId ?? null, ngProd, ngRaw, ngTable, goals]
  );
}

async function resolveOutcome(fixtureId, outcome, finalHome, finalAway) {
  await query(
    `UPDATE match_snapshots
     SET outcome=$1, final_home=$2, final_away=$3, resolved_at=NOW()
     WHERE fixture_id=$4`,
    [outcome, finalHome, finalAway, fixtureId]
  );
}

// FIX PROSPEȚIME FT: când scannerul prinde finalul unui meci live, scrie INSTANT
// scorul/status-ul final în tabela fixtures (UPDATE idempotent, NU creează rândul) —
// cardul devine proaspăt la secunda finalului, fără să aștepte cronul de dimineață.
// Golurile lipsă din payload-ul live păstrează valoarea existentă (COALESCE).
async function freshenFixtureFinal(m, fixtureId, statusShort) {
  const hg = m.goals?.home;
  const ag = m.goals?.away;
  const htH = m.score?.halftime?.home;
  const htA = m.score?.halftime?.away;
  await query(
    `UPDATE fixtures
       SET status_short = $2,
           home_goals   = COALESCE($3, home_goals),
           away_goals   = COALESCE($4, away_goals),
           home_ht      = COALESCE($5, home_ht),
           away_ht      = COALESCE($6, away_ht),
           updated_at   = NOW()
     WHERE fixture_id = $1`,
    [fixtureId, statusShort,
     (hg ?? null), (ag ?? null), (htH ?? null), (htA ?? null)]
  );
}

// M5: Save FT match to fixtures_history and update form_stats for both teams
async function saveFormStats(m) {
  const fid    = m.fixture?.id;
  const hid    = m.teams?.home?.id;
  const aid    = m.teams?.away?.id;
  const lid    = m.league?.id;
  const hg     = m.goals?.home ?? null;
  const ag     = m.goals?.away ?? null;
  const dt     = m.fixture?.date || new Date().toISOString();

  if (!fid || !hid || !aid || hg === null || ag === null) return;

  try {
    // Sezonul meciului, nu anul din calendar: din meci, apoi din programul salvat, apoi după data lui.
    const season = m.league?.season
      ?? (await query('SELECT season FROM fixtures WHERE fixture_id=$1', [fid])).rows[0]?.season
      ?? seasonForDate(dt);
    // FIX logo: UPSERT echipele (id/name/logo din payload-ul live) ÎNAINTE de history.
    for (const side of ['home', 'away']) {
      const t = m.teams?.[side];
      if (t?.id) await query(
        `INSERT INTO teams (team_id, name, logo, updated_at) VALUES ($1,$2,$3,NOW())
           ON CONFLICT (team_id) DO UPDATE SET name=EXCLUDED.name,
             logo=COALESCE(EXCLUDED.logo, teams.logo), updated_at=NOW()`,
        [t.id, t.name || null, t.logo || null]
      ).catch(() => {});
    }
    await query(`
      INSERT INTO fixtures_history
        (fixture_id, league_id, season,
         home_team_id, home_team_name, away_team_id, away_team_name,
         home_goals, away_goals, status_short, match_date, referee)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'FT',$10,$11)
      ON CONFLICT (fixture_id) DO UPDATE SET
        home_goals=EXCLUDED.home_goals, away_goals=EXCLUDED.away_goals, status_short='FT',
        referee=COALESCE(EXCLUDED.referee, fixtures_history.referee)
    `, [fid, lid, season, hid, m.teams?.home?.name || '', aid, m.teams?.away?.name || '', hg, ag, dt, m.fixture?.referee || null]);

    const hr = await query(`
      SELECT
        string_agg(CASE WHEN home_goals>away_goals THEN 'W' WHEN home_goals=away_goals THEN 'D' ELSE 'L' END,
                   '' ORDER BY match_date DESC) AS last5,
        AVG(home_goals)::NUMERIC(5,2) AS avg_scored,
        AVG(away_goals)::NUMERIC(5,2) AS avg_conceded
      FROM (SELECT home_goals,away_goals,match_date FROM fixtures_history
            WHERE home_team_id=$1 AND status_short='FT' AND home_goals IS NOT NULL
            ORDER BY match_date DESC LIMIT 5) sub
    `, [hid]);
    if (hr.rows[0]?.avg_scored !== null) {
      const r = hr.rows[0];
      await query(`
        INSERT INTO form_stats (team_id,league_id,season,last5_home,avg_scored_home,avg_conceded_home,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,NOW())
        ON CONFLICT (team_id,league_id,season) DO UPDATE SET
          last5_home=EXCLUDED.last5_home, avg_scored_home=EXCLUDED.avg_scored_home,
          avg_conceded_home=EXCLUDED.avg_conceded_home, updated_at=NOW()
      `, [hid, lid, season, r.last5, r.avg_scored, r.avg_conceded]);
    }

    const ar = await query(`
      SELECT
        string_agg(CASE WHEN away_goals>home_goals THEN 'W' WHEN away_goals=home_goals THEN 'D' ELSE 'L' END,
                   '' ORDER BY match_date DESC) AS last5,
        AVG(away_goals)::NUMERIC(5,2) AS avg_scored,
        AVG(home_goals)::NUMERIC(5,2) AS avg_conceded
      FROM (SELECT home_goals,away_goals,match_date FROM fixtures_history
            WHERE away_team_id=$1 AND status_short='FT' AND away_goals IS NOT NULL
            ORDER BY match_date DESC LIMIT 5) sub
    `, [aid]);
    if (ar.rows[0]?.avg_scored !== null) {
      const r = ar.rows[0];
      await query(`
        INSERT INTO form_stats (team_id,league_id,season,last5_away,avg_scored_away,avg_conceded_away,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,NOW())
        ON CONFLICT (team_id,league_id,season) DO UPDATE SET
          last5_away=EXCLUDED.last5_away, avg_scored_away=EXCLUDED.avg_scored_away,
          avg_conceded_away=EXCLUDED.avg_conceded_away, updated_at=NOW()
      `, [aid, lid, season, r.last5, r.avg_scored, r.avg_conceded]);
    }
  } catch (e) {
    log(`saveFormStats ${fid}: ${e.message}`);
  }
}

async function saveLiveStats(m, f, status) {
  // Bug fix: live_stats.ngp_home/ngp_away rămâneau NULL — INSERT-ul nu le
  // includea. Calculează NGP total local (calcNextGoal + calibrare) și
  // împărțit proporțional cu xG-ul per echipă. Fallback 50/50 dacă xG=0.
  const ngTotal = f.mn < 10 ? 0 : calibrateNgp(calcNextGoal(f));
  // Împărțire pe echipe — VERBATIM din splitNgp (formulă neschimbată, doar DRY).
  const { home: ngpHome, away: ngpAway } = splitNgp(ngTotal, f.hxg, f.axg);

  await query(
    `INSERT INTO live_stats
       (fixture_id, elapsed, home_goals, away_goals,
        home_sot, away_sot, home_shots, away_shots,
        home_possession, away_possession,
        home_corners, away_corners,
        home_da, away_da,
        home_xg, away_xg,
        ngp_home, ngp_away)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      m.fixture.id,
      f.mn,
      f.hg,
      f.ag,
      f.hSOT,
      f.aSOT,
      f.hSh,
      f.aSh,
      f.hp,
      100 - (f.hp || 50),
      f.hC,
      f.aC,
      f.hDA,
      f.aDA,
      f.hxg || null,
      f.axg || null,
      ngpHome,
      ngpAway,
    ]
  );
}


// Variant A — modul calibrare: meciurile fără date complete (lineups reale ≥7/11
// ambele) NU intră în semnalul live de bani reali când LIVE_REQUIRE_FULL_DATA=true;
// sunt salvate în signal_observations cu confidence-ul lor, pt. măsurat win-rate.
// Decizia e DOAR în stratul de output/selecție — NU atinge calcConfidence/score-uri.
const LIVE_REQUIRE_FULL_DATA = String(process.env.LIVE_REQUIRE_FULL_DATA || '').toLowerCase() === 'true';

async function ensureObservationTable() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS signal_observations (
        id            SERIAL PRIMARY KEY,
        fixture_id    INTEGER,
        alert_type    TEXT,
        market        TEXT,
        message       TEXT,
        confidence    NUMERIC(6,3),
        data_completeness TEXT,
        minute        INTEGER,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      )`);
  } catch (_) {}
}

// Date complete pentru ACEST meci (output-layer): formații reale ≥7/11 titulari
// pe ambele echipe (prematch_data lineups). Citire DB, fără API. Refolosește
// aceeași sursă ca getLineupStrengthFactor din enrich (consistență).
async function matchHasFullData(fixtureId, hId, aId) {
  try {
    const { rows } = await query(
      `SELECT payload FROM prematch_data WHERE fixture_id=$1 AND data_type='lineups'
       ORDER BY stage DESC LIMIT 1`, [fixtureId]);
    if (!rows.length) return false;
    const lu = rows[0].payload;
    if (!Array.isArray(lu) || lu.length < 2) return false;
    const find = (id) => lu.find(t => t.team?.id === id);
    const h = find(hId), a = find(aId);
    if (!h || !a) return false;
    const n = (e) => (e.startXI || []).map(p => p.player?.id).filter(Boolean).length;
    return n(h) >= 7 && n(a) >= 7;
  } catch (_) { return false; }
}

async function saveAlert(fixtureId, alertType, market, message, confidence) {
  await query(
    `INSERT INTO alerts (fixture_id, alert_type, message, ngp_value, telegram_ok)
     SELECT $1,$2,$3,$4,FALSE
     WHERE NOT EXISTS (
       SELECT 1 FROM alerts
       WHERE fixture_id=$1 AND alert_type=$2
         AND sent_at > NOW() - INTERVAL '2 hours'
     )`,
    [fixtureId, alertType, message, confidence || null]
  );
}

// ── mn6: Rezolvare robustă WIN/LOSS NGP — verifică FT în DB ─────────────────

async function resolveNGPOutcomes(liveMatches) {
  const liveMap = new Map(liveMatches.map(m => [m.fixture?.id, m]));

  const { rows: pending } = await query(`
    SELECT fixture_id, score_at_alert, created_at
    FROM predictions
    WHERE outcome_ngp = 'PENDING'
      AND score_at_alert IS NOT NULL
      AND created_at < NOW() - INTERVAL '5 minutes'
  `).catch(() => ({ rows: [] }));

  for (const pred of pending) {
    const fid = pred.fixture_id;
    const liveMatch = liveMap.get(fid);

    if (liveMatch) {
      // Meciul e încă live — WIN dacă s-a marcat gol după alertă
      const [ah, aa] = (pred.score_at_alert || '0-0').split('-').map(Number);
      const alertTotal = (ah || 0) + (aa || 0);
      const curTotal   = (liveMatch.goals?.home || 0) + (liveMatch.goals?.away || 0);
      if (curTotal > alertTotal) {
        query(`UPDATE predictions SET outcome_ngp='WIN', updated_at=NOW() WHERE fixture_id=$1 AND outcome_ngp='PENDING'`, [fid]).catch(warnCatch('scanner:predictions.outcome_ngp', 'fid=' + fid));
      }
    } else {
      // Meciul a dispărut din live — verifică în fixtures_history dacă e FT
      const { rows: ftRows } = await query(
        `SELECT status_short FROM fixtures_history WHERE fixture_id=$1`,
        [fid]
      ).catch(() => ({ rows: [] }));

      if (ftRows[0]?.status_short === 'FT') {
        // Confirmat terminat — LOSS (nu s-a marcat gol după alertă — altfel era WIN deja)
        query(`UPDATE predictions SET outcome_ngp='LOSS', updated_at=NOW() WHERE fixture_id=$1 AND outcome_ngp='PENDING'`, [fid]).catch(warnCatch('scanner:predictions.outcome_ngp', 'fid=' + fid));
      } else {
        // Status necunoscut — aşteaptă max 3h, apoi forţează LOSS
        const ageH = (Date.now() - new Date(pred.created_at).getTime()) / 3_600_000;
        if (ageH > 3) {
          query(`UPDATE predictions SET outcome_ngp='LOSS', updated_at=NOW() WHERE fixture_id=$1 AND outcome_ngp='PENDING'`, [fid]).catch(warnCatch('scanner:predictions.outcome_ngp', 'fid=' + fid));
        }
      }
    }
  }
}

// [P03] Persistență freeze-state în app_settings (restart-proof). Salvare throttled la 30s.
let _freezePersistAt = 0;
async function persistFreezeState() {
  const now = Date.now();
  if (now - _freezePersistAt < 30_000) return;
  _freezePersistAt = now;
  try {
    await query(
      `INSERT INTO app_settings (key, value) VALUES ('freeze_state', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(snapshotFreeze())]
    );
  } catch (_) { /* best-effort */ }
}
async function loadFreezeState() {
  try {
    await query(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`);
    const r = await query(`SELECT value FROM app_settings WHERE key = 'freeze_state'`);
    if (r.rows[0]?.value) restoreFreeze(JSON.parse(r.rows[0].value));
  } catch (_) { /* fără stare salvată → comportament ca înainte */ }
}

// ── Ciclu 1: /fixtures?live=all — la fiecare 10 secunde ──────────────────────

async function scanLive10s() {
  if (!FOOTBALL_KEY) return;
  _scanCounter++;
  try {
    const rawAll = await readLive().catch(e => { noteLiveFail(e.message); throw e; });
    noteLiveOk();
    const raw = rawAll.filter(m => isAllowedMatch(m, ALLOWED_LEAGUE_IDS));
    log(`live10s: ${rawAll.length} din API → ${raw.length} după filtrare`);

    // Gardă anti-„blip": răspuns gol brusc cât timp aveam meciuri live → sărim ciclul (max 8 la rând = ~16s).
    // Fără ea, un răspuns gol tranzitoriu trimitea removal pentru toate meciurile → cardurile „zboară".
    if (rawAll.length === 0 && global._prevLiveIds instanceof Set && global._prevLiveIds.size > 0) {
      global._emptyLiveStreak = (global._emptyLiveStreak || 0) + 1;
      if (global._emptyLiveStreak <= 8) {
        log(`live10s: răspuns gol #${global._emptyLiveStreak} (aveam ${global._prevLiveIds.size} meciuri) — ciclu sărit`);
        return;
      }
    } else {
      global._emptyLiveStreak = 0;
    }

    // lastSeen: marchează FIECARE meci prezent în `raw` în ciclul curent — INDIFERENT
    // de throttling (LOW/MEDIUM sunt în `raw`, deci „văzute" → NU vor fi pruned). Folosit
    // la prune-by-absence: un meci care dispare din live=all fără FT prins se curăță.
    // În același loop urmărim și MINUTUL (trackElapsed, stare partajată freeze-state):
    // unele meciuri vin cu status de joc dar `elapsed` blocat → le FILTRĂM la ieșire.
    const _nowSeen = Date.now();
    for (const m of raw) {
      const _id = m.fixture?.id;
      if (!_id) continue;
      if (!liveCache[_id]) liveCache[_id] = {};
      liveCache[_id].lastSeen = _nowSeen;
      trackElapsed(_id, m.fixture?.status?.elapsed ?? 0, m.fixture?.status?.short || '');
    }

    // Prefetch real form goals per team (cached 1h in formCache)
    const matchFd = {};
    await Promise.allSettled(raw.map(async m => {
      const hId = m.teams?.home?.id;
      const aId = m.teams?.away?.id;
      if (!hId || !aId) return;
      const [hG, aG] = await Promise.all([getFormGoals(hId, true), getFormGoals(aId, false)]);
      matchFd[m.fixture?.id] = {
        homeFormGoals: hG,
        awayFormGoals: aG,
        homeFormGG:    Math.min(0.95, hG / 1.2),
        awayFormGG:    Math.min(0.95, aG / 1.2),
        h2hGoalRate:   Math.min(0.90, (hG + aG) / 4),
        h2hGGRate:     Math.min(0.90, (hG + aG) / 3.5),
      };
    }));

    const processedMatches = [];
    const finishedThisCycle = {};   // [P02] id → scor final, pt semnalul de removal pe WS

    // FIX 3: priority buckets 3-tier (la 2s cadența scanLive10s):
    //   HIGH   — mn≥50 OR NGP>40 OR diff≤1 → fiecare scan (2s)
    //   MEDIUM — restul (mn 30-49, diff 2)  → fiecare al 2-lea scan (4s)
    //   LOW    — mn<30 ȘI diff>2            → fiecare al 4-lea scan (8s)
    function matchPriorityBucket(m, prevNg) {
      const mn = m.fixture?.status?.elapsed ?? 0;
      const hg = m.goals?.home ?? 0;
      const ag = m.goals?.away ?? 0;
      const diff = Math.abs(hg - ag);
      const ng = prevNg || 0;
      if (mn >= 50 || ng > 40 || diff <= 1) return 'high';
      if (mn < 30 && diff > 2)                return 'low';
      return 'medium';
    }

    // Meci sărit în acest ciclu: rămâne în lista live, cu ultimul NGP (altfel UI-ul îl primea ca „terminat").
    const keepUnchanged = (m) => {
      const ng = liveCache[m.fixture.id]?.ngLast;
      processedMatches.push(typeof ng === 'number' ? { ...m, _ng: ng } : m);
    };

    for (const m of raw) {
      const sh = m.fixture?.status?.short || '';
      const id = m.fixture?.id;
      if (!id) continue;

      // Skip pe bucket: high = mereu, medium = 1/2, low = 1/4
      if (LIVE_STATUS.has(sh)) {
        const prevNg = liveCache[id]?.ngLast || 0;
        const bucket = matchPriorityBucket(m, prevNg);
        if (bucket === 'low'    && (_scanCounter % 4) !== 0) { keepUnchanged(m); continue; }
        if (bucket === 'medium' && (_scanCounter % 2) !== 0) { keepUnchanged(m); continue; }
        // high → fall through (procesare la fiecare scan)
      }

      // Meci terminat — rezolvă outcome dacă îl urmăream
      if (DONE_STATUS.has(sh)) {
        const fh = m.goals?.home ?? 0;
        const fa = m.goals?.away ?? 0;
        // [P02] reține tranziția FT cu scorul final → broadcast removal către UI.
        finishedThisCycle[id] = { home: fh, away: fa, status: sh };
        // FIX PROSPEȚIME FT: scrie INSTANT scorul final în fixtures (toate meciurile
        // scanate live, nu doar WC) — UPDATE idempotent, fără creare de rând.
        freshenFixtureFinal(m, id, sh).catch(e => log(`freshenFixtureFinal ${id}: ${e.message}`));
        if (liveCache[id]) {
          resolveOutcome(id, (fh + fa) >= 2 ? 'WIN' : 'LOSS', fh, fa)
            .catch(e => log(`resolveOutcome ${id}: ${e.message}`));
          saveFormStats(m).catch(e => log(`saveFormStats ${id}: ${e.message}`)); // M5
          delete liveCache[id];
        }
        clearFreeze(id);
        continue;
      }

      // Statusuri terminale extra (CANC/ABD/PST/WO/AWD) — scoatem cardul din live.
      // NU rezolvăm outcome (scor incert) — collect-finished face rezolvarea reală.
      if (TERMINAL_EXTRA.has(sh)) {
        if (liveCache[id]) delete liveCache[id];
        delete _lastBroadcastSnap[id];
        clearFreeze(id);
        continue;
      }

      if (!LIVE_STATUS.has(sh)) continue;

      // Priority throttling: medium every 2nd scan, low every 5th
      const priority = getMatchPriority(m);
      if (priority === 'medium' && _scanCounter % 2 !== 0) { keepUnchanged(m); continue; }
      if (priority === 'low'    && _scanCounter % 5 !== 0) { keepUnchanged(m); continue; }

      const currHome = m.goals?.home ?? 0;
      const currAway = m.goals?.away ?? 0;
      const currMin  = m.fixture?.status?.elapsed ?? 0;
      const prev     = liveCache[id];

      if (!prev) {
        // Prima apariție — fetch lineups o singură dată
        liveCache[id] = {
          home_goals: currHome, away_goals: currAway,
          status: sh, minute: currMin, lineupsFetched: true,
          formData: matchFd[id] || {},
        };
        fetchWithRetry(`/fixtures/lineups?fixture=${id}`)
          .then(lineups => { if (liveCache[id]) liveCache[id].lineups = lineups; })
          .catch(() => {});
      } else {
        // Scorul s-a schimbat — fetch events imediat
        if (prev.home_goals !== currHome || prev.away_goals !== currAway) {
          log(`score change ${id}: ${currHome}-${currAway}`);
          fetchWithRetry(`/fixtures/events?fixture=${id}`)
            .then(events => { if (liveCache[id]) liveCache[id].events = events; })
            .catch(() => {});
        }
        liveCache[id].home_goals = currHome;
        liveCache[id].away_goals = currAway;
        liveCache[id].status     = sh;
        liveCache[id].minute     = currMin;
        liveCache[id].formData   = matchFd[id] || liveCache[id].formData || {};
      }

      // Calcul scoring + upsert snapshot
      // V1_sotDerived formula (cea mai bună la backtest: Brier 0.2573):
      // override homeFormGoals/awayFormGoals din SOT live (SOT/mn * 9)
      // când SOT prezent, fallback la form DB istoric altfel.
      const f  = calcFeatures(m, matchFd[id] || {});
      if (f.mn > 0 && f.hSOT > 0) f.homeFormGoals = (f.hSOT / f.mn) * 9;
      if (f.mn > 0 && f.aSOT > 0) f.awayFormGoals = (f.aSOT / f.mn) * 9;
      const ngRaw = calcNextGoal(f);
      const ng15Raw = calcNextGoalWindow(f, 15);
      // Hide NGP în primele 10 min (date insuficiente pentru încredere)
      // [FEATURE_NGP_TIMEDECAY] Shadow determinist 10% (id%100<10) DOAR când flag-ul
      // e ON. Off (default) → calibrateNgp existent → comportament IDENTIC cu producția.
      // [NGP_SHADOW_PCT] Prag shadow configurabil (0-100). Default 10 dacă lipsește/invalid.
      const _shadowPct = Number(process.env.NGP_SHADOW_PCT);
      const _pct = (Number.isFinite(_shadowPct) && _shadowPct >= 0 && _shadowPct <= 100) ? _shadowPct : 10;
      const _ngTimedecay = process.env.FEATURE_NGP_TIMEDECAY === 'true' && isShadowFixture(id, _pct);
      let ng;
      if (f.mn < 10) {
        ng = 0;
      } else if (_ngTimedecay) {
        const _ngBase = calibrateNgp(ngRaw);
        ng = calibrateNgpWithTimedecay(ngRaw, f.mn);
        log(`[NGP-SHADOW] fixture=${id} min=${f.mn} raw=${ngRaw} base=${_ngBase} td=${ng}`);
      } else {
        ng = calibrateNgp(ngRaw);
      }
      let ng15 = f.mn < 10 ? 0 : ng15Raw;  // ng15 e deja calibrat prin formula (cap 60)
      // FIX 4: smoothing adaptiv. Pre-minutul 75 = ±5pp (anti-oscilație
      // standard). Min 75-85 = ±15pp (semnale mai responsive în final).
      // Min 85+ = ±25pp (meciuri critice — schimbări dramatice prinse repede).
      const MAX_DELTA = (f.mn >= 85) ? 25 : (f.mn >= 75) ? 15 : 5;
      if (liveCache[id]?.ngLast !== undefined && ng > 0) {
        const prev = liveCache[id].ngLast;
        ng = Math.max(prev - MAX_DELTA, Math.min(prev + MAX_DELTA, ng));
      }
      if (liveCache[id]?.ng15Last !== undefined && ng15 > 0) {
        const prev = liveCache[id].ng15Last;
        ng15 = Math.max(prev - MAX_DELTA, Math.min(prev + MAX_DELTA, ng15));
      }
      if (!liveCache[id]) liveCache[id] = {};
      liveCache[id].ngLast = ng;
      liveCache[id].ng15Last = ng15;
      const mk = calcMarkets(f);
      // [FEATURE_NGP_TABLE_LOG] default OFF. Doar logare; ng-ul afisat ramane neschimbat.
      if (process.env.FEATURE_NGP_TABLE_LOG === 'true' && f.mn >= 1 && _ngpShadowLast.get(id) !== f.mn) {
        const _ngT = ngpFromTable(f.mn, m.league?.id);
        if (_ngT !== null) {
          _ngpShadowLast.set(id, f.mn);
          logNgpShadow(id, m.league?.id, f.mn, ng, ngRaw, _ngT, (currHome || 0) + (currAway || 0))
            .catch(e => log(`ngp_shadow ${id}: ${e.message}`));
        }
      }
      upsertSnapshot({
        fixture_id:   id,            league_id:  m.league?.id,
        home_team:    m.teams?.home?.name,       away_team: m.teams?.away?.name,
        status_short: sh,            minute:     currMin,
        home_goals:   currHome,      away_goals: currAway,
        ng,           over15: mk.over15,         outcome: 'LIVE',
        ng_15min:     ng15,
      }).catch(e => log(`upsertSnapshot ${id}: ${e.message}`));

      processedMatches.push({ ...m, _ng: ng, _ng15: ng15, _mk: mk });

      // Alerte — poartă prag static 70; adaptiv opțional (flag ADAPTIVE_THRESHOLD).
      // OFF (default) → _ngThr=_o15Thr=70, zero query → comportament IDENTIC cu azi.
      const _lgId   = m.league?.id;
      const _ngThr  = await resolveThreshold('NGP',    _lgId, 70, ng,        id);
      const _o15Thr = await resolveThreshold('OVER15', _lgId, 70, mk.over15, id);
      if (ng > _ngThr || mk.over15 > _o15Thr) {
        const alertType = ng > _ngThr ? 'HIGH_NGP' : 'HIGH_OVER15';
        const conf      = ng > _ngThr ? ng / 100 : mk.over15 / 100;
        const msg       = `${m.teams?.home?.name} vs ${m.teams?.away?.name} — ${alertType} ${Math.round(conf * 100)}% min ${currMin}`;

        // Variant A — filtru de OUTPUT (NU calcConfidence): în modul calibrare,
        // meciurile fără date complete merg în observație, nu în semnalul de bani.
        let _full = true;
        if (LIVE_REQUIRE_FULL_DATA) {
          _full = await matchHasFullData(id, m.teams?.home?.id, m.teams?.away?.id);
        }
        if (!_full) {
          await ensureObservationTable();
          query(
            `INSERT INTO signal_observations (fixture_id, alert_type, market, message, confidence, data_completeness, minute)
             VALUES ($1,$2,$3,$4,$5,'partial',$6)`,
            [id, alertType, ng > _ngThr ? 'ng' : 'over15', msg, conf, currMin]
          ).catch(warnCatch('scanner:signal_observations', 'fid=' + id));
        } else {
          saveAlert(id, alertType, ng > _ngThr ? 'ng' : 'over15', msg, conf).catch(() => {});

        // Track in predictions for header W/L/P counter
        if (ng > _ngThr && !liveCache[id]?.ngpAlertScore) {
          const alertScore = `${currHome}-${currAway}`;
          liveCache[id].ngpAlertScore = alertScore;
          query(
            `INSERT INTO predictions
               (fixture_id, home_team, away_team, match_date, score_at_alert, outcome_ngp, league_id, league_name)
             VALUES ($1,$2,$3,NOW(),$4,'PENDING',$5,$6)
             ON CONFLICT (fixture_id) DO UPDATE SET
               score_at_alert = CASE WHEN predictions.score_at_alert IS NULL
                                     THEN EXCLUDED.score_at_alert
                                     ELSE predictions.score_at_alert END,
               outcome_ngp    = CASE WHEN predictions.score_at_alert IS NULL
                                     THEN 'PENDING'
                                     ELSE predictions.outcome_ngp END,
               updated_at = NOW()`,
            [id, m.teams?.home?.name, m.teams?.away?.name, alertScore, m.league?.id, m.league?.name]
          ).catch(() => {});
        }

        // Log to prediction_log for self-learning
        // P1a: NU loga OVER15 tautologic — dacă scorul are deja total>=2, over15 e
        //      decis (hit 100% fals). NGP rămâne (regula = gol DUPĂ alertă, sănătoasă).
        // P1b/d: dedup — max 1 rând per (fixture, modul, bandă de 5 min), via liveCache,
        //        ca să nu explodeze log-ul la cadența de 2s (era NEdeduplicat).
        const _logModule  = alertType === 'HIGH_NGP' ? 'NGP' : 'OVER15';
        const _curTotal   = (currHome || 0) + (currAway || 0);
        const _over15Taut = _logModule === 'OVER15' && _curTotal >= 2;
        if (!liveCache[id]._logged) liveCache[id]._logged = {};
        const _logKey = `${_logModule}_${Math.floor(currMin / 5)}`;
        if (!_over15Taut && !liveCache[id]._logged[_logKey]) {
          liveCache[id]._logged[_logKey] = 1;
          logPrediction({
            fixture_id:      id,
            league_id:       m.league?.id,
            league_name:     m.league?.name,
            home_team:       m.teams?.home?.name,
            away_team:       m.teams?.away?.name,
            minute:          currMin,
            score:           `${currHome}-${currAway}`,
            module:          _logModule,
            predicted_value: alertType === 'HIGH_NGP' ? ng : mk.over15,
            // Pragul REAL folosit de poarta adaptivă (_ngThr/_o15Thr rezolvate la :670-671),
            // nu 70 hardcodat → prediction_log reflectă exact ce prag a decis alerta.
            threshold_used:  Math.round(_logModule === 'NGP' ? _ngThr : _o15Thr),
            ngp_value:       ng,
            lambda_home:     null,
            lambda_away:     null,
          }).catch(() => {});
        }
        } // end else (_full — semnal real de bani)
      }
    }

    // ── PRUNE-BY-ABSENCE: meci dispărut din live=all (nu mai e „văzut") ──────
    // Când API scoate un meci din live=all fără FT prins, lastSeen se învechește.
    // Îl scoatem din liveCache + snap + freeze-state. Pragul 90s evită blip-urile.
    // NOTĂ: meciurile ÎNGHEȚATE (minut blocat dar încă trimise de API) NU se mai
    // ȘTERG aici — sunt FILTRATE la ieșire (vezi mai jos + football.js), ca să nu
    // intre în bucla delete/re-add. Starea _frozenSince persistă între scan-uri.
    {
      const nowPrune = Date.now();
      for (const id of Object.keys(liveCache)) {
        const lc = liveCache[id];
        if (nowPrune - (lc.lastSeen || 0) > LIVE_PRUNE_MS) {
          delete liveCache[id];
          delete _lastBroadcastSnap[id];
          clearFreeze(id);
        }
      }
    }

    // ── Rezolvare WIN/LOSS pentru contorul NGP — mn6 ────────────────────────
    resolveNGPOutcomes(raw).catch(e => log(`resolveNGPOutcomes: ${e.message}`));

    // ── FILTRARE FROZEN-DEAD la IEȘIRE (cheia fix-ului) ─────────────────────
    // Ascundem meciurile cu minut înghețat din lista trimisă către frontend, FĂRĂ
    // a le șterge din cache → rămân ascunse permanent cât timp API le retrimite
    // blocate. Auto-unfreeze: dacă elapsed crește, trackElapsed resetează _frozenSince
    // → isFrozenDead devine false → meciul reapare singur.
    const visibleMatches = processedMatches.filter(m => {
      const fid = m.fixture?.id;
      const st  = m.fixture?.status?.short || '';
      if (!fid) return true;
      const kickoffMs  = Date.parse(m.fixture?.date);
      const elapsedMin = m.fixture?.status?.elapsed;
      const reason = freezeReason(fid, st, kickoffMs, elapsedMin);
      if (reason) {
        maybeLogFrozen(fid, m.teams?.home?.name, elapsedMin, reason);
        return false;   // frozen → ascuns din lista live
      }
      return true;
    });

    // Media de actiune, pentru cartonasele din Live si PolyMarket (aceeasi care pleaca la bot).
    for (const m of visibleMatches) {
      const st = m.fixture?.status || {};
      const read = global.liveAction?.get(Number(m.fixture?.id));
      const recent = actionLog.note(Number(m.fixture?.id), st, read && { at: read.at, points: pointsOf(read) },
        read?.source || (m._src ? 'GOAL' : 'API-Football'));   // alta sursa = istoricul se leaga (joinParts)
      m._act = actionOf({ status_short: st.short, minute: st.elapsed }, read, _nowSeen, recent);
      m._top = global.botTop?.get(Number(m.fixture?.id)) || 0;   // locul 1-3 ales la 30 s (transmit-core.js)
      if (m._act && read.source) m._act.source = read.source;   // doar pe cartonas; la bot pleaca aceleasi campuri ca inainte
    }
    actionKeep.step(global.liveAction ||= new Map());
    actionLog.flush();   // cel mult o scriere la 10 s; in fundal, nu tine scannerul pe loc

    // ── Delta broadcast — full la fiecare 5min, delta când sunt schimbări ────
    if (typeof global.wsBroadcast === 'function') {
      const now = Date.now();
      // Full la 30s (era 5 min): un mesaj delta pierdut se auto-repară în cel mult 30s.
      const isFullUpdate = !global._lastFullBroadcast ||
                           (now - global._lastFullBroadcast) > 30 * 1000;

      const changedMatches = visibleMatches.filter(m => {
        const fid = m.fixture?.id;
        if (!fid) return false;
        // + extra (45+3→45+4) și NGP (treaptă de 2 puncte, ca să nu inundăm clienții).
        const snap = [m.goals?.home, m.goals?.away,
                      m.fixture?.status?.elapsed, m.fixture?.status?.extra, m.fixture?.status?.short,
                      typeof m._ng === 'number' ? Math.round(m._ng / 2) : '', m._act?.points, m._act?.last10, m._top].join('|');
        if (_lastBroadcastSnap[fid] === snap) return false;
        _lastBroadcastSnap[fid] = snap;
        return true;
      });

      // Curăță snap-uri pentru meciuri terminate / ascunse (frozen) → la unfreeze
      // reapar ca „changed" și se rebroadcast.
      const activeIds = new Set(visibleMatches.map(m => m.fixture?.id).filter(Boolean));
      Object.keys(_lastBroadcastSnap).forEach(id => {
        if (!activeIds.has(Number(id))) delete _lastBroadcastSnap[id];
      });

      // [P02] REMOVAL: orice meci care era în lista live ciclul trecut și acum a ieșit
      // (FT/AET/PEN, terminal-extra, frozen sau prune-by-absence) → semnal de eliminare
      // către UI, cu scorul final unde îl cunoaștem.
      const prevIds = (global._prevLiveIds instanceof Set) ? global._prevLiveIds : new Set();
      const removed = [];
      prevIds.forEach(id => {
        if (!activeIds.has(id)) removed.push({ id, final: finishedThisCycle[id] || null });
      });
      global._prevLiveIds = activeIds;

      const liveData = { matches: visibleMatches, removed, ts: now };
      global.lastLiveData = liveData;
      if (typeof global.onLiveData === 'function') global.onLiveData(visibleMatches, _nowSeen);   // schimbare → trimisă imediat la Aloha-Bot; neschimbat → confirmat la fiecare citire

      if (isFullUpdate) {
        global._lastFullBroadcast = now;
        global.wsBroadcast('LIVE_UPDATE', liveData);
      } else if (changedMatches.length > 0 || removed.length > 0) {
        global.wsBroadcast('LIVE_DELTA', { changed: changedMatches, removed, ts: now });
      }
    }

    persistFreezeState();   // [P03] salvare throttled (30s) a stării de îngheț
  } catch (e) {
    log(`scanLive10s error: ${e.message}`);
  }
}

// ── Ciclu 2: /fixtures/{id}/statistics — la fiecare 60 secunde ───────────────

async function scanLiveStats() {
  if (!FOOTBALL_KEY) return;
  // Suturile si cornerele pentru media trimisa la bot (api/transmit.js); cele vechi de 10 minute se sterg.
  const actions = (global.liveAction ||= new Map());
  for (const [id, a] of actions) if (Date.now() - (a.seen ?? a.at) > 600_000) actions.delete(id);
  const activeIds = Object.keys(liveCache);
  if (!activeIds.length) return;
  log(`liveStats: ${activeIds.length} active matches`);

  // FIX 3: paralelizare în batches de 5 concurent (era forEach + await
  // secvențial — ~200ms × N latency). Reducere ~4× pe 20 meciuri.
  async function processOne(id) {
    try {
      const stats = await fetchWithRetry(`/fixtures/statistics?fixture=${id}`);
      const action = readAction(stats, Date.now());
      if (action) { actions.set(Number(id), action); apiEmpty.delete(Number(id)); }
      else apiEmpty.add(Number(id));   // API-Football a raspuns, dar fara suturi si cornere
      if (!stats.length || !liveCache[id]) return;
      const cached = liveCache[id];
      const fakeMatch = {
        fixture:    { id: Number(id), status: { elapsed: cached.minute } },
        goals:      { home: cached.home_goals, away: cached.away_goals },
        statistics: stats,
      };
      const f = calcFeatures(fakeMatch, cached.formData || {});
      saveLiveStats(fakeMatch, f, cached.status)
        .catch(e => log(`saveLiveStats ${id}: ${e.message}`));
    } catch (e) {
      log(`liveStats error ${id}: ${e.message}`);
    }
  }

  const BATCH = 5;
  for (let i = 0; i < activeIds.length; i += BATCH) {
    const slice = activeIds.slice(i, i + BATCH);
    await Promise.all(slice.map(processOne));
  }
  for (const id of apiEmpty) if (!liveCache[id]) apiEmpty.delete(id);
  fillMissingStats(actions).catch(e => log(`fillMissingStats: ${e.message}`));   // fara await: nu tine pe loc statisticile celorlalte meciuri
}

// ── Al doilea strat: meciurile de pe Polymarket ramase fara statistici (MoviOdds, utils/backup-stats.js) ──
const apiEmpty = new Set();
const readMissing = createBackup({
  key: process.env.MOVIODDS_KEY, log,
  load: async () => JSON.parse((await query("SELECT value FROM app_settings WHERE key='moviodds_usage'")).rows[0]?.value || 'null'),
  save: u => query(`INSERT INTO app_settings (key, value) VALUES ('moviodds_usage', $1)
                    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [JSON.stringify(u)]),
});
let _backupTable = false;

// Comutatorul din admin (Unelte > Control). Se tine in app_settings, deci ramane cum l-a lasat Vlad si dupa o repornire.
let moviOff = null;   // null = inca necitit; pana se citeste nu pleaca niciun apel
async function moviSwitch() {
  if (moviOff === null) {
    const saved = (await query("SELECT value FROM app_settings WHERE key='moviodds_off'")).rows[0]?.value === '1';
    if (moviOff === null) moviOff = saved;   // apasat intre timp? ramane ce a ales el
  }
  return moviOff;
}
export async function getMoviodds() {
  const off = await moviSwitch();
  let u = null; try { u = JSON.parse((await query("SELECT value FROM app_settings WHERE key='moviodds_usage'")).rows[0]?.value || 'null'); } catch { /* fara numaratoare */ }
  return { on: !off, key: !!process.env.MOVIODDS_KEY, used: u?.month === new Date().toISOString().slice(0, 7) ? u.used : 0, limit: MONTH_LIMIT, today: u?.days?.[localDay(Date.now())] ?? 0, days: u?.days || {} };
}
export async function setMoviodds(on) {
  await query(`INSERT INTO app_settings (key, value) VALUES ('moviodds_off', $1)
               ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [on ? '0' : '1']);
  moviOff = !on;
  if (!on) for (const [id, a] of global.liveAction || []) if (a.source) global.liveAction.delete(id);   // media lor dispare imediat, nu dupa 3 minute
  console.log(`[scanner] MoviOdds ${on ? 'pornit' : 'oprit'} din admin`);
}

async function fillMissingStats(actions) {
  if (!process.env.MOVIODDS_KEY || await moviSwitch()) return;
  const t = Date.now(), last = Math.max(LAST_MINUTE, global.botMinute ?? 0);   // pana in minutul 75; daca „ultimul minut” din bot e mai mare, pana acolo
  let need = (global.lastLiveData?.matches || []).filter(m => needsBackup(m, actions.get(Number(m.fixture?.id)), apiEmpty.has(Number(m.fixture?.id)), t, last));
  if (!need.some(isNil)) return;
  const linked = new Set((await query('SELECT fixture_id FROM polymarket_links WHERE fixture_id = ANY($1::bigint[])',
    [need.map(m => m.fixture.id)])).rows.map(r => Number(r.fixture_id)));
  need = need.filter(m => linked.has(Number(m.fixture.id)));
  if (!need.some(isNil)) return;   // doar pentru meciuri cu gol nu pleaca nicio cerere
  const reads = await readMissing(need);
  if (!reads.size || moviOff) return;   // oprit cat era cererea pe drum
  for (const [id, read] of reads) {
    const now = actions.get(id);
    if (!now || now.source || t - now.at > 120_000) actions.set(id, read);   // API-Football are mereu intaietate
  }
  if (!_backupTable) {
    await query(`CREATE TABLE IF NOT EXISTS live_stats_backup (
      fixture_id BIGINT NOT NULL, minute INTEGER, shots_on_target INTEGER, shots INTEGER, corners INTEGER,
      source TEXT, recorded_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    _backupTable = true;
  }
  // Tabel separat: live_stats ramane doar API-Football (intra in scoruri si ML).
  for (const m of need) {
    const r = reads.get(Number(m.fixture.id));
    if (r) await query('INSERT INTO live_stats_backup (fixture_id, minute, shots_on_target, shots, corners, source) VALUES ($1,$2,$3,$4,$5,$6)',
      [m.fixture.id, m.fixture.status?.elapsed ?? null, r.onTarget, r.shots, r.corners, r.source]);
  }
}

// ── Ciclu 3: pre-meci — citire din prematch_data la fiecare 60 minute ─────────
// Datele sunt populate de /api/cron/prematch-enrichment (cron */5 * * * *).

async function scanPreMatch() {
  try {
    const nowMs = Date.now();
    const in24h = new Date(nowMs + 86_400_000).toISOString();

    const fxR = await query(
      `SELECT fixture_id AS id FROM fixtures
       WHERE status_short='NS' AND match_date >= $1 AND match_date <= $2
       ORDER BY match_date ASC`,
      [new Date(nowMs).toISOString(), in24h]
    );

    const rows = fxR.rows;
    log(`preMatch: syncing cache for ${rows.length} fixtures from prematch_data`);
    let updated = 0;

    for (const fx of rows) {
      const cached = prematchCache[fx.id];
      if (cached && (nowMs - cached.ts) < 3_600_000) continue;

      try {
        const dataR = await query(
          `SELECT DISTINCT ON (data_type) data_type, payload
           FROM prematch_data WHERE fixture_id=$1
           ORDER BY data_type, stage DESC, collected_at DESC`,
          [fx.id]
        );
        const dm    = Object.fromEntries(dataR.rows.map(r => [r.data_type, r.payload]));
        const h2h   = Array.isArray(dm.h2h)       ? dm.h2h       : [];
        const hForm = Array.isArray(dm.home_form)  ? dm.home_form  : [];
        const aForm = Array.isArray(dm.away_form)  ? dm.away_form  : [];

        let composite = null;
        if (h2h.length >= 3 && hForm.length >= 3 && aForm.length >= 3) {
          const h2hN   = h2h.length;
          const ggH2H  = h2h.filter(g => g.goals?.home > 0 && g.goals?.away > 0).length / h2hN;
          const o15H2H = h2h.filter(g => (g.goals?.home || 0) + (g.goals?.away || 0) >= 2).length / h2hN;
          const hf5    = hForm.slice(0, 5);
          const af5    = aForm.slice(0, 5);
          const ggHF   = hf5.filter(g => (g.goals?.home || 0) > 0 || (g.goals?.away || 0) > 0).length / hf5.length;
          const ggAF   = af5.filter(g => (g.goals?.home || 0) > 0 || (g.goals?.away || 0) > 0).length / af5.length;
          const o15HF  = hf5.reduce((s, g) => s + (g.goals?.home || 0) + (g.goals?.away || 0), 0) / hf5.length;
          const o15AF  = af5.reduce((s, g) => s + (g.goals?.home || 0) + (g.goals?.away || 0), 0) / af5.length;
          const ggScore  = ggH2H * 0.30 + ggHF * 0.25 + ggAF * 0.25 + o15H2H * 0.20;
          const o15Score = o15H2H * 0.30 + (o15HF / 3) * 0.25 + (o15AF / 3) * 0.25 + ggH2H * 0.20;
          composite = Math.round((ggScore + o15Score) / 2 * 100);
        }

        prematchCache[fx.id] = { ts: nowMs, composite };
        updated++;
      } catch (_) {}
    }

    log(`preMatch done: ${updated} updated, cache size ${Object.keys(prematchCache).length}`);
  } catch (e) {
    log(`scanPreMatch error: ${e.message}`);
  }
}

// ── Export ────────────────────────────────────────────────────────────────────

async function ensureTables() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS match_snapshots (
        fixture_id    INTEGER PRIMARY KEY,
        league_id     INTEGER,
        home_team     TEXT,
        away_team     TEXT,
        status_short  TEXT,
        minute        INTEGER,
        home_goals    INTEGER DEFAULT 0,
        away_goals    INTEGER DEFAULT 0,
        ng            INTEGER,
        over15        INTEGER,
        outcome       TEXT DEFAULT 'LIVE',
        composite_score NUMERIC(5,2),
        final_home    INTEGER,
        final_away    INTEGER,
        resolved_at   TIMESTAMP,
        created_at    TIMESTAMP DEFAULT NOW(),
        updated_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    log('ensureTables: match_snapshots OK');
  } catch (e) {
    log(`ensureTables error: ${e.message}`);
  }
}

export function startScanner() {
  if (!FOOTBALL_KEY) {
    console.log('[scanner] No FOOTBALL_API_KEY — scanner disabled');
    return;
  }

  ensureTables();
  loadFreezeState();   // [P03] reîncarcă starea de îngheț salvată → restart-proof

  // Cât API-Football e oprit din admin, scannerul stă (nu adună erori la 2 s)
  // max = câte treceri pot fi în lucru odată: când serverul e încet, trecerile nu se mai adună una peste alta.
  // Cu GOAL API pornit merg doar citirea live și media, din sursa aceea.
  function runIfActive(fn, name, max = 1, onGoal = null) {
    let active = 0;
    return async function() {
      if (active >= max) return;
      active++;
      try { if (!await apiOff()) await fn(); else if (goalOnNow() && onGoal) await onGoal(); } catch (e) { console.error(`[scanner/${name}]`, e.message); }
      finally { active--; }
    };
  }

  // Rulare imediată la startup
  runIfActive(scanLive10s, 'live10s', 1, scanLive10s)();
  runIfActive(scanPreMatch, 'preMatch', 1, scanPreMatch)();

  // FIX 1: scanLive10s la 2s (paritate sub-FlashScore, ~5s la ei).
  //        Cost: 1 call/2s = 1800/h = 43.2k/zi pentru /live=all.
  // FIX 2: scanLiveStats la 10s (statistici xG/pose/SOT mai proaspete).
  //        Cost: ~20 meciuri × 6 calls/min × 60 min × 24h ≈ 173k/zi.
  //        Total scanner ~216k/zi din 300k (72%) — sustenabil.
  setInterval(runIfActive(scanLive10s,    'live10s', 3, scanLive10s),  2_000);
  setInterval(runIfActive(scanLiveStats,  'liveStats', 1, scanGoalStats),  10_000);
  setInterval(runIfActive(scanPreMatch,   'preMatch', 1, scanPreMatch),  3_600_000);

  setInterval(() => catchUpFinals().catch(e => log(`finaluri Polymarket: ${e.message}`)), 60_000);

  console.log('[scanner] Started — live/10s, stats/60s, prematch/1h');
}
