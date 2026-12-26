// Proba finală pentru Over 0.5: aceleași reguli, dar numai pe TRANZACȚII REALE Polymarket (preț, sumă, secundă). Un pariu intră doar dacă
// cineva chiar a cumpărat / vândut atunci la acel preț. DOAR citește. Nu atinge botul. Usage: node scripts/explore-over05-trades.mjs [/cale/.env]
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
const S = []; let skip = 0;
for (const m of M) {
  const o = D.get(m.id); if (!o?.tr?.length || o.cut || (o.fin > .98 || o.fin < .02) && Math.round(o.fin) !== m.y) { skip++; continue; }
  // golul: 97c sau mai sus în timpul meciului, confirmat (următoarea tranzacție tot sus); altfel e doar un preț mare la start
  const T = o.tr.map(([t, p, z, b]) => ({ t, p: p / 1000, z, b, mn: minute(t), f: 1 - Math.exp(-m.l * rest(minute(t))) }));
  const gi = m.y ? T.findIndex((x, i) => x.mn >= 0 && x.p >= .97 && (!T[i + 1] || T[i + 1].p >= .96)) : -1;
  S.push({ m, T, goal: gi < 0 ? 1e9 : T[gi].t });
}
const cutT = M[Math.floor(M.length * .6)]?.t ?? 0, late = b => b.s.m.t >= cutT;
// Cu 90 de secunde înainte de gol nu cumpărăm în test: acolo „prețul bun” e al celor care au văzut deja golul
const open = (s, x) => x.mn >= 0 && x.mn < 60 && x.mn < s.m.red - 1 && x.t < s.goal - 90;
const act = S.map(s => s.T.filter(x => open(s, x))), cash = act.map(v => v.reduce((a, x) => a + x.p * x.z, 0));
console.log(`\nMeciuri cu tranzactii: ${S.length} (fara: ${skip}). La 0-0, minutele 0-59: tranzactii pe meci (median) ${med(act.map(v => v.length))}, bani pe meci (median) ${med(cash).toFixed(0)}$, meciuri cu peste 100$: ${cash.filter(x => x > 100).length}, fara nicio tranzactie: ${act.filter(v => !v.length).length}`);

const pad = (v, n) => String(v).padStart(n);
const st = v => { const n = v.length; if (!n) return { n, a: 0, e: 9 }; const a = v.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / Math.max(1, n - 1)); return { n, a, e: n > 1 ? 1.96 * sd / Math.sqrt(n) : 9 }; };
const c = s => s.n ? pad(s.n, 4) + pad((100 * s.a).toFixed(1), 7) + ' ±' + (s.e > 1 ? '?' : (100 * s.e).toFixed(1)).padEnd(5) : pad(0, 4) + '     -       ';
// Ieșirea la minutul tm: prima vânzare reală din următoarele 10 minute; dacă nu e niciuna, ultimul preț minus 3c
function out(b, tm) {
  if (!tm) return { g: (b.s.m.y ? .99 : 0) - b.P - b.fee, t: b.s.goal < 1e9 ? b.s.goal : 7200 };
  if (b.s.goal < 1e9 && minute(b.s.goal) < tm) return { g: .99 - b.P - b.fee, t: b.s.goal };
  const T = b.s.T, i = T.findIndex(x => x.mn >= tm), r = T.find(x => x.mn >= tm && x.mn < tm + 10 && !x.b), last = T.filter(x => x.t > b.x.t && x.mn < tm).pop() || b.x;
  const p = r ? r.p : Math.max(.01, last.p - .03); return { g: (p >= .97 ? .99 : p - FEE(p)) - b.P - b.fee, t: r ? r.t : i >= 0 ? T[i].t : 5400 };
}
function bank(v, tm, sh) { let k = 100, fr = 0, n = 0; for (const b of [...v].sort((a, z) => a.s.m.t + a.x.t - z.s.m.t - z.x.t)) { if (b.s.m.t + b.x.t < fr) continue; const e = out(b, tm); k *= 1 + sh * e.g / b.P; n++; fr = b.s.m.t + e.t; if (k < 1) return `0$ (dupa ${n})`; } return `${k.toFixed(0)}$ (${n})`; }
function row(nm, v) { const a = v.filter(b => !late(b)), z = v.filter(late), g = (w, t) => c(st(w.map(b => out(b, t).g))); console.log(nm.padEnd(30) + g(a, 0) + '|' + g(z, 0) + '||' + g(a, 60) + '|' + g(z, 60) + pad((100 * v.filter(b => b.s.m.y).length / Math.max(1, v.length)).toFixed(1), 7) + '%' + pad((100 * v.reduce((s, b) => s + b.P, 0) / Math.max(1, v.length)).toFixed(0) + 'c', 6) + pad(med(v.map(b => b.usd)).toFixed(0) + '$', 7)); }
const HEAD = '                              pana la capat: prima | nevazuta      || vinde la min 60: prima | nevazuta      gol %   pret  bani';

