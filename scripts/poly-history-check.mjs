// VERIFICARE (doar citire): care dintre ligile propuse pentru blacklist au avut vreodata meciuri pe Polymarket?
// Pentru fiecare ligă: cele mai active echipe din baza → cautare publica Polymarket (inchise + deschise) → fiecare meci gasit e
// comparat cu meciurile din baza (aceleasi doua echipe, aceeasi zi) si numarat la liga in care s-a jucat.
// ZERO cereri la API-Football. Nu scrie nimic. Rulare: APP_DIR=/root/scannerv2 node --env-file=.env /tmp/ph.mjs
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const APP = process.env.APP_DIR || '/root/scannerv2', TEAMS = 6, WAIT = Number(process.env.WAIT || 2000), SINCE = '2025-01-01';
const { default: pool } = await import(pathToFileURL(APP + '/api/db.js'));
const src = readFileSync(APP + '/api/cron/polymarket-sync.js', 'utf8');
const body = src.slice(src.indexOf('const DROP = new Set('), src.indexOf('// events: [{slug'));   // potrivirea de nume din productie
const sim0 = new Function(body + '\nreturn sim;')();
const L = { ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ı: 'i', İ: 'I', ß: 'ss', æ: 'ae', Æ: 'Ae', ə: 'a', Ə: 'A', þ: 'th', ð: 'd' };   // litere pe care NFD nu le desface
const flat = s => String(s || '').replace(/[łŁøØđĐıİßæÆəƏþð]/g, c => L[c]);
const memo = new Map(), sim = (a, b) => { const k = a + '|' + b; let v = memo.get(k); if (v === undefined) memo.set(k, v = sim0(flat(a), flat(b))); return v; };
const NEW = [19,20,76,131,132,134,180,186,187,201,202,243,251,269,276,282,287,289,290,291,300,304,320,322,386,399,494,542,570,887,906,929,
  107,110,120,183,184,205,208,211,219,234,278,279,284,297,303,306,308,309,318,319,324,336,338,340,342,346,358,380,407,417,475,496,499,561,711,730,731,909];
const CONTROL = [141, 408];   // sigur pe Polymarket: daca ies cu 0, verificarea nu e buna
const ids = [...NEW, ...CONTROL], q = async (s, p) => (await pool.query(s, p)).rows;
const rows = new Map();
for (const t of ['fixtures_history', 'fixtures'])
  for (const r of await q(`SELECT fixture_id, league_id, match_date, home_team_name h, away_team_name a FROM ${t} WHERE match_date >= $1 AND match_date < now() + interval '15 days' AND home_team_name IS NOT NULL AND away_team_name IS NOT NULL`, [SINCE])) rows.set(Number(r.fixture_id), { l: Number(r.league_id), t: +new Date(r.match_date), h: r.h, a: r.a });
