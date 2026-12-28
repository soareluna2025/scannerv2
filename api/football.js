import { ALLOWED_LEAGUE_IDS } from './leagues.js';
import { isAllowedMatch } from './utils/league-filter.js';
import { calcNextGoal } from './utils/live-score.js';
import { calibrateNgp } from './utils/ngp-calibration.js';
import { query } from './db.js';
import { fetchApiFootball } from './utils/fetch-api.js';
import { isFrozenDead } from './utils/freeze-state.js';
import { reasonOf, liveWhy } from './utils/live-state.js';
import { goalOnNow } from './utils/api-switch.js';

function log(msg) {
  console.log(`[football] ${new Date().toISOString()} ${msg}`);
}

const SCANNER_FRESH_MS = 10_000;
let liveRequest = null;
// Mai mulți clienți simultan = un singur apel extern.
function fetchLiveShared() {
  liveRequest ||= fetchApiFootball('/fixtures?live=all').then(r => r.json()).finally(() => { liveRequest = null; });
  return liveRequest.then(d => ({ ...d, response: (d.response || []).map(m => ({ ...m })) }));
}

const LIVE_STATUSES = new Set(['1H','HT','2H','ET','BT','P','SUSP','INT','LIVE']);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const key = process.env.FOOTBALL_API_KEY || process.env.APIFOOTBALL_KEY || process.env.API_FOOTBALL_KEY;

  if (!key) return res.status(500).json({ error: 'API_FOOTBALL_KEY neconfigurat' });

  res.setHeader('Cache-Control', 'no-store');

  // ── Sursă unică: API-Football live ────────────────────────────
  // football-data.org a fost eliminat — ocola ALLOWED_LEAGUE_IDS complet
  let raw = [];
  try {
    // Scanner-ul citește deja live=all la 2s: folosim lista lui (în memorie), fără apel extern.
    const own = global.lastLiveData, goal = goalOnNow();
    const fresh = own && Array.isArray(own.matches) && (goal || own.matches.length > 0) && Date.now() - own.ts < SCANNER_FRESH_MS;
    if (goal && !fresh) return res.status(200).json({ response: [], _debug: { why: liveWhy() } });   // GOAL API: doar scannerul citește
    const d = fresh ? { response: own.matches.map(m => ({ ...m })) } : await fetchLiveShared();
    raw = d.response || [];
    log(`${fresh ? 'scanner' : 'af'} raw live: ${raw.length}`);

    if (d.errors && Object.keys(d.errors).length > 0) {
      log(`af errors: ${JSON.stringify(d.errors)}`);
      return res.status(200).json({ response: [], _debug: { error: JSON.stringify(d.errors), why: reasonOf(JSON.stringify(d.errors)) } });
    }
  } catch (e) {
    log(`af error: ${e.message}`);
    return res.status(200).json({ response: [], _debug: { error: e.message, why: reasonOf(e.message) } });
  }

  // Status filter — only genuinely live statuses
  const passedStatus = raw.filter(m => LIVE_STATUSES.has(m.fixture?.status?.short));
  log(`af status-filter: ${passedStatus.length}/${raw.length}`);

  // ── Filters — sistem centralizat din utils/league-filter.js ────
  const allowedMatches = passedStatus.filter(m => isAllowedMatch(m, ALLOWED_LEAGUE_IDS));
  // FILTRARE FROZEN-DEAD: ascunde meciurile cu minut înghețat (stare partajată
  // populată de scanner.js prin trackElapsed). Aceeași listă ca în WS broadcast.
  const filtered = allowedMatches.filter(m =>
    !isFrozenDead(m.fixture?.id, m.fixture?.status?.short || '',
                  Date.parse(m.fixture?.date), m.fixture?.status?.elapsed));
  log(`[Filter] ${passedStatus.length} → ${allowedMatches.length} whitelist → ${filtered.length} după freeze-filter`);

  // ── Injectie _ng per meci ────────────────────────────────────
  // Sursa primara: match_snapshots.ng (calibrat + smoothed de scanner.js).
  // Fallback: calc local din SOT/xG cand snapshot lipseste (meci nou).
  const fixIds = filtered.map(m => m.fixture?.id).filter(Boolean);
  let snapMap = {};
  if (fixIds.length > 0) {
    try {
      const { rows } = await query(
        `SELECT fixture_id, ng, ng_15min FROM match_snapshots WHERE fixture_id = ANY($1)`,
        [fixIds]
      );
      for (const r of rows) snapMap[r.fixture_id] = {
        ng: r.ng, ng15: r.ng_15min,
      };
    } catch (e) {
      log(`match_snapshots read err: ${e.message}`);
    }
  }

  for (const m of filtered) {
    const fid = m.fixture?.id;
    // Prefer NGP din DB (scanner.js = singura sursa autoritara)
    if (fid && snapMap[fid] && typeof snapMap[fid].ng === 'number') {
      m._ng = snapMap[fid].ng;
      if (typeof snapMap[fid].ng15 === 'number') m._ng15 = snapMap[fid].ng15;
      continue;
    }
    // Fallback: calc local cand snapshot lipseste (rar, doar la meciuri noi)
    const mn    = m.fixture?.status?.elapsed || 0;
    const stats = Array.isArray(m.statistics) ? m.statistics : [];
    const hStat = stats[0]?.statistics || [];
    const aStat = stats[1]?.statistics || [];
    const findVal = (arr, type) => parseFloat(arr.find(s => s.type === type)?.value) || 0;
    const hxg  = findVal(hStat, 'expected_goals');
    const axg  = findVal(aStat, 'expected_goals');
    const hSOT = findVal(hStat, 'Shots on Goal');
    const aSOT = findVal(aStat, 'Shots on Goal');
    const txg  = hxg + axg;
    const homeFormGoals = (mn > 0 && hSOT > 0) ? (hSOT / mn) * 9 : 0.35;
    const awayFormGoals = (mn > 0 && aSOT > 0) ? (aSOT / mn) * 9 : 0.35;
    const ngRaw = calcNextGoal({ mn, txg, homeFormGoals, awayFormGoals });
    m._ng = mn < 10 ? 0 : calibrateNgp(ngRaw);
  }

  return res.status(200).json({ response: filtered });
}
