// Masuratoare (DOAR citire): din meciurile din whitelist fara suturi si cornere la API-Football, cate au la MoviOdds?
// MoviOdds: o cerere pe zi din arhiva /results (cu statisticile de final). Cotele nu se citesc.
// Rulare din /root/scannerv2: node scripts/measure-moviodds-coverage.mjs 2026-10-01 2026-12-01
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import pool, { query } from '/root/scannerv2/api/db.js';
import { ALLOWED_LEAGUE_IDS } from '/root/scannerv2/api/leagues.js';
import { fetchApiFootball, hasErrors } from '/root/scannerv2/api/utils/fetch-api.js';
import { readAction } from '/root/scannerv2/api/utils/action-score.js';
import { findMatch } from '/root/scannerv2/api/utils/backup-stats.js';

const [from = '2026-10-01', to = '2026-12-01'] = process.argv.slice(2).filter(a => /^\d{4}-\d\d-\d\d$/.test(a));
const KEY = process.env.MOVIODDS_KEY, DAY = 86_400_000, day = t => new Date(t).toISOString().slice(0, 10);
const stop = async msg => { console.log(msg); await pool.end(); process.exit(0); };
if (!KEY) await stop('Lipseste MOVIODDS_KEY din .env');

// 1. Arhiva MoviOdds
const days = []; for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) days.push(day(t));
const buckets = new Map(); let sample = null, bad = 0, last = '';
for (const d of days) {
  await new Promise(r => setTimeout(r, 2500));                    // limita lor: 30 de cereri pe minut
  let list = null;
  for (let k = 0; k < 2 && !list; k++) try {
    const r = await fetch(`https://moviodds.com/results?sport=soccer&date=${d}&stats=1`, { headers: { 'X-API-Key': KEY }, signal: AbortSignal.timeout(90_000) });
    const text = await r.text();
    if (!r.ok) { last = `HTTP ${r.status} ${text.slice(0, 250)}`; if (r.status !== 429 && r.status < 500) break; await new Promise(s => setTimeout(s, 20_000)); continue; }
    const j = JSON.parse(text);
    list = Array.isArray(j) ? j : j.results || j.matches || Object.values(j).find(Array.isArray) || [];
    if (!sample && list.length) { sample = list.find(x => x.stats) || list[0]; console.log('exemplu de raspuns:', JSON.stringify(sample).slice(0, 700), '| sursa:', j.source); }
  } catch (e) { last = e.message; }
  if (!list) { bad++; console.log(`${d}: ${last}`); if (bad === 3 && !buckets.size) await stop('MoviOdds nu da arhiva. Ma opresc aici.'); continue; }
  buckets.set(d, list.map(x => ({ id: x.id ?? x.fi ?? x.fixture_id ?? `${x.home}|${x.away}|${d}`, home: x.home, away: x.away, league: x.league, kickoff_utc: x.kickoff_utc || x.kickoff || x.start_utc || x.start_time, stats: x.stats })).filter(x => x.home && x.away));
}
const all = [...buckets.values()].flat(), full = [...buckets].filter(([, l]) => l.length);
console.log(`MoviOdds: ${all.length} meciuri in ${full.length} zile din ${days.length}; cu statistici: ${all.filter(x => x.stats).length}; prima zi cu date: ${full[0]?.[0] || '—'}`);
console.log('pe zile:', [...buckets].map(([d, l]) => `${d.slice(5)}:${l.length}/${l.filter(x => x.stats).length}`).join(' '));
if (!full.length) await stop('Arhiva e goala pentru perioada asta.');

// 2. Meciurile noastre fara statistici la API-Football
const rows = (await query(
  `SELECT h.fixture_id::int id, h.league_id lg, h.match_date d, h.home_team_name home, h.away_team_name away, l.country, l.name
     FROM fixtures_history h LEFT JOIN leagues l ON l.league_id = h.league_id
    WHERE h.status_short = 'FT' AND h.match_date >= $1 AND h.match_date < $2 AND h.league_id = ANY($3::int[]) ORDER BY h.fixture_id`,
  [from, to, [...ALLOWED_LEAGUE_IDS]])).rows;
const by = new Map(rows.map(r => [r.id, r]));
for (let i = 0; i < rows.length; i += 20) try {
  const j = await (await fetchApiFootball('/fixtures?ids=' + rows.slice(i, i + 20).map(r => r.id).join('-'), { prio: 1, signal: AbortSignal.timeout(60_000) })).json();
  if (hasErrors(j.errors)) throw new Error(JSON.stringify(j.errors).slice(0, 120));
  for (const m of j.response || []) { const r = by.get(m.fixture?.id), a = readAction(m.statistics, 0); if (r) r.has = !!a && a.shots + a.corners > 0; }
} catch (e) { console.log('cerere API-Football esuata:', e.message); }

// 3. Potrivirea, cu aceeasi functie ca in aplicatie
const num = v => (Number.isFinite(v) ? v : 0);
const counts = s => !!s?.home && !!s?.away && [s.home, s.away].some(t => num(t.shots) + num(t.corners) > 0);
function check(r) {
  const t = new Date(r.d).getTime(), near = new Map();
  for (const k of [-DAY, 0, DAY]) for (const x of buckets.get(day(t + k)) || []) if (!near.has(x.id)) near.set(x.id, x);
  const x = findMatch({ teams: { home: { name: r.home }, away: { name: r.away } }, fixture: { date: new Date(r.d).toISOString() } }, [...near.values()]);
  return !buckets.has(day(t)) || !buckets.get(day(t)).length ? 'zi' : !x ? 'nu' : counts(x.stats) ? 'da' : 'gol';
}
const sum = a => { const c = { da: 0, gol: 0, nu: 0, zi: 0 }; for (const r of a) c[r.res ||= check(r)]++; return c; };
const show = (t, a) => { const c = sum(a), n = a.length - c.zi; console.log(`${t}: ${n} verificabile | cu statistici la MoviOdds ${c.da} (${n ? Math.round(100 * c.da / n) : 0}%) | gasite fara statistici ${c.gol} | negasite ${c.nu} | zile fara arhiva ${c.zi}`); };
const miss = rows.filter(r => r.has === false), ok = rows.filter(r => r.has);
console.log('');
for (const m of [...new Set(miss.map(r => new Date(r.d).toISOString().slice(0, 7)))].sort()) show(`${m} lipsa la API-Football`, miss.filter(r => new Date(r.d).toISOString().startsWith(m)));
show('TOTAL lipsa la API-Football', miss);
show('Control: cele pe care API-Football le are', ok);
console.log('\nid | liga | cu statistici/verificabile | gasite fara | negasite | exemplu negasit');
const lg = new Map(); for (const r of miss) lg.set(r.lg, [...(lg.get(r.lg) || []), r]);
for (const [id, a] of [...lg].sort((p, q) => q[1].length - p[1].length)) {
  const c = sum(a), e = a.find(r => r.res === 'nu');
  console.log(`${id} | ${(a[0].country || '').slice(0, 12)} ${(a[0].name || '?').slice(0, 22)} | ${c.da}/${a.length - c.zi} | ${c.gol} | ${c.nu} | ${e ? `${new Date(e.d).toISOString().slice(5, 10)} ${e.home} - ${e.away}` : ''}`);
}
const names = new Map(); for (const x of all) names.set(x.league, (names.get(x.league) || 0) + 1);
writeFileSync('/tmp/moviodds-ligi.txt', [...names].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${c} ${n}`).join('\n'));
await stop('\nGata. Numele ligilor de la MoviOdds: /tmp/moviodds-ligi.txt');