const names = new Map((await q('SELECT league_id, name, country FROM leagues')).map(r => [Number(r.league_id), `${r.country} ${r.name}`]));
const byDay = new Map(), teams = new Map(ids.map(i => [i, new Map()])), last = new Map(), num = new Map();
for (const f of rows.values()) {
  const d = Math.floor(f.t / 864e5); (byDay.get(d) || byDay.set(d, []).get(d)).push(f);
  if (!teams.has(f.l)) continue;
  num.set(f.l, (num.get(f.l) || 0) + 1);
  for (const n of [f.h, f.a]) teams.get(f.l).set(n, (teams.get(f.l).get(n) || 0) + 1);
}
await pool.end();
const cache = new Map(), codes = {}; let asked = 0;
async function search(name, status) {   // null = fara raspuns (se reia la sfarsit, nu se socoteste ca „zero”)
  const u = `https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(name)}&events_status=${status}&limit_per_type=20&search_tags=false&search_profiles=false`;
  for (let k = 0; k < 4; k++) {
    let c = 'retea';
    try {
      asked++;
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
      if (r.ok) return (await r.json()).events || [];
      c = r.status;
    } catch { /* se reia */ }
    codes[c] = (codes[c] || 0) + 1;
    await new Promise(s => setTimeout(s, WAIT * 2 ** k));
  }
  return null;
}
const hit = new Map(), seen = new Set(), noTeams = [];
function place(e) {
  const m = /^(.+?) vs\.? (.+)$/.exec(e.title || '');
  if (!m || / - /.test(e.title) || seen.has(e.slug) || /^bk/.test(e.slug || '')) return;   // bk… = baschet
  seen.add(e.slug);
  const t = [e.startTime, e.markets?.[0]?.gameStartTime, e.endDate].map(x => Date.parse(String(x || '').replace(/\+00$/, 'Z'))).find(Number.isFinite);
  const day = /(\d{4}-\d{2}-\d{2})/.exec(e.slug || '');
  const at = Number.isFinite(t) ? t : day ? Date.parse(day[1]) : NaN;
  if (!Number.isFinite(at)) return;
  let best = null;
  for (let d = Math.floor(at / 864e5) - 1; d <= Math.floor(at / 864e5) + 1; d++)
    for (const f of byDay.get(d) || []) {
      const s = Math.max(Math.min(sim(m[1], f.h), sim(m[2], f.a)), Math.min(sim(m[1], f.a), sim(m[2], f.h)));
      if (s >= 0.8 && (!best || s > best.s)) best = { s, f };
    }
  if (!best || !teams.has(best.f.l)) return;
  const o = hit.get(best.f.l) || hit.set(best.f.l, { n: 0, ex: '', at: 0 }).get(best.f.l);
  o.n++; if (at > o.at) { o.at = at; o.ex = `${e.title} [${e.slug}]`; }
}
let jobs = [];
const plan = new Map();
for (const i of ids) {
  const top = [...teams.get(i)].sort((x, y) => y[1] - x[1]).slice(0, TEAMS).map(x => x[0]);
  plan.set(i, top);
  if (!top.length) noTeams.push(i);
  for (const n of top) for (const s of ['closed', 'active']) if (!cache.has(n + '|' + s)) { cache.set(n + '|' + s, false); jobs.push([n, s]); }
}
console.log(`meciuri in baza: ${rows.size} | cautari de facut: ${jobs.length}`);
for (let pass = 1; pass <= 4 && jobs.length; pass++) {
  const again = []; let done = 0; const total = jobs.length;
  await Promise.all(Array.from({ length: pass === 1 ? 2 : 1 }, async () => {
    while (jobs.length) {
      const [n, s] = jobs.shift(), ev = await search(n, s);
      if (ev) { cache.set(n + '|' + s, true); ev.forEach(place); } else again.push([n, s]);
      if (++done % 150 === 0) console.log(`... trecerea ${pass}: ${done} din ${total}`);
    }
  }));
  jobs = again;
  if (jobs.length) { console.log(`trecerea ${pass}: ${jobs.length} fara raspuns, le reiau`); await new Promise(s => setTimeout(s, WAIT * 10)); }
}
const answered = i => { const k = (plan.get(i) || []).flatMap(n => [n + '|closed', n + '|active']); return `${k.filter(x => cache.get(x)).length}/${k.length}`; };
const line = i => { const o = hit.get(i); return `${i} ${names.get(i) || '?'} | raspunsuri ${answered(i)} | pe Polymarket ${o ? o.n + ' | ' + new Date(o.at).toISOString().slice(0, 10) + ' ' + o.ex : 0}`; };
console.log(`\ncereri Polymarket: ${asked}, fara raspuns: ${jobs.length} | erori pe parcurs: ${JSON.stringify(codes)} | cereri API-Football: 0`);
console.log('\nCONTROL (trebuie sa aiba meciuri gasite):'); CONTROL.forEach(i => console.log(' ', line(i)));
const unsure = i => { const [a, b] = answered(i).split('/').map(Number); return a < b; };   // orice cautare lipsa = nesigur
const yes = NEW.filter(i => hit.has(i)), no = NEW.filter(i => !hit.has(i) && plan.get(i).length && !unsure(i)), weak = NEW.filter(i => !hit.has(i) && plan.get(i).length && unsure(i));
console.log(`\nAU FOST PE POLYMARKET (${yes.length}):`); yes.forEach(i => console.log(' ', line(i)));
console.log(`\nNICIUN MECI GASIT, toate cautarile cu raspuns (${no.length}):`); no.forEach(i => console.log(' ', line(i)));
if (weak.length) { console.log(`\nNESIGUR, au cautari fara raspuns (${weak.length}):`); weak.forEach(i => console.log(' ', line(i))); }
if (noTeams.length) console.log('\nfara echipe in baza din 2025, deci neverificate:', noTeams.join(', '));
