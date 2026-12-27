// λ DINAMIC la bot, pe TRANZACȚII REALE Polymarket (Over 0.5): λ dinamic = λ v2 × partea din goluri rămasă la minutul acela.
// (1) regula „cumpără doar dacă șansa bate prețul”: câte cumpărări oprește, câte 0-0 evită; (2) alegerea între meciuri: λ fix / λ dinamic / avantaj;
// (3) botul jucat pe rând, un pariu o dată. DOAR citește. Nu atinge botul. Usage: node scripts/measure-lambda-dinamic.mjs [/cale/.env]
import fs from 'fs';
import readline from 'readline';
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p), CACHE = '/tmp/pm-trades.jsonl';
const M = (await q(`SELECT l.fixture_id AS id, l.slug, h.league_id AS lg, h.match_date AS d, h.home_goals AS hg, h.away_goals AS ag, v.lambda_home AS lh, v.lambda_away AS la
    FROM polymarket_links l JOIN fixtures_history h ON h.fixture_id = l.fixture_id JOIN lambda_v2 v ON v.fixture_id = l.fixture_id
    WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL ORDER BY h.match_date, l.fixture_id`)).rows
  .map(r => ({ id: Number(r.id), lg: Number(r.lg), slug: r.slug, t: Date.parse(r.d) / 1000, y: Number(r.hg) + Number(r.ag) > 0 ? 1 : 0, l: Number(r.lh) + Number(r.la), red: 999 }));
// CUPELE ies din test: la 0-0 după 90 de minute se merge la prelungiri (AET/PEN), deci tocmai pariurile pierdute lipsesc dintre meciurile „FT”
const CUPS = new Set(); try { for (const x of JSON.parse(fs.readFileSync(new URL('../public/over05_exclusions.json', import.meta.url), 'utf8')).cups) CUPS.add(Number(x)); } catch { /* fără lista de cupe rămâne regula de mai jos */ }
(await q(`SELECT league_id AS l FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)`)).rows.forEach(r => CUPS.add(Number(r.l)));
{ const n = M.length; for (let i = M.length - 1; i >= 0; i--) if (CUPS.has(M[i].lg)) M.splice(i, 1); console.log(`Scoase meciurile din cupe: ${n - M.length} din ${n}`); }
const byId = new Map(M.map(m => [m.id, m]));
(await q(`SELECT e.fixture_id AS id, min(e.elapsed) AS m FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%') GROUP BY 1`)).rows.forEach(r => { const m = byId.get(Number(r.id)); if (m) m.red = Number(r.m); });
// Minutul primului gol, din evenimente. (Doar după preț nu e bine: 97c la începutul unui meci cu λ mare părea gol și scotea din test numai meciuri câștigate.)
(await q(`SELECT e.fixture_id AS id, min(e.elapsed) AS m FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%miss%' AND e.elapsed IS NOT NULL GROUP BY 1`)).rows.forEach(r => { const m = byId.get(Number(r.id)); if (m) m.gm = Number(r.m); });
const hist = createHistory(), START = Date.parse('2026-12-01T00:00:00Z');
await eachMatch(q, (r, tl) => { if (Date.parse(r.match_date) < START) hist.add(r.h, r.a, tl); });
await db.end();
const REST = hist.rest(), rest = m => m < 1 ? 1 : REST[Math.min(m, 89) - 1] / 100;