// A. Cumpărare imediată: doar la prețuri la care cineva chiar a cumpărat Over, cu comision
function buy(ok, a = .7, z = .955) { const v = []; for (const s of S) { const x = s.T.find(x => open(s, x) && x.b && x.p >= a && x.p <= z && ok(x, (x.p + FEE(x.p)) / .99)); if (x) v.push({ s, x, P: x.p, fee: FEE(x.p), usd: x.p * x.z }); } return v; }
console.log('\n=== A. CUMPARARE IMEDIATA la preturi reale 70-95c, cu comision (c/share) ===\n' + HEAD);
row('fara verificare', buy(() => true)); for (const e of [0, 1, 2, 3, 5, 8]) row(`formula +${e}`, buy((x, n) => x.f >= n + e / 100));
for (const [a, z] of [[0, 5], [5, 15], [15, 30], [30, 60]]) row(`  formula +3, min ${a}-${z - 1}`, buy((x, n) => x.mn >= a && x.mn < z && x.f >= n + .03));
for (const [a, z] of [[.7, .8], [.8, .85], [.85, .9], [.9, .955]]) row(`  formula +2, pret ${Math.round(a * 100)}-${Math.floor(z * 100 - .1)}c`, buy((x, n) => x.f >= n + .02, a, z - .0005));
// B. Ordin în așteptare la P (ca botul): se umple doar când cineva chiar vinde; „sigur” = a vândut și sub P, deci ordinul nostru era deja luat
function wait(P, ok, sure) { const v = []; for (const s of S) { let above = false; for (const x of s.T) { if (x.p > P + .004) { above = true; continue; } if (x.mn < 0) continue; if (!open(s, x)) break; if (!above) break; if (x.b || x.p > P - (sure ? .006 : -.004)) continue; if (ok(x, P / .99)) v.push({ s, x, P, fee: 0, usd: P * x.z }); break; } } return v; }
for (const sure of [false, true]) { console.log(`\n=== B. ORDIN IN ASTEPTARE LA P, fara comision; ${sure ? 'umplere SIGURA (s-a vandut si sub P)' : 'umplere cand cineva a vandut la P sau sub'} ===\n` + HEAD); for (const P of [.85, .88, .9, .92, .94]) { row(`${Math.round(P * 100)}c ca acum`, wait(P, () => true, sure)); row(`${Math.round(P * 100)}c formula`, wait(P, (x, n) => x.f >= n, sure)); } }
console.log('\n=== C. 100$ jucati pe rand, un pariu o data (in paranteza nr. de pariuri; prima parte | nevazuta) ===\n                              tot soldul, pana la capat     tot soldul, iesire min 60     jumatate, iesire min 60      un sfert, iesire min 60');
for (const [n, v] of [['A formula +2', buy((x, n) => x.f >= n + .02)], ['A formula +3', buy((x, n) => x.f >= n + .03)], ['A formula +5', buy((x, n) => x.f >= n + .05)], ['B 90c ca acum', wait(.9, () => true)], ['B 90c formula', wait(.9, (x, n) => x.f >= n)], ['B 92c formula', wait(.92, (x, n) => x.f >= n)]]) { const a = v.filter(b => !late(b)), z = v.filter(late); console.log(n.padEnd(28) + [[0, 1], [60, 1], [60, .5], [60, .25]].map(([t, h]) => pad(bank(a, t, h), 14) + ' |' + pad(bank(z, t, h), 13)).join(' ')); }

