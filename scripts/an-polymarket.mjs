// Simularea pe ultimul an a regulilor botului (Vlad, 02.01.2027). DOAR citeste baza; scrie doar in /tmp/an-polymarket.
// Pretul = tranzactiile reale de pe Polymarket (data-api /v2/trades, pastrate 3 ani): cat a platit cine a CUMPARAT Over 0.5 atunci.
// λ = cea dinainte de meci, refacuta fara rezultatul lui (ml/an_lambda.py). ZIDUL ANTI-COTE: nimic de aici nu intra in λ sau ML.
// Rulare: bash scripts/an-polymarket.sh   (strange = aduna datele, zi cu zi, se reia de unde a ramas; raport = socoteala)
import dotenv from 'dotenv';
import pg from 'pg';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { matchAll, learnLeagues } from '../api/utils/polymarket-match.js';
import { fullMatchLine, overToken } from '../api/utils/polymarket-over.js';

const [MODE, ENV] = process.argv.slice(2), DIR = process.env.AN_DIR || '/tmp/an-polymarket', DAYS = Number(process.env.AN_DAYS || 365);
dotenv.config({ path: ENV || '/root/scannerv2/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;
const LAM = new Map(readFileSync(DIR + '/lambda.csv', 'utf8').trim().split('\n').map(x => x.split(',').map(Number)).map(([id, lg, ko, g, l]) => [id, { id, lg, ko, g, l }]));
const day = s => new Date(s * 1000).toISOString().slice(0, 10), sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- strange
let asked = 0;
async function json(url) {
  for (let i = 0; ; i++) {
    try {
      asked++;
      const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (r.status === 404 || r.status === 422) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (i >= 5) throw e; await sleep(1500 * 2 ** i); }
  }
}
const GAMMA = 'https://gamma-api.polymarket.com', DATA = 'https://data-api.polymarket.com/v2/trades';
const when = e => { const s = e.startTime || (e.markets || []).find(m => m.gameStartTime)?.gameStartTime || e.endDate; return Date.parse(String(s).replace(' ', 'T').replace(/\+00$/, 'Z')); };
async function eventsOf(from, to) {
  const games = [], over = new Map();
  for (let h = 0; h < 4; h++) {
    const a = new Date((from + h * (to - from) / 4) * 1000).toISOString().slice(0, 19) + 'Z', b = new Date((from + (h + 1) * (to - from) / 4) * 1000 - 1000).toISOString().slice(0, 19) + 'Z';
    for (let off = 0; off < 3000; off += 50) {
      const page = await json(`${GAMMA}/events?tag_id=100350&closed=true&end_date_min=${a}&end_date_max=${b}&order=endDate&ascending=true&limit=50&offset=${off}`);
      if (!Array.isArray(page) || !page.length) break;
      for (const e of page) {
        const m = (e.markets || []).find(x => x.conditionId && fullMatchLine(x) === '0.5'), base = String(e.slug || '').replace(/-more-markets$/, '');
        if (m) { const p = typeof m.outcomePrices === 'string' ? JSON.parse(m.outcomePrices) : m.outcomePrices, o = typeof m.outcomes === 'string' ? JSON.parse(m.outcomes) : m.outcomes;
          over.set(base, { cond: m.conditionId, token: overToken(m), end: p ? Number(p[Math.max(0, (o || []).findIndex(x => /over/i.test(x)))]) : null }); }
        const teams = Array.isArray(e.teams) ? e.teams : [], side = s => teams.find(x => String(x.ordering || '').toLowerCase() === s)?.name, t = when(e);
        const n = /^(.+?) vs\.? (.+)$/.exec(e.title || '');
        if (/ - /.test(e.title || '') || !n || !Number.isFinite(t)) continue;
        games.push({ slug: base, title: e.title, home: side('home') || n[1], away: side('away') || n[2], t });
      }
      if (page.length < 50) break;
    }
  }
  return { games, over };
}
async function tradesOf(m) {
  const all = []; let cursor = '', cut = false;
  for (let page = 0; ; page++) {
    const d = await json(`${DATA}?condition=${m.cond}&limit=1000` + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const rows = d?.data || []; for (const x of rows) all.push(x);
    cursor = d?.pagination?.next_cursor || '';
    if (!cursor || !rows.length) break;
    if (rows[0].timestamp >= rows.at(-1).timestamp && rows.at(-1).timestamp < m.ko - 600) break;      // de la nou la vechi: a ajuns inainte de start
    if (page >= 60) { cut = true; break; }
  }
  // Totul in pretul lui Over. Cumparat Over, sau vandut Under, la p = cineva a luat oferta de vanzare a lui Over.
  const buys = [], any = [];
  for (const x of all) {
    const s = Number(x.timestamp) - m.ko, isOver = String(x.token_id) === String(m.token), p = isOver ? Number(x.price) : 1 - Number(x.price);
    if (s < -600 || s > 9000 || !(p > 0 && p < 1)) continue;
    any.push([s, p]); if ((x.side === 'BUY') === isOver) buys.push([s, p, Number(x.size) * p]);
  }
  any.sort((a, b) => a[0] - b[0]);
  let i = any.length; while (i > 0 && any[i - 1][1] >= 0.97) i--;
  const mins = new Map();                                                                            // minutul ceasului -> [cel mai mare pret platit, $]
  for (const [s, p, usd] of buys) { const k = Math.floor(s / 60), o = mins.get(k) || [0, 0]; mins.set(k, [Math.max(o[0], p), o[1] + usd]); }
  return { cut, n: all.length, jump: i < any.length && i > 0 ? any[i][0] : null, b: [...mins].sort((a, c) => a[0] - c[0]).map(([k, [p, u]]) => [k, +p.toFixed(4), Math.round(u)]) };
}
if (MODE === 'strange') {
  const F = DIR + '/meciuri.jsonl', D = DIR + '/zile.txt', have = new Set(existsSync(D) ? readFileSync(D, 'utf8').trim().split('\n') : []);
  const today = Math.floor(Date.now() / 864e5) * 86400, list = []; for (let i = DAYS; i >= 1; i--) list.push(today - i * 86400);
  const saved = new Set(existsSync(F) ? readFileSync(F, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x).id) : []);
  const T0 = Date.now(), sum = {}, again = new Map(); let done = 0; const todo = list.filter(d => !have.has(day(d)));
  const say = x => console.log(new Date().toISOString().slice(11, 19), x);
  say(`de adunat ${todo.length} zile; lambda cunoscuta la ${LAM.size} meciuri`);
  const work = async () => {
    for (let d; (d = todo.pop()) != null;) try {                                                      // de la cele mai noi inapoi
      const { games, over } = await eventsOf(d, d + 86400), ts = games.map(g => g.t), c = { games: games.length, over: over.size, links: 0, ok: 0 };
      if (games.length && over.size) {
        const fx = (await q(`SELECT fixture_id::int AS fixture_id, home_team_name, away_team_name, league_id, match_date FROM fixtures_history
            WHERE match_date BETWEEN to_timestamp($1) AND to_timestamp($2)`, [Math.min(...ts) / 1000 - 14400, Math.max(...ts) / 1000 + 14400])).map(f => ({ ...f, t: new Date(f.match_date).getTime() }));
        const links = matchAll(games, fx, learnLeagues(games, fx)).links.filter(x => x.kind !== 'slab' && LAM.has(x.f.fixture_id) && over.has(x.e.slug) && !saved.has(x.f.fixture_id));
        c.links = links.length;
        const queue = links.map(x => ({ ...LAM.get(x.f.fixture_id), ...over.get(x.e.slug), slug: x.e.slug, lg: x.f.league_id }));
        await Promise.all([1, 2].map(async () => { for (let m; (m = queue.shift());) { const t = await tradesOf(m); saved.add(m.id); if (t.b.length) c.ok++; appendFileSync(F, JSON.stringify({ id: m.id, lg: m.lg, ko: m.ko, g: m.g, l: m.l, end: m.end, slug: m.slug, ...t }) + '\n'); } }));
      }
      appendFileSync(D, day(d) + '\n'); done++;
      const s = sum[day(d).slice(0, 7)] ||= { zile: 0, meciuri: 0, over05: 0, folosite: 0 }; s.zile++; s.meciuri += c.games; s.over05 += c.over; s.folosite += c.ok;
      if (done <= 3 || done % 15 === 0) say(`${done} zile gata, raman ${todo.length} | ${day(d)}: ${c.games} meciuri la Polymarket, ${c.over} cu Over 0.5, ${c.ok} cu preturi si lambda | ${asked} cereri, ${Math.round((Date.now() - T0) / 60000)} min`);
    } catch (e) { const n = (again.get(d) || 0) + 1; again.set(d, n); if (n < 3) todo.unshift(d); say(`${day(d)}: ${e.message}${n < 3 ? ', o reiau la sfarsit' : ', SARITA'}`); }
  };
  await Promise.all([work(), work(), work()]);
  for (const [k, s] of Object.entries(sum).sort()) say(k + ' ' + JSON.stringify(s));
  say('ADUNAT');
}

// ---------------------------------------------------------------- raport
if (MODE === 'raport') {
  const SELL = 0.997, STAKE = 10, A = 5, B = 45, pad = (v, n) => String(v).padStart(n), pc = v => (100 * v).toFixed(1), med = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
  const STEPS = [[0, 2, 'sub 2,0'], [2, 2.5, '2,0-2,5'], [2.5, 3, '2,5-3,0'], [3, 3.3, '3,0-3,3'], [3.3, 3.7, '3,3-3,7'], [3.7, 99, 'de la 3,7']], at = l => STEPS.findIndex(([a, b]) => l >= a && l < b);
  const HIS = [.55, .65, .85, .91, .93, .95], START = [.70, .70, .70, .92, .94, .96];
  const ex = JSON.parse(readFileSync(new URL('../public/over05_exclusions.json', import.meta.url), 'utf8')), bad = new Set([...(ex.cups || []), ...(ex.risk_leagues || [])].map(x => Number(x?.id ?? x)));
  const M = readFileSync(DIR + '/meciuri.jsonl', 'utf8').trim().split('\n').map(x => JSON.parse(x)).filter((seen => m => !seen.has(m.id) && seen.add(m.id))(new Set())).sort((a, b) => a.ko - b.ko), ids = M.map(m => m.id);
  const events = async list => { const out = new Map(); for (let i = 0; i < list.length; i += 2000) for (const r of await q(`SELECT fixture_id::int AS id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail, '') NOT ILIKE '%miss%')::int AS goal,
      min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%red%' OR detail ILIKE 'second yellow%'))::int AS red FROM match_events WHERE fixture_id = ANY($1::int[]) GROUP BY 1`, [list.slice(i, i + 2000)])) out.set(r.id, r); return out; };
  const ev = await events([...LAM.keys()]), clock = new Map(), lag = [];
  for (let i = 0; i < ids.length; i += 200) for (const r of await q(`SELECT fixture_id::int AS id, elapsed::int AS e, min(extract(epoch FROM recorded_at))::float8 AS t FROM live_stats
      WHERE fixture_id = ANY($1::int[]) AND elapsed BETWEEN 1 AND 90 GROUP BY 1, 2`, [ids.slice(i, i + 200)])) { const s = r.t - LAM.get(r.id).ko; if (s > -300 && s < 9000) (clock.get(r.id) || clock.set(r.id, new Map()).get(r.id)).set(r.e, s); }
  const good = [...clock.values()].filter(c => c.size >= 40), usual = k => med(good.map(c => c.get(k)).filter(x => x != null)), U = new Map(); for (let k = 1; k <= 90; k++) U.set(k, usual(k) ?? (k > 45 ? k * 60 + 1080 : k * 60 + 90));
  const secOf = (m, k) => { const c = clock.get(m.id); if (c?.size >= 40) for (let d = 0; d <= 2; d++) if (c.has(k - d)) return c.get(k - d) + 60 * d; return U.get(k); };
  const drop = { taiate: 0, 'alt rezultat la Polymarket': 0 }, OK = [];
  for (const m of M) {
    if (m.cut) { drop.taiate++; continue; }
    m.win = m.g > 0;
    if (m.end != null && (m.end === 0 || m.end === 1) && (m.end === 1) !== m.win) { drop['alt rezultat la Polymarket']++; continue; }
    const e = ev.get(m.id); m.red = e?.red ?? Infinity; m.goalMin = m.win ? e?.goal ?? null : null; m.step = at(m.l);
    m.sec = m.goalMin != null ? secOf(m, Math.min(90, Math.max(1, m.goalMin))) : null;
    if (m.sec != null && m.jump != null && m.goalMin <= 85) lag.push((m.jump - m.sec) / 60);
    OK.push(m);
  }
  const LAG = 60 * (med(lag) ?? 1);
  // Golul = cand sare pretul, dar cel mult la ora lui din meci plus intarzierea obisnuita. Un meci castigat fara ora golului RAMANE:
  // daca pretul n-a sarit niciodata peste 97c, toate tranzactiile lui sunt dinainte de gol. (Prima varianta il scotea, si scotea doar castigatori.)
  // marja = cate secunde inainte de gol nu mai cumparam: 0 = cinstit, 60 = aspru. Pretul vine doar din minutele deja incheiate.
  const build = gap => OK.map(m0 => { const m = { ...m0 }, b = new Map(m.b.map(x => [x[0], x]));
    const goal = m.win ? Math.min(m.jump ?? Infinity, m.sec != null ? m.sec + LAG : Infinity) : Infinity;
    m.goalS = m.win ? (goal < Infinity ? goal : ((m.b.at(-1)?.[0] ?? 90) + 1) * 60) : secOf(m, 90) + 420; m.path = [];
    for (let k = A; k <= 75; k++) { const t = secOf(m, k); if (t >= goal - gap || m.red <= k) break;
      const c = Math.floor(t / 60) - 1, near = [c, c - 1].map(x => b.get(x)).filter(Boolean); if (!near.length) continue;
      const p = near[0][1]; if (p >= 0.05 && p < 0.97) m.path.push({ k, s: t, p }); }
    return m; });
  const bet = (p, win) => (win ? SELL : 0) / (p + 0.05 * p * (1 - p)) - 1, need = p => (p + 0.05 * p * (1 - p)) / SELL;
  const run = (list, lim, a = A, b = B, slip = 0) => { const o = []; for (const m of list) { const x = m.path.find(s => s.k >= a && s.k <= b && s.p + slip <= lim(m) + 1e-9); if (x) o.push({ m, p: x.p + slip, k: x.k, r: bet(x.p + slip, m.win), win: m.win }); } return o; };
  const tot = o => STAKE * o.reduce((s, x) => s + x.r, 0), se = o => { const n = o.length, c = tot(o) / STAKE / (n || 1); return n > 1 ? STAKE * Math.sqrt(o.reduce((s, x) => s + (x.r - c) ** 2, 0) / (n - 1) * n) : 0; };
  const W0 = build(0).filter(m => !bad.has(Number(m.lg))), W60 = build(60).filter(m => !bad.has(Number(m.lg))), cutAt = W0[Math.floor(W0.length * .6)]?.ko ?? 0;
  const old = l => l.filter(m => m.ko < cutAt), neu = l => l.filter(m => m.ko >= cutAt), by = a => m => a[m.step], show = a => a.map(x => x ? Math.round(100 * x) : '-').join('/'), $ = o => pad(tot(o).toFixed(0), 6);
  console.log(`SIMULARE PE UN AN, varianta reparata | ${day(M[0].ko)} -> ${day(M.at(-1).ko)} | vandut la ${pc(SELL)}c, comision inclus, ${STAKE}$ pe pariu, minutele ${A}-${B}`);
  console.log(`meciuri ${M.length} | scoase: ${Object.entries(drop).map(([a, b]) => a + ' ' + b).join(', ')} | fara cupe si risc ${W0.length}, 0-0: ${W0.filter(m => !m.win).length} | cu pret in ${A}-${B}: ${W0.filter(m => m.path.some(x => x.k <= B)).length} | parte veche pana la ${day(cutAt)}`);
  console.log('cinstit = cumpara pana la gol; aspru = nu cumpara in ultimul minut dinainte de gol. Adevarul e intre ele.\n');
  const H = ''.padEnd(22) + 'pariuri pierdute castig% nevoie%  cinstit$ (marja)  aspru$ | vechi$  nou$';
  const row = (name, f) => { const o = f(W0), n = o.length; if (n < 5) return console.log(name.padEnd(22) + pad(n, 7) + '  prea putine');
    console.log(name.padEnd(22) + pad(n, 7) + pad(o.filter(x => !x.win).length, 9) + pad(pc(o.filter(x => x.win).length / n), 8) + pad(pc(o.reduce((a, x) => a + need(x.p), 0) / n), 8) + pad(tot(o).toFixed(0), 10) + pad('(' + (1.96 * se(o)).toFixed(0) + ')', 8) + pad(tot(f(W60)).toFixed(0), 8) + ' |' + $(f(old(W0))) + $(f(neu(W0)))); };
  const bots = (list, lim, n = 3, a = A, b = B) => { const slots = new Map(), free = Array(n).fill(0), used = new Set(), o = [];
    for (const m of list) for (const s of m.path) if (s.k >= a && s.k <= b && s.p <= lim(m, s) + 1e-9) { const x = Math.floor((m.ko + s.s) / 60); (slots.get(x) || slots.set(x, []).get(x)).push({ m, s }); }
    for (const x of [...slots.keys()].sort((p, r) => p - r)) { const c = slots.get(x).filter(y => !used.has(y.m.id)).sort((p, r) => Math.round(r.m.l * 10) - Math.round(p.m.l * 10) || p.s.k - r.s.k);
      for (let i = 0; i < n && c.length; i++) if (free[i] <= x * 60) { const y = c.shift(); used.add(y.m.id); free[i] = y.m.ko + Math.max(y.m.goalS, y.s.s) + 120; o.push({ m: y.m, p: y.s.p, r: bet(y.s.p, y.m.win), win: y.m.win }); } }
    return o; };
  console.log('1. SETARILE TALE ' + show(HIS) + '\n' + H);
  STEPS.forEach(([, , n], i) => row(n + '  ' + Math.round(100 * HIS[i]) + 'c', l => run(l.filter(m => m.step === i), by(HIS)))); row('TOATE', l => run(l, by(HIS))); row('doar lambda 3+', l => run(l.filter(m => m.l >= 3), by(HIS)));
  const GRID = [.6, .65, .7, .75, .8, .82, .84, .86, .88, .9, .91, .92, .93, .94, .95, .96], best = [];
  console.log('\n2. FIECARE TREAPTA, ALT PRET (* = al tau)\n' + H);
  STEPS.forEach(([, , n], i) => { let top = null; for (const g of GRID) { const f = l => run(l.filter(m => m.step === i), () => g), o = f(old(W0)), score = tot(o) - se(o); if (o.length >= 20 && tot(o) > 0 && (!top || score > top.score)) top = { g, score }; if (f(W0).length >= 5) row(n + '  ' + Math.round(100 * g) + 'c' + (Math.abs(g - HIS[i]) < .001 ? ' *' : ''), f); }
    best.push(top?.g ?? 0); console.log('   ales pe partea veche: ' + (top ? Math.round(100 * top.g) + 'c' : 'niciunul') + '\n'); });
  // Calibrare: pretul corect = sansa adevarata de gol la minutul acela pentru treapta aceea, invatata DOAR din meciurile de dinainte de partea noua.
  const base = []; for (const x of LAM.values()) { const e = ev.get(x.id); if (x.ko >= cutAt || bad.has(x.lg) || !e || (x.g > 0 && e.goal == null)) continue; base.push({ s: at(x.l), g: x.g > 0 ? e.goal : 999, red: e.red ?? 999 }); }
  const P = STEPS.map((_, i) => { const r = []; for (let k = 3; k <= 77; k++) { let n = 0, w = 0; for (const x of base) if (x.s === i && x.g > k && x.red > k) { n++; if (x.g < 999) w++; } r[k] = n > 30 ? w / n : 0; } return r; });
  const fair = (i, k) => { const w = (P[i][k - 2] + P[i][k - 1] + P[i][k] + P[i][k + 1] + P[i][k + 2]) / 5; let p = .99; while (p > .05 && need(p) > w) p -= .001; return p; }, F = STEPS.map((_, i) => { const r = []; for (let k = A; k <= 75; k++) r[k] = fair(i, k); return r; });
  console.log('3. PRETUL CORECT dupa lambda si minut (calibrare pe ' + base.length + ' meciuri)'); console.log('lambda'.padEnd(12) + [5, 10, 15, 20, 25, 30, 35, 40, 45].map(k => pad(k + "'", 6)).join('')); STEPS.forEach(([, , n], i) => console.log(n.padEnd(12) + [5, 10, 15, 20, 25, 30, 35, 40, 45].map(k => pad((100 * F[i][k]).toFixed(0) + 'c', 6)).join('')));
  const cal = d => (m, s) => F[m.step][s.k] - d, steps = a => m => a[m.step];
  console.log('\n4. CEI TREI BOTI, toate treptele (nou$ = meciuri pe care alegerea nu le-a vazut)\n' + H);
  const V = [['ale tale', steps(HIS)], ['de pornire', steps(START)], ['alese ' + show(best), steps(best)], ['ale tale, doar 3,3+', steps([0, 0, 0, 0, .93, .95])], ['90c la 3,3+', steps([0, 0, 0, 0, .9, .9])]];
  for (const d of [0, .01, .02, .03, .05, .07, .1]) V.push(['corect -' + Math.round(100 * d) + 'c', cal(d)]);
  for (const [n, f] of V) row(n, l => bots(l, f));
  console.log('\n   doar lambda 3+\n' + H); for (const [n, f] of V) row(n, l => bots(l.filter(m => m.l >= 3), f));
  console.log('\n   doar lambda 3,3+\n' + H); for (const [n, f] of V.filter(x => /corect|ale tale$/.test(x[0]))) row(n, l => bots(l.filter(m => m.l >= 3.3), f));
  console.log('\nGATA, nu s-a scris nimic in baza.');
}
await db.end();