const sleep = ms => new Promise(r => setTimeout(r, ms)), parse = v => typeof v === 'string' ? JSON.parse(v) : v;
async function j(u) {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(u, { signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (r && r.ok) return r.json().catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return null;
    await sleep(Math.min(30, Number(r?.headers.get('retry-after')) || 2 ** i) * 1000);
  }
  return undefined;
}
async function load(m) {
  const ev = await j(`https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(m.slug + '-more-markets')}`); if (ev === undefined) return null;
  const mk = (ev?.[0]?.markets || []).find(x => { const s = /(.*?)O\/U\s+0\.5\s*$/i.exec(String(x.question || x.groupItemTitle || '')); return s && !/half|1st|2nd|first|second|\b[12]h\b/i.test(s[1]) && (!s[1].replace(/[:\-–\s]+$/, '') || /\bvs\.?\b/i.test(s[1])); });
  if (!mk?.conditionId) return { id: m.id, tr: null };
  const ids = parse(mk.clobTokenIds) || [], over = String(ids[(parse(mk.outcomes) || []).findIndex(o => /over/i.test(o))]), tr = [];
  let cur = '', more = true;
  for (let k = 0; k < 15 && more; k++) {
    const h = await j(`https://data-api.polymarket.com/v2/trades?condition=${mk.conditionId}&taker_only=true&limit=1000${cur ? '&cursor=' + encodeURIComponent(cur) : ''}`);
    if (h == null) return null;
    // Totul văzut din partea Over: B = cineva a cumpărat Over (sau a vândut Under), S = cineva a vândut Over (sau a cumpărat Under)
    for (const x of h.data || []) { const o = String(x.token_id) === over, t = Math.round(Number(x.timestamp) - m.t); if (t > -3600 && t < 7800) tr.push([t, Math.round((o ? x.price : 1 - x.price) * 1000), Math.round(x.size * 10) / 10, (x.side === 'BUY') === o ? 1 : 0]); }
    cur = h.pagination?.next_cursor || ''; more = !!h.pagination?.has_more && !!cur;
  }
  return { id: m.id, fin: Number((parse(mk.outcomePrices) || [])[ids.indexOf(over)]), cut: more, tr: tr.sort((a, b) => a[0] - b[0]) };
}
const D = new Map();
if (fs.existsSync(CACHE)) for await (const l of readline.createInterface({ input: fs.createReadStream(CACHE) })) { try { const o = JSON.parse(l); if (byId.has(o.id)) D.set(o.id, o); } catch { /* rând neterminat */ } }
const todo = M.filter(m => !D.has(m.id)), nTodo = todo.length, t0 = Date.now(); let done = 0, bad = 0;
console.log(`Meciuri: ${M.length}. De descarcat: ${nTodo}`);
await Promise.all(Array.from({ length: 6 }, async () => { while (todo.length) { const m = todo.shift(), o = await load(m); if (o) { D.set(m.id, o); fs.appendFileSync(CACHE, JSON.stringify(o) + '\n'); } else bad++; if (++done % 200 === 0) console.log(`  ${done} din ${nTodo}, ${Math.round((Date.now() - t0) / 60000)} min`); } }));
if (bad) console.log('Nedescarcate (le ia la urmatoarea rulare):', bad);

// Minutul din ceas (ca în celelalte teste). Golul = prima tranzacție la 97c sau mai sus.
const minute = s => { const r = s / 60 - 2; return r < 0 ? -1 : r <= 47 ? Math.min(45, Math.floor(r)) : r <= 64 ? 45 : Math.floor(r - 19); };
const med = v => v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0, FEE = p => .05 * p * (1 - p);
const S = []; let skip = 0, noEv = 0;
for (const m of M) {
  const o = D.get(m.id); if (!o?.tr?.length || o.cut || (o.fin > .98 || o.fin < .02) && Math.round(o.fin) !== m.y) { skip++; continue; }
  if (m.y && !(m.gm >= 0)) { noEv++; continue; }
  const T = o.tr.map(([t, p, z, b]) => ({ t, p: p / 1000, z, b, mn: minute(t), f: 1 - Math.exp(-m.l * rest(minute(t))) }));
  // Clipa golului: prima tranzacție la 97c sau mai sus din jurul minutului scris; altfel ora din ceas a acelui minut
  const clock = (m.gm <= 45 ? m.gm + 2 : m.gm + 19) * 60, near = m.y ? T.find(x => x.p >= .97 && x.t >= clock - 180 && x.t <= clock + 240) : null;
  S.push({ m, T, goal: !m.y ? 1e9 : near ? near.t : clock - 60 });
}
const cutT = M[Math.floor(M.length * .6)]?.t ?? 0, late = b => b.s.m.t >= cutT;
// Cu 90 de secunde înainte de gol nu cumpărăm în test: acolo „prețul bun” e al celor care au văzut deja golul
const open = (s, x) => x.mn >= 0 && x.mn < 60 && x.mn < s.m.red - 1 && x.t < s.goal - 90;

const LMIN = 2.9, MAXM = 50, B = S.filter(s => s.m.l >= LMIN), pad = (v, n) => String(v).padStart(n), one = (v, n = 6) => pad((100 * v).toFixed(1), n);
// Ocazie = cineva a VÂNDUT Over la prețul limită sau sub el, cât timp botul are voie: atunci s-ar fi umplut ordinul lui în așteptare (fără comision).
// Mod aspru: în plus, nimic în cele 90 de secunde dinainte de gol. Aruncă și pariuri câștigătoare corecte, deci arată mai rău decât realitatea.
const live = (s, x, hard) => x.mn >= 0 && x.mn < MAXM && x.mn < s.m.red - 1 && x.t < s.goal - (hard ? 90 : 0);
const occ = (s, P, hard) => s.T.filter(x => !x.b && live(s, x, hard) && x.p <= P + .004 && x.p >= .5).map(x => ({ s, x, c: x.p, at: s.m.t + x.t, dyn: s.m.l * rest(x.mn), adv: x.f - x.p / .99, g: (s.m.y ? .99 : 0) - x.p }));
let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
function ci(items, f) { const by = new Map(); for (const i of items) { const k = i.day; if (!by.has(k)) by.set(k, []); by.get(k).push(i); } const D = [...by.values()], r = []; for (let b = 0; b < 1000; b++) { const w = []; for (let i = 0; i < D.length; i++) w.push(...D[Math.floor(rnd() * D.length)]); r.push(f(w)); } r.sort((a, z) => a - z); return [r[25], r[974]]; }
const mean = (v, f) => v.length ? v.reduce((a, x) => a + f(x), 0) / v.length : 0, zz = v => mean(v, b => 1 - b.s.m.y), day = b => Math.floor(b.at / 86400), gg = v => mean(v, b => b.g);
const sgn = v => (v >= 0 ? '+' : '') + (100 * v).toFixed(1);
console.log(`\nMeciuri fara cupe cu tranzactii: ${S.length}; cu λ peste ${LMIN}: ${B.length}, 0-0 la final ${one(mean(B, s => 1 - s.m.y), 0)}%. Scoase, fara minutul golului: ${noEv}. Din ${new Date(S[0].m.t * 1000).toISOString().slice(0, 10)}. Minutul maxim ${MAXM}.`);

console.log(`\n=== 1. REGULA „SANSA BATE PRETUL” (λ peste ${LMIN}, primul pret bun pe fiecare meci; c = centi pe share) ===\npret     fara regula: pariuri  0-0%  castig c [95%]      | cu regula: pariuri  0-0%  castig c [95%]       | oprite: 0-0 / bune   prima parte, a doua (cu regula)`);
const PS = [.84, .86, .88, .9, .92, .94];
for (const hard of [false, true]) { console.log(hard ? '-- varianta aspra (nimic in 90 s inainte de gol; arata mai rau decat realitatea)' : '-- varianta normala'); for (const P of PS) {
  const a = [], z = [], st = [];
  for (const s of B) { const o = occ(s, P, hard); if (!o.length) continue; const n = o[0], r = o.find(b => b.adv >= 0); n.day = day(n); a.push(n); if (r) { r.day = day(r); z.push(r); } else st.push(n); }
  const f = v => { const [l, h] = ci(v, gg); return `${pad(v.length, 7)} ${one(zz(v))} ${pad(sgn(gg(v)), 7)} [${sgn(l)}..${sgn(h)}]`.padEnd(42); }, e = z.filter(b => b.s.m.t < cutT), l = z.filter(b => b.s.m.t >= cutT);
  console.log(`${Math.round(P * 100)}c  ${f(a)}| ${f(z)}| ${st.filter(b => !b.s.m.y).length} / ${st.filter(b => b.s.m.y).length}`.padEnd(108) + `${sgn(gg(e))} (${e.length}), ${sgn(gg(l))} (${l.length})`);
} }

console.log(`\n=== λ DINAMIC SPUNE ADEVARUL? (toate meciurile cu tranzactii, la prima tranzactie din fiecare 10 minute) ===\nλ dinamic    citiri   sansa spusa   gol real   pret mediu`);
const R = []; for (const s of S) { const seen = new Set(); for (const x of s.T) { if (!live(s, x) || x.p < .5) continue; const k = Math.floor(x.mn / 10); if (seen.has(k)) continue; seen.add(k); R.push({ d: s.m.l * rest(x.mn), f: x.f, y: s.m.y, p: x.p }); } }
for (const [a, z] of [[0, 1.5], [1.5, 2], [2, 2.4], [2.4, 2.8], [2.8, 3.2], [3.2, 9]]) { const v = R.filter(r => r.d >= a && r.d < z); if (v.length) console.log(`${a.toFixed(1)}-${z === 9 ? 'sus' : z.toFixed(1)}`.padEnd(10) + pad(v.length, 9) + one(mean(v, r => r.f), 13) + '%' + one(mean(v, r => r.y), 10) + '%' + one(mean(v, r => r.p), 11) + 'c'); }

const RULES = [['λ fix (ca acum)', b => b.s.m.l], ['λ dinamic', b => b.dyn], ['avantaj fata de pret', b => b.adv]];
console.log(`\n=== 2. ALEGEREA, cand in aceleasi 10 minute sunt cel putin 2 meciuri la pret bun (λ peste ${LMIN}) ===`);
for (const P of [.88, .9, .92]) for (const rule of [0, 1]) {
  const W = new Map(); for (const s of B) for (const b of occ(s, P)) { if (rule && b.adv < 0) continue; const k = Math.floor(b.at / 600); if (!W.has(k)) W.set(k, new Map()); if (!W.get(k).has(s.m.id)) W.get(k).set(s.m.id, b); }
  const G = [...W.values()].map(m => [...m.values()]).filter(v => v.length >= 2); if (G.length < 15) { console.log(`${Math.round(P * 100)}c ${rule ? 'cu regula' : 'fara regula'}: prea putine momente (${G.length})`); continue; }
  const best = (v, f) => v.reduce((a, b) => f(b) > f(a) ? b : a), I = G.map(v => ({ day: day(v[0]), v, p: RULES.map(r => best(v, r[1])) }));
  console.log(`-- ${Math.round(P * 100)}c ${rule ? 'cu regula' : 'fara regula'}: ${G.length} momente, in medie ${mean(G, v => v.length).toFixed(1)} meciuri; la intamplare 0-0 ${one(mean(G, zz), 0)}%, ${sgn(mean(G, gg))}c`);
  RULES.forEach(([nm], k) => { const d = ci(I, w => mean(w, i => i.p[0].s.m.y - i.p[k].s.m.y)); console.log(`   ${nm.padEnd(22)} 0-0 ${one(mean(I, i => 1 - i.p[k].s.m.y), 5)}%  castig ${pad(sgn(mean(I, i => i.p[k].g)), 6)}c  minut mediu ${mean(I, i => i.p[k].x.mn).toFixed(0)}` + (k ? `  (0-0 fata de λ fix: ${sgn(d[0])}..${sgn(d[1])})` : '')); });
}

console.log(`\n=== 3. BOTUL JUCAT PE RAND, un pariu o data, aceeasi suma la fiecare (λ peste ${LMIN}, minut ${MAXM}) ===\npret  alegere                 regula   pariuri   0-0   0-0%   castig c/share [95%]     100$ cu tot soldul`);
for (const P of [.88, .9, .92]) for (const rule of [0, 1]) for (const [nm, f] of RULES) {
  const all = B.flatMap(s => occ(s, P)).filter(b => !rule || b.adv >= 0).sort((a, b) => a.at - b.at), out = []; let free = 0, i = 0;
  while (i < all.length) { if (all[i].at < free) { i++; continue; } const t = all[i].at; let b = all[i]; for (let j = i; j < all.length && all[j].at < t + 120; j++) if (f(all[j]) > f(b)) b = all[j]; b = { ...b, day: day(b) }; out.push(b); free = b.s.m.t + (b.s.goal < 1e9 ? b.s.goal : 7200); if (free <= b.at) free = b.at + 60; }
  const n = out.length, first = out.findIndex(b => !b.s.m.y), [l, h] = n ? ci(out, gg) : [0, 0]; let k = 100; for (const b of out.slice(0, first < 0 ? n : first)) k *= .99 / b.c;
  console.log(`${Math.round(P * 100)}c   ${nm.padEnd(22)}  ${rule ? 'da' : 'nu'}  ${pad(n, 9)} ${pad(out.filter(b => !b.s.m.y).length, 6)} ${one(zz(out))}   ${pad(sgn(gg(out)), 6)} [${sgn(l)}..${sgn(h)}]`.padEnd(92) + (first < 0 ? `${k.toFixed(0)}$ dupa ${n}, niciun 0-0` : `${k.toFixed(0)}$ dupa ${first}, apoi 0$`));
}
