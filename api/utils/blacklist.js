// api/utils/blacklist.js — paznicul blacklist-ului: ligile din BLACKLIST_LEAGUE_IDS nu consumă NICIO cerere API-Football.
// Verificarea stă la ieșirea spre API (fetch-api.js, scanner.js, standings-data.js, simulate.js), deci prinde orice cerere,
// oricine ar face-o: după ligă, după echipă sau după meci. Colectările își scot singure ligile și echipele astea din listă;
// aici ajunge doar ce le-ar fi scăpat.
//
// Echipă oprită = ultimul ei meci de campionat din bază e într-o ligă din blacklist ȘI nu are meci într-o ligă sau cupă din whitelist
// (de acum 3 zile până peste 30 de zile). Promovată sau trasă la sorți într-o cupă urmărită -> se deblochează singură.
import { readFileSync } from 'node:fs';
import { query } from '../db.js';
import { ALLOWED_LEAGUE_IDS, BLACKLIST_LEAGUE_IDS } from '../leagues.js';
import { apiOff, apiOffNow, offError } from './api-switch.js';

const REFRESH_MS = 15 * 60_000, RETRY_MS = 60_000;
// Competiții internaționale: nu spun în ce campionat joacă echipa (cupele naționale vin din over05_exclusions.json).
const INTERNATIONAL = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 17, 18, 19, 20, 22, 667, 848];
export const BLACKLIST = [...BLACKLIST_LEAGUE_IDS];

function cups() {
  try { return JSON.parse(readFileSync(new URL('../../public/over05_exclusions.json', import.meta.url), 'utf8')).cups || []; }
  catch { return []; }
}

let teams = new Set(), fixtures = new Set(), next = 0, loading = null, stopped = 0;

async function load() {
  const skip = [...new Set([...INTERNATIONAL, ...cups()])];
  const home = [...ALLOWED_LEAGUE_IDS, ...BLACKLIST].filter(id => !skip.includes(id));
  const [t, f] = await Promise.all([
    query(
      `WITH m AS (
         SELECT home_team_id h, away_team_id a, league_id l, match_date d FROM fixtures_history WHERE match_date >= '2024-01-01' AND league_id = ANY($1::int[])
         UNION ALL
         SELECT home_team_id, away_team_id, league_id, match_date FROM fixtures WHERE match_date >= '2024-01-01' AND league_id = ANY($1::int[])
       ), x AS (SELECT h AS t, l, d FROM m UNION ALL SELECT a, l, d FROM m),
       last AS (SELECT t, MAX(d) FILTER (WHERE l = ANY($2::int[])) AS black, MAX(d) FILTER (WHERE l <> ALL($2::int[])) AS white FROM x WHERE t IS NOT NULL GROUP BY t),
       busy AS (SELECT unnest(ARRAY[home_team_id, away_team_id]) AS t FROM fixtures
                 WHERE match_date BETWEEN NOW() - INTERVAL '3 days' AND NOW() + INTERVAL '30 days' AND league_id = ANY($3::int[]))
       SELECT t FROM last WHERE black IS NOT NULL AND (white IS NULL OR black > white) AND NOT EXISTS (SELECT 1 FROM busy WHERE busy.t = last.t)`,
      [home, BLACKLIST, [...ALLOWED_LEAGUE_IDS]]),
    query('SELECT fixture_id FROM fixtures WHERE league_id = ANY($1::int[]) AND match_date > NOW() - INTERVAL \'60 days\'', [BLACKLIST]),
  ]);
  teams = new Set(t.rows.map(r => Number(r.t)));
  fixtures = new Set(f.rows.map(r => Number(r.fixture_id)));
}

// Listele se refac la 15 minute. Dacă baza nu răspunde, rămân cele de dinainte (liga se verifică oricum, din cod).
async function ready() {
  if (Date.now() < next) return;
  loading ||= load()
    .then(() => { next = Date.now() + REFRESH_MS; console.log(`[blacklist] ${BLACKLIST.length} ligi, ${teams.size} echipe, ${fixtures.size} meciuri | cereri oprite până acum: ${stopped}`); })
    .catch(e => { next = Date.now() + RETRY_MS; console.warn('[blacklist] listele nu s-au putut reface:', e.message); })
    .finally(() => { loading = null; });
  await loading;
}

/** Echipele care nu mai consumă cereri, pentru filtrele din SQL: `team_id <> ALL($n::int[])`. */
export async function blockedTeams() { await ready(); return [...teams]; }

/** De ce e oprită cererea (text) sau null dacă poate pleca. Presupune listele încărcate. */
export function blockedBecause(url) {
  const u = new URL(url, 'https://v3.football.api-sports.io'), p = u.searchParams, path = u.pathname.replace(/\/+$/, '');
  const nums = k => (p.get(k) || '').split('-').map(Number).filter(Number.isInteger);
  const league = [...nums('league'), ...(path === '/leagues' ? nums('id') : [])].find(x => BLACKLIST_LEAGUE_IDS.has(x));
  if (league) return `liga ${league}`;
  const team = [...nums('team'), ...nums('h2h'), ...(path === '/teams' ? nums('id') : [])].find(x => teams.has(x));
  if (team) return `echipa ${team}`;
  const fixture = [...nums('fixture'), ...(path === '/fixtures' ? nums('id') : [])].find(x => fixtures.has(x));
  return fixture ? `meciul ${fixture}` : null;
}

/** Întoarce adresa cu care poate pleca cererea sau aruncă o eroare cu .blacklisted = true (fără reîncercare, fără consum). */
// calendar = programul și rezultatele unei zile (o cerere pentru toată lumea): singurele care trec și cât merge GOAL API,
// din cele 100 de cereri pe zi ale planului gratuit. Comutatorul API-Football oprit le oprește și pe ele.
export async function guardUrl(url, { calendar = false } = {}) {
  if (!/\/status$/.test(url) && await apiOff() && (apiOffNow() || !calendar || !/\/fixtures\?date=[\d-]+/.test(url))) throw offError();   // /status nu consumă din cotă
  if (/[?&]live=/.test(url)) return url;   // o singură cerere pentru toate meciurile lumii: costă la fel cu sau fără ligile astea
  await ready();
  let why = blockedBecause(url), out = url;
  const ids = /([?&]ids=)([\d-]+)/.exec(url);   // mai multe meciuri într-o cerere: pleacă doar cele permise
  if (!why && ids) {
    const all = ids[2].split('-'), keep = all.filter(x => !fixtures.has(Number(x)));
    if (!keep.length) why = `meciurile ${ids[2]}`;
    else if (keep.length < all.length) out = url.replace(ids[0], ids[1] + keep.join('-'));
  }
  if (!why) return out;
  stopped++;
  throw Object.assign(new Error(`blacklist: ${why}, cererea nu a plecat`), { blacklisted: true });
}
