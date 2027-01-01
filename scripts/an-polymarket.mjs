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
  const drop = { taiate: 0, 'alt rezultat la Polymarket': 0, 'fara ora golului': 0 }, L = [];
  for (const m of M) {
    if (m.cut) { drop.taiate++; continue; }
    m.win = m.g > 0;
    if (m.end != null && (m.end === 0 || m.end === 1) && (m.end === 1) !== m.win) { drop['alt rezultat la Polymarket']++; continue; }
    const e = ev.get(m.id); m.red = e?.red ?? Infinity; m.goalMin = m.win ? e?.goal ?? null : null;
    const tGoal = m.goalMin != null ? secOf(m, Math.min(90, Math.max(1, m.goalMin))) - 60 : null, tJump = m.win ? m.jump : null;
    if (m.win && tGoal == null && tJump == null) { drop['fara ora golului']++; continue; }
    if (tGoal != null && tJump != null && m.goalMin <= 85) lag.push((tJump - tGoal - 60) / 60);
    m.stop = m.win ? Math.min(tGoal ?? Infinity, tJump ?? Infinity) : Infinity; m.goalS = m.win ? Math.max(tGoal ?? 0, tJump ?? 0) : secOf(m, 90) + 420;
    // La minutul k: cel mai mare pret platit in ultimele doua minute dinainte (nu cel mai bun: cel mai prost). Minutul golului nu se foloseste.
    const b = new Map(m.b.map(x => [x[0], x])); m.path = [];
    for (let k = A; k <= 75; k++) {
      const s = secOf(m, k), c = Math.floor(s / 60); if (s >= m.stop || m.red <= k || (m.goalMin != null && m.goalMin <= k)) break;
      const near = [c, c - 1].map(x => b.get(x)).filter(x => x && (x[0] + 1) * 60 <= Math.ceil(m.stop)); if (!near.length) continue;
      const p = Math.max(...near.map(x => x[1])); if (p >= 0.05 && p <= 0.985) m.path.push({ k, s, p });
    }
    m.step = at(m.l); L.push(m);
  }
  const bet = (p, win) => (win ? SELL : 0) / (p + 0.05 * p * (1 - p)) - 1, need = p => (p + 0.05 * p * (1 - p)) / SELL;
  const run = (list, lim, a = A, b = B, slip = 0) => { const o = []; for (const m of list) { const x = m.path.find(s => s.k >= a && s.k <= b && s.p + slip <= lim(m) + 1e-9); if (x) o.push({ m, p: x.p + slip, k: x.k, r: bet(x.p + slip, m.win), win: m.win }); } return o; };
  const tot = o => STAKE * o.reduce((s, x) => s + x.r, 0), se = o => { const n = o.length, c = tot(o) / STAKE / (n || 1); return n > 1 ? STAKE * Math.sqrt(o.reduce((s, x) => s + (x.r - c) ** 2, 0) / (n - 1) * n) : 0; };
  const HEAD = 'pariuri pierdute castigate%  nevoie%  pret    total$  (marja)';
  const line = (name, o) => o.length < 5 ? console.log(name.padEnd(16) + pad(o.length, 7) + '  prea putine') : console.log(name.padEnd(16) + pad(o.length, 7) + pad(o.filter(x => !x.win).length, 9) + pad(pc(o.filter(x => x.win).length / o.length), 11)
    + pad(pc(o.reduce((s, x) => s + need(x.p), 0) / o.length), 9) + pad(pc(o.reduce((s, x) => s + x.p, 0) / o.length), 6) + pad(tot(o).toFixed(0), 10) + pad('(' + (1.96 * se(o)).toFixed(0) + ')', 9));
  const title = t => console.log(`\n${t}\n${''.padEnd(16)}${HEAD}`), by = a => m => a[m.step], show = a => a.map(x => Math.round(100 * x)).join('/');
  const LIST = L.filter(m => !bad.has(Number(m.lg))), cutAt = LIST.length ? LIST[Math.floor(LIST.length * .6)].ko : 0, OLD = LIST.filter(m => m.ko < cutAt), NEW = LIST.filter(m => m.ko >= cutAt);
  console.log(`SIMULARE PE UN AN | ${M.length ? day(M[0].ko) : '-'} -> ${M.length ? day(M.at(-1).ko) : '-'} | vandut la ${pc(SELL)}c, comision inclus, ${STAKE}$ pe pariu, minutele ${A}-${B} daca nu scrie altfel`);
  console.log(`meciuri cu Over 0.5 si lambda ${M.length} | scoase: ${Object.entries(drop).map(([k, v]) => k + ' ' + v).join(', ')} | in calcul ${L.length} (0-0: ${L.filter(m => !m.win).length}), fara cupe si risc 0-0 ${LIST.length}`);
  console.log(`cu pret intre minutele ${A}-${B}: ${LIST.filter(m => m.path.some(s => s.k <= B)).length} | ora exacta a minutelor ${good.length} | proba: pretul sare la ${med(lag)?.toFixed(1) ?? '-'} min fata de minutul golului (${lag.length})`);
  const months = {}; for (const m of LIST) (months[day(m.ko).slice(0, 7)] ||= []).push(m);

  console.log('\n1. SANSA ADEVARATA DE GOL cand e inca 0-0, fara rosu (toate meciurile din an cu lambda, si cele de pe Polymarket, si celelalte) -> cel mai mare pret corect');
  const base = []; for (const x of LAM.values()) { const e = ev.get(x.id); if (bad.has(x.lg) || !e || (x.g > 0 && e.goal == null)) continue; base.push({ s: at(x.l), g: x.g > 0 ? e.goal : 999, red: e.red ?? 999 }); }
  console.log('lambda'.padEnd(12) + [5, 15, 25, 35, 45].map(k => pad("min " + k, 16)).join(''));
  const fair = STEPS.map(([, , n], i) => { const r = [5, 15, 25, 35, 45].map(k => { const o = base.filter(x => x.s === i && x.g > k && x.red > k), w = o.filter(x => x.g < 999).length / (o.length || 1); let p = .99; while (p > .05 && need(p) > w) p -= .001; return { n: o.length, w, p }; });
    console.log(n.padEnd(12) + r.map(x => pad(`${pc(x.w)}% ${(100 * x.p).toFixed(0)}c/${x.n}`, 16)).join('')); return r; });

  title(`2. SETARILE TALE ${show(HIS)} (fara cupe si risc 0-0)`);
  STEPS.forEach(([, , n], i) => line(n + ' ' + Math.round(100 * HIS[i]) + 'c', run(LIST.filter(m => m.step === i), by(HIS)))); line('TOATE', run(LIST, by(HIS))); line('doar lambda 3+', run(LIST.filter(m => m.l >= 3), by(HIS)));
  line('3+ cu pret +1c', run(LIST.filter(m => m.l >= 3), by(HIS), A, B, .01)); line('3+ si cupe, risc', run(L.filter(m => m.l >= 3), by(HIS)));
  console.log('pe luni, lambda 3+ (pariuri/pierdute/$): ' + Object.entries(months).map(([k, v]) => { const o = run(v.filter(m => m.l >= 3), by(HIS)); return `${k.slice(2)} ${o.length}/${o.filter(x => !x.win).length}/${tot(o).toFixed(0)}`; }).join(' | '));

  const GRID = [.55, .6, .65, .7, .75, .8, .84, .87, .9, .91, .92, .93, .94, .95, .96, .97];
  console.log(`\n3. FIECARE TREAPTA, ALT PRET. Ales pe partea veche (pana la ${day(cutAt)}), verificat pe partea noua, pe care nu a vazut-o`);
  const best = STEPS.map(([, , n], i) => {
    const a = OLD.filter(m => m.step === i), b = NEW.filter(m => m.step === i), all = LIST.filter(m => m.step === i);
    title(`lambda ${n}: ${all.length} meciuri, ${all.filter(m => !m.win).length} terminate 0-0   [vechi$ / nou$ la capat]`);
    let top = null;
    for (const g of GRID) { const o = run(a, () => g), score = tot(o) - se(o); if (o.length >= 20 && tot(o) > 0 && (!top || score > top.score)) top = { g, score };
      const x = run(all, () => g), log = console.log; let s = ''; console.log = t => { s = t; }; line(Math.round(100 * g) + 'c' + (Math.abs(g - HIS[i]) < .001 ? ' *' : ''), x); console.log = log; console.log(s + `   [${tot(o).toFixed(0)} / ${tot(run(b, () => g)).toFixed(0)}]`); }
    console.log(`ales pe partea veche: ${top ? Math.round(100 * top.g) + 'c' : 'niciun pret pe plus'}`); return top?.g ?? 0;
  });

  // Botii adevarati: trei, cate un pariu fiecare; liber = ia la minutul acela lambda cea mai mare care intra in pret.
  const bots = (list, lim, n = 3, a = A, b = B) => { const slots = new Map(), free = Array(n).fill(0), used = new Set(), o = [];
    for (const m of list) for (const s of m.path) if (s.k >= a && s.k <= b && s.p <= lim(m) + 1e-9) { const x = Math.floor((m.ko + s.s) / 60); (slots.get(x) || slots.set(x, []).get(x)).push({ m, s }); }
    for (const x of [...slots.keys()].sort((p, r) => p - r)) { const c = slots.get(x).filter(y => !used.has(y.m.id)).sort((p, r) => Math.round(r.m.l * 10) - Math.round(p.m.l * 10) || p.s.k - r.s.k);
      for (let i = 0; i < n && c.length; i++) if (free[i] <= x * 60) { const y = c.shift(); if (used.has(y.m.id)) { i--; continue; } used.add(y.m.id); free[i] = y.m.ko + Math.max(y.m.goalS, y.s.s) + 120; o.push({ m: y.m, p: y.s.p, r: bet(y.s.p, y.m.win), win: y.m.win }); } }
    return o; };
  const V = [['ale tale', HIS], ['de pornire', START], ['alese pe vechi', best]], L3 = LIST.filter(m => m.l >= 3), two = f => `   [vechi ${tot(f(OLD)).toFixed(0)} / nou ${tot(f(NEW)).toFixed(0)}]`;
  console.log(`\n4. CEI TREI BOTI, toate treptele | alese pe vechi = ${show(best)}`); console.log(''.padEnd(16) + HEAD);
  for (const [n, v] of V) { line(n, bots(LIST, by(v))); console.log(two(l => bots(l, by(v)))); }
  title('   la fel, doar lambda 3+'); for (const [n, v] of V) { line(n, bots(L3, by(v))); console.log(two(l => bots(l.filter(m => m.l >= 3), by(v)))); }
  title('5. MINUTELE, treptele tale, doar lambda 3+, trei boti'); for (const [a, b] of [[5, 45], [10, 45], [15, 45], [25, 45], [5, 25], [5, 60], [15, 60], [5, 75], [46, 75]]) { line(a + '-' + b, bots(L3, by(HIS), 3, a, b)); console.log(two(l => bots(l.filter(m => m.l >= 3), by(HIS), 3, a, b))); }
  console.log('\ncastigate% peste nevoie% = pe plus. marja = cat poate fi doar noroc (95%). GATA, nu s-a scris nimic in baza.');
}
await db.end();
