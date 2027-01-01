import pool from '../db.js';
import { dropClosedLinks } from '../utils/polymarket-stale.js';
import { sim } from '../utils/team-match.js';
import { learnLeagues, matchAll } from '../utils/polymarket-match.js';
import { createLogoFix } from '../utils/logo-fix.js';
import { ALLOWED_LEAGUE_IDS } from '../leagues.js';
const GAMMA = 'https://gamma-api.polymarket.com';
async function getJson(url) {   // 15 s, apoi încă o încercare; înainte, un răspuns care nu venea ținea jobul pe loc
  for (let last = false; ; last = true) {
    try {
      const r = await fetch(url, { headers: { 'Accept-Encoding': 'gzip' }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (last) throw e; await new Promise(ok => setTimeout(ok, 2_000)); }
  }
}
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const now = Date.now();
await pool.query("CREATE TABLE IF NOT EXISTS polymarket_links (fixture_id BIGINT PRIMARY KEY, slug TEXT NOT NULL, title TEXT, matched_at TIMESTAMPTZ DEFAULT now())");   // idempotent: nu atinge tabela existenta

const sports = await getJson(GAMMA + '/sports');
const series = [...new Set(sports.filter(x => String(x.tags || '').split(',').includes('100350')).map(x => x.series).filter(Boolean))];
console.log(new Date().toISOString(), 'ligi fotbal Polymarket:', series.length);
const fx = (await pool.query(
  "SELECT fixture_id, home_team_name, away_team_name, league_id, match_date FROM fixtures WHERE match_date >= now() - interval '4 hours' AND match_date < now() + interval '11 days'"
)).rows.map(f => ({ ...f, t: new Date(f.match_date).getTime() }));
console.log('fixtures AlohaScan in fereastra:', fx.length);
const events = [], seen = new Set(), skipped = [];
function addEvent(e) {
  if (!e || !e.slug || seen.has(e.slug)) return false;
  const title = e.title || "";
  if (/ - /.test(title)) return false;
  const teams = Array.isArray(e.teams) ? e.teams : [];
  const h = teams.find(x => String(x.ordering || "").toLowerCase() === "home");
  const a = teams.find(x => String(x.ordering || "").toLowerCase() === "away");
  const m = /^(.+?) vs\.? (.+)$/.exec(title);
  const home = h?.name || (m && m[1]);
  const away = a?.name || (m && m[2]);
  const t = Date.parse(e.endDate);
  if (!home || !away || !Number.isFinite(t)) return false;
  if (!/\d{4}-\d{2}-\d{2}$/.test(e.slug)) skipped.push(e.slug + " | " + title);
  seen.add(e.slug);
  events.push({ slug: e.slug, title, home, away, t });
  return true;
}
const win = '&end_date_min=' + iso(now - 4 * 3600e3) + '&end_date_max=' + iso(now + 11 * 864e5) + '&order=endDate&ascending=true';
for (const sid of series) {
  try { for (let off=0;off<4000;off+=200) { const page=await getJson(GAMMA + '/events?series_id=' + sid + '&active=true&closed=false' + win + '&limit=200&offset=' + off); if (!Array.isArray(page)||!page.length) break; for (const e of page) addEvent(e); if (page.length<200) break; } }
  catch (err) { console.log('seria', sid, 'eroare:', err.message); }
}
const viaSeries = events.length;
let viaTag = 0;
try {
  for (let off = 0; off < 3000; off += 100) {
    const page = await getJson(GAMMA + '/events?tag_id=100350&active=true&closed=false' + win + '&limit=100&offset=' + off);
    if (!Array.isArray(page) || !page.length) break;
    for (const e of page) if (addEvent(e)) { viaTag++; if (viaTag <= 15) console.log('NOU-VIA-TAG', e.slug, '|', e.title); }
    if (page.length < 100) break;
  }
} catch (err) { console.log('tag Soccer eroare:', err.message); }
console.log('evenimente principale Polymarket:', events.length, '(via serii', viaSeries, '| in plus via tag Soccer', viaTag + ')');
for (const x of skipped.slice(0, 10)) console.log('SLUG-ATIPIC (acceptat)', x);
try { await pool.query('ALTER TABLE polymarket_links ADD COLUMN IF NOT EXISTS kind text, ADD COLUMN IF NOT EXISTS score numeric(4,2)'); } catch (e) { console.log('alter:', e.message); }
// Ligile Polymarket, invatate din legaturile sigure; fara raspuns din baza raman cele din lista de acum.
const known = (await pool.query("SELECT split_part(l.slug, '-', 1) AS prefix, f.league_id, count(*)::int AS n FROM polymarket_links l JOIN fixtures f USING (fixture_id) WHERE l.kind = 'sigur' GROUP BY 1, 2")
  .catch(e => { console.log('ligi:', e.message); return { rows: [] }; })).rows;
const { links, unmatched, ambiguous, refused, unsure } = matchAll(events, fx, learnLeagues(events, fx, known));
let slabe = 0;
for (const c of links) {
  await pool.query(
    'INSERT INTO polymarket_links (fixture_id, slug, title, matched_at, kind, score) VALUES ($1,$2,$3,now(),$4,$5) ON CONFLICT (fixture_id) DO UPDATE SET slug=EXCLUDED.slug, title=EXCLUDED.title, matched_at=now(), kind=EXCLUDED.kind, score=EXCLUDED.score',
    [c.f.fixture_id, c.e.slug, c.e.title, c.kind, c.total.toFixed(2)]
  );
  if (c.kind === 'slab') { slabe++; console.log('SLAB', c.f.fixture_id, c.f.home_team_name, 'vs', c.f.away_team_name, '<->', c.e.title, '| sc', c.total.toFixed(2)); }
}
// Legatura scrisa candva pentru alta liga: se sterge, altfel botul ar urmari alt meci.
for (const { e, f } of refused) {
  const gone = (await pool.query('DELETE FROM polymarket_links WHERE fixture_id=$1 AND slug=$2', [f.fixture_id, e.slug])).rowCount;
  console.log(gone ? 'LEGATURA-STEARSA' : 'ALTA-LIGA', f.fixture_id, f.home_team_name, 'vs', f.away_team_name, '<->', e.title, '|', e.slug);
}
for (const { e, f } of unsure) console.log('LIGA-NECONFIRMATA', f.fixture_id, f.home_team_name, 'vs', f.away_team_name, '<->', e.title, '|', e.slug);
for (const a of ambiguous) console.log('AMBIGUU', a.e.slug, '|', a.e.title, '| cand:', a.best.f.home_team_name, 'vs', a.best.f.away_team_name, '/', a.second.f.home_team_name, 'vs', a.second.f.away_team_name);
for (const u of unmatched) console.log('NELEGAT', u.e.slug, '|', u.e.title, u.best ? '| best: ' + u.best.f.home_team_name + ' vs ' + u.best.f.away_team_name + ' sc ' + u.best.total.toFixed(2) : '| niciun meci AlohaScan la aceasta ora');
console.log('legaturi:', links.length, '(slabe:', slabe + ')', 'ambigue:', ambiguous.length, 'nelegate:', unmatched.length);
// Meciuri neincepute legate de un eveniment pe care Polymarket l-a inchis: legatura se sterge (cea noua, daca exista, e deja scrisa mai sus).
try {
  const old = (await pool.query(
    'SELECT l.fixture_id, l.slug, f.home_team_name, f.away_team_name FROM polymarket_links l JOIN fixtures f ON f.fixture_id = l.fixture_id WHERE f.match_date > now() ORDER BY f.match_date'
  )).rows;
  const st = await dropClosedLinks({
    links: old, openSlugs: seen, log: console.log,
    getEvent: async slug => {
      const r = await fetch(GAMMA + '/events/slug/' + encodeURIComponent(slug), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    },
    remove: l => pool.query('DELETE FROM polymarket_links WHERE fixture_id=$1 AND slug=$2', [l.fixture_id, l.slug]),
  });
  console.log('legaturi vechi verificate:', st.checked, '| sterse:', st.removed, '| fara raspuns:', st.failed);
} catch (err) { console.log('verificare legaturi vechi, eroare:', err.message); }
const linkedIds = new Set((await pool.query('SELECT fixture_id FROM polymarket_links')).rows.map(r => r.fixture_id));
let miss = 0;
for (const f of fx) {
  if (linkedIds.has(f.fixture_id)) continue;
  let best = null;
  for (const e of events) {
    const d = Math.abs(f.t - e.t); if (d > 24 * 3600000) continue;
    const tot = Math.max(sim(e.home, f.home_team_name) + sim(e.away, f.away_team_name), sim(e.home, f.away_team_name) + sim(e.away, f.home_team_name));
    if (!best || tot > best.tot) best = { e, tot };
  }
  if (best && best.tot >= 0.5 && miss < 25) { miss++; console.log('FARA-LEGATURA', f.fixture_id, f.home_team_name, 'vs', f.away_team_name, '| cel mai apropiat Polymarket:', best.e.title, 'sc', best.tot.toFixed(2)); }
}
console.log('acoperire: fixtures in fereastra', fx.length, '| legate acum', fx.filter(f => linkedIds.has(f.fixture_id)).length, '| fara legatura dar cu candidat', miss);
try { console.log('sigle:', JSON.stringify(await createLogoFix({ query: (t, p) => pool.query(t, p), leagues: ALLOWED_LEAGUE_IDS })())); }
catch (err) { console.log('sigle, eroare:', err.message); }
await pool.end();