// D–F. Cea mai bună setare: preț de cumpărare × până la ce minut × λ minim trimis de scanner × verificarea formulei × ieșire la minutul 60
const PR = [.8, .82, .84, .86, .88, .9, .92, .94], MN = [15, 30, 45, 60], LA = [0, 2.5, 2.7, 2.9, 3.1, 3.3], G = [];
const zile = Math.max(1, (S.at(-1).m.t - S[0].m.t) / 86400), gs = (v, t) => st(v.map(b => out(b, t).g));
for (const P of PR) { const all = wait(P, () => true), ns = all.map(b => ({ b, ok: b.x.f >= P / .99, a: out(b, 0).g, z: out(b, 60).g }));
  for (const mn of MN) for (const la of LA) for (const fo of [0, 1]) for (const ex of [0, 60]) { const v = ns.filter(x => x.b.x.mn < mn && x.b.s.m.l >= la && (!fo || x.ok)), g = w => st(w.map(x => ex ? x.z : x.a)); G.push({ P, mn, la, fo, ex, n: v.length, gol: v.filter(x => x.b.s.m.y).length, f: g(v.filter(x => !late(x.b))), u: g(v.filter(x => late(x.b))), all: g(v) }); } }
const nm = x => `${Math.round(x.P * 100)}c`.padEnd(6) + `min ${x.mn}`.padEnd(8) + (x.la ? `λ>=${x.la.toFixed(1)}` : 'orice λ').padEnd(9) + (x.fo ? 'formula' : '-').padEnd(9) + (x.ex ? 'min 60' : '-').padEnd(8);
const show = x => console.log(nm(x) + c(x.f) + '|' + c(x.u) + pad((100 * x.gol / Math.max(1, x.n)).toFixed(1), 7) + '%' + pad((x.n / zile).toFixed(1), 8));
const H2 = 'pret  pana la λ scanner verif.   iesire  prima parte        | nevazuta          gol %  pariuri/zi';
console.log('\n=== D. SETAREA DE ACUM (90c, minutul 60), dupa ce meciuri trimite scannerul ===\n' + H2);
for (const la of LA) for (const fo of [0, 1]) show(G.find(x => x.P === .9 && x.mn === 60 && x.la === la && x.fo === fo && !x.ex));
console.log('\n=== E. FIECARE SETARE LUATA SEPARAT (media peste toate celelalte; prima parte | nevazuta, c/share). Aici se vede tendinta, nu norocul ===');
const avg = (F, k) => { let s = 0, w = 0; for (const x of F) if (x[k].n >= 15) { s += x[k].a * x[k].n; w += x[k].n; } return w ? (100 * s / w).toFixed(1) : '-'; };
for (const [t, k, V, l] of [['pret', 'P', PR, v => Math.round(v * 100) + 'c'], ['pana la minutul', 'mn', MN, v => v], ['λ minim', 'la', LA, v => v || 'orice'], ['formula', 'fo', [0, 1], v => v ? 'da' : 'nu'], ['iesire la 60', 'ex', [0, 60], v => v ? 'da' : 'nu']]) console.log(t.padEnd(16) + V.map(v => { const F = G.filter(x => x[k] === v); return `${l(v)}: ${avg(F, 'f')} | ${avg(F, 'u')}`; }).join('    '));
const R = G.filter(x => x.f.n >= 40).sort((a, b) => (b.f.a - b.f.e / 1.96) - (a.f.a - a.f.e / 1.96));
console.log(`\n=== F. CELE MAI BUNE 15 SETARI ALESE PE PRIMA PARTE, verificate pe partea nevazuta (incercate: ${R.length}) ===\n` + H2); R.slice(0, 15).forEach(show);
const top = R.slice(0, 15); console.log(`Din cele 15: pe plus si in partea nevazuta ${top.filter(x => x.u.a > 0).length}; media lor acolo ${avg(top, 'u')}c. Toate setarile la un loc, partea nevazuta: ${avg(R, 'u')}c`);
console.log('\nSetari pe plus sigur in AMANDOUA partile (cel putin 1 eroare peste zero, minim 40 + 25 pariuri):'); const both = G.filter(x => x.f.n >= 40 && x.u.n >= 25 && x.f.a > x.f.e / 1.96 && x.u.a > x.u.e / 1.96).sort((a, b) => (b.all.a - b.all.e / 1.96) - (a.all.a - a.all.e / 1.96)); console.log(both.length + '\n' + H2); both.slice(0, 15).forEach(show);

