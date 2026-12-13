// READ-ONLY: meciurile de pe Polymarket din urmatoarele 36h, impartite in whitelist / in afara.
// Nu scrie in DB. Rezultatul merge in /tmp/whitelist_compare.json (citit de ml/whitelist_compare.py).
// Matcherul si citirea evenimentelor sunt luate din api/cron/polymarket-sync.js (aceeasi logica, fara scrierile lui).
import { readFileSync, writeFileSync } from 'node:fs';
import pool from '../api/db.js';
import { fetchApiFootball } from '../api/utils/fetch-api.js';
import { ALLOWED_LEAGUE_IDS } from '../api/leagues.js';
import { isAllowedMatch } from '../api/utils/league-filter.js';

const src = readFileSync(new URL('../api/cron/polymarket-sync.js', import.meta.url), 'utf8');
const cut = (a, b) => {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j <= i) throw new Error('polymarket-sync.js s-a schimbat: nu gasesc ' + a);
  return src.slice(i, j);
};
const matchAll = new Function(cut('const STRONG_MS', '// ---- END MATCHER') + '; return matchAll;')();
const AsyncFunction = (async () => {}).constructor;
const loadEvents = new AsyncFunction('pool', 'getJson', 'iso', 'now', 'GAMMA',
  cut('const sports = await getJson', 'const { links, unmatched') + '; return events;');
const getJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

const now = Date.now(), end = now + 36 * 3600e3;
const events = (await loadEvents(pool, getJson, iso, now, 'https://gamma-api.polymarket.com')).filter(e => e.t >= now && e.t < end);

const fx = [];
for (let d = 0; d <= 2; d++) {
  const day = new Date(now + d * 864e5).toISOString().slice(0, 10);
  const data = await (await fetchApiFootball(`/fixtures?date=${day}&timezone=UTC`)).json();
  if (data.errors && Object.keys(data.errors).length) throw new Error('API-Football: ' + JSON.stringify(data.errors));
  for (const m of data.response || []) {
    const t = Date.parse(m.fixture.date);
    if (t < now || t >= end) continue;
    fx.push({ fixture_id: m.fixture.id, home_team_name: m.teams.home.name, away_team_name: m.teams.away.name, t,
      home_id: m.teams.home.id, away_id: m.teams.away.id, league_id: m.league.id,
      league: m.league.country + ' - ' + m.league.name, whitelist: isAllowedMatch(m, ALLOWED_LEAGUE_IDS) });
  }
}
const { links } = matchAll(events, fx);
writeFileSync('/tmp/whitelist_compare.json', JSON.stringify(links.map(c => c.f)));
console.log(`Polymarket 36h: ${events.length} evenimente | API-Football: ${fx.length} meciuri | potrivite: ${links.length}`);
await pool.end();