// G. Selecția pe campionate, pe aceleași tranzacții reale. Factorul ligii vine din ml/test_leagues_over05.py (doar meciuri dinainte de 01.12.2026)
let LF = null; try { LF = JSON.parse(fs.readFileSync('/tmp/liga-factor.json', 'utf8')); } catch { /* fără factorii ligilor nu se afișează */ }
if (LF) {
  const BIG = new Set([39, 140, 135, 78, 61, 88, 94, 144, 203, 2, 3, 848]);
  for (const s of S) { const p = 1 / (1 + Math.exp(-(LF.a + LF.b * s.m.l))); s.m.k = LF.k[s.m.lg] ?? 1; s.m.gl = LF.goals[s.m.lg] ?? 0; s.m.p0 = Math.min(.5, p * s.m.k); s.m.raw = p; }
  const inv = l => 1 / (1 + Math.exp(-(LF.a + LF.b * l))), rw = (t, v) => { const a = v.filter(b => !late(b)), z = v.filter(late), g = w => c(st(w.map(b => out(b, 0).g))); console.log(t.padEnd(44) + g(a) + '|' + g(z) + pad((100 * v.filter(b => b.s.m.y).length / Math.max(1, v.length)).toFixed(1), 7) + '%' + pad((v.length / zile).toFixed(1), 8)); };
  for (const [P, mn] of [[.9, 60], [.92, 30], [.88, 60]]) { const v = wait(P, () => true).filter(b => b.x.mn < mn), m = b => b.s.m;
    console.log(`\n=== G. CAMPIONATE, ${Math.round(P * 100)}c, pana la minutul ${mn} (c/share) ===\nselectie                                    prima parte        | nevazuta          gol %  pariuri/zi`);
    for (const t of [2.7, 2.9, 3.1]) { rw(`doar λ>=${t}`, v.filter(b => m(b).l >= t)); rw(`λ + liga (sansa ca la λ>=${t})`, v.filter(b => m(b).p0 <= inv(t))); rw(`λ>=${t}, ligi cu putine 0-0`, v.filter(b => m(b).l >= t && m(b).k < .95)); rw(`λ>=${t}, ligi cu multe 0-0`, v.filter(b => m(b).l >= t && m(b).k > 1.05)); rw(`λ>=${t}, campionate mari`, v.filter(b => m(b).l >= t && BIG.has(m(b).lg))); rw(`λ>=${t}, fara campionate mari`, v.filter(b => m(b).l >= t && !BIG.has(m(b).lg))); rw(`λ>=${t}, ligi cu media >=2.9 goluri`, v.filter(b => m(b).l >= t && m(b).gl >= 2.9)); }
    rw('λ 2.7-2.9, ligi cu media >=2.9 goluri', v.filter(b => m(b).l >= 2.7 && m(b).l < 2.9 && m(b).gl >= 2.9)); }
}
