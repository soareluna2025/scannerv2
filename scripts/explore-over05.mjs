// Test pe hârtie DOAR pentru Over 0.5 (la 0-0, minutele 0-59, fără cartonaș roșu). Celelalte linii (Over 1.5/2.5/3.5) sunt doar informație.
// 1) ce știe șansa de gol mai bine: prețul, formula, celelalte piețe, toate la un loc; 2) când merită cumpărat; 3) ieșirea înainte de 0-0.
// DOAR citește (baza AlohaScan + prețurile publice Polymarket). Nu atinge botul. Alege pe primele 60% din meciuri, verifică pe restul.
// Usage: node scripts/explore-over05.mjs [/cale/.env]
import fs from 'fs';
import readline from 'readline';
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p), OWN = '/tmp/pm-over.jsonl', CACHES = ['/tmp/pm-all.jsonl', OWN];
const M = (await q(`SELECT l.fixture_id AS id, l.slug, h.match_date AS d, h.home_goals AS hg, h.away_goals AS ag, v.lambda_home AS lh, v.lambda_away AS la
    FROM polymarket_links l JOIN fixtures_history h ON h.fixture_id = l.fixture_id JOIN lambda_v2 v ON v.fixture_id = l.fixture_id
    WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL ORDER BY h.match_date, l.fixture_id`)).rows
  .map(r => ({ id: Number(r.id), slug: r.slug, t: Date.parse(r.d) / 1000, y: Number(r.hg) + Number(r.ag) > 0 ? 1 : 0, l: Number(r.lh) + Number(r.la), red: 999 }));
const byId = new Map(M.map(m => [m.id, m]));
(await q(`SELECT e.fixture_id AS id, min(e.elapsed) AS m FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%') GROUP BY 1`)).rows.forEach(r => { const m = byId.get(Number(r.id)); if (m) m.red = Number(r.m); });
const hist = createHistory(), START = Date.parse('2026-12-01T00:00:00Z');
await eachMatch(q, (r, tl) => { if (Date.parse(r.match_date) < START) hist.add(r.h, r.a, tl); });
await db.end();
const REST = hist.rest(), rest = m => m < 1 ? 1 : REST[Math.min(m, 89) - 1] / 100;

// ── Descărcarea (doar ce lipsește)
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
  const bucket = Date.now() / 1000 - m.t < 6.5 * 86400 ? 60 : 300, out = [];
  for (const mk of ev?.[0]?.markets || []) {
    const x = /(.*?)O\/U\s+([0-3]\.5)\s*$/i.exec(String(mk.question || mk.groupItemTitle || ''));
    if (!x || /half|1st|2nd|first|second|\b[12]h\b/i.test(x[1]) || (x[1].replace(/[:\-–\s]+$/, '') && !/\bvs\.?\b/i.test(x[1])) || out.some(o => o.k === 'o' + x[2][0])) continue;
    const ids = parse(mk.clobTokenIds) || [], i = (parse(mk.outcomes) || []).findIndex(o => /over/i.test(o)); if (i < 0 || !ids[i]) continue;
    const h = await j(`https://data-api.polymarket.com/v2/prices-history?token_id=${ids[i]}&start=${Math.round(m.t) - 3600}&end=${Math.round(m.t) + 7800}&bucket_seconds=${bucket}`);
    if (h === undefined) return null;
    const p = (h?.data || []).filter(y => y.price > 0 && y.price < 1).map(y => [Math.round(Number(y.timestamp) - m.t), Math.round(Number(y.price) * 1000)]).sort((y, z) => y[0] - z[0]);
    if (p.length) out.push({ k: 'o' + x[2][0], fin: Number((parse(mk.outcomePrices) || [])[i]), v: Math.round(Number(mk.volumeNum ?? mk.volume) || 0), p });
  }
  return { id: m.id, b: bucket, mk: out };
}
const D = new Map();
for (const f of CACHES) if (fs.existsSync(f)) for await (const l of readline.createInterface({ input: fs.createReadStream(f) })) { let o; try { o = JSON.parse(l); } catch { continue; } o.mk = o.mk.filter(x => /^o[0-3]$/.test(x.k)); if (byId.has(o.id)) D.set(o.id, o); }
const todo = M.filter(m => !D.has(m.id)), nTodo = todo.length, t0 = Date.now(); let done = 0, bad = 0;
console.log(`Meciuri terminate cu legatura Polymarket si λ v2: ${M.length}. De descarcat: ${nTodo}`);
await Promise.all(Array.from({ length: 6 }, async () => { while (todo.length) { const m = todo.shift(), o = await load(m); if (o) { D.set(m.id, o); fs.appendFileSync(OWN, JSON.stringify(o) + '\n'); } else bad++; if (++done % 200 === 0) console.log(`  ${done} din ${nTodo}, ${Math.round((Date.now() - t0) / 60000)} min`); } }));
if (bad) console.log('Nedescarcate (le ia la urmatoarea rulare):', bad);

// ── Șansa de gol din celelalte linii: ce medie de goluri rămase (Poisson, la 0-0) explică prețul de la Over 1.5 / 2.5 / 3.5
const lo = p => Math.log(p / (1 - p)), sg = x => 1 / (1 + Math.exp(-x)), clip = p => Math.min(.995, Math.max(.005, p));
const over = (mu, k) => { let s = 0, f = 1; for (let i = 0; i <= k; i++) { s += mu ** i / f; f *= i + 1; } return 1 - Math.exp(-mu) * s; };
const solve = (p, k) => { let a = .02, b = 9; for (let i = 0; i < 40; i++) { const c = (a + b) / 2; if (over(c, k) < p) a = c; else b = c; } return (a + b) / 2; };
const minute = s => { const r = s / 60 - 2; return r < 0 ? -1 : r <= 47 ? Math.min(45, Math.floor(r)) : r <= 64 ? 45 : Math.floor(r - 19); };
const S = []; let diff = 0, vol = [];
for (const m of M) {
  const o = D.get(m.id), a = o?.mk.find(x => x.k === 'o0'); if (!a) continue;
  if ((a.fin > .98 || a.fin < .02) && Math.round(a.fin) !== m.y) { diff++; continue; }
  vol.push(a.v);
  const others = o.mk.filter(x => x.k !== 'o0').map(x => ({ k: +x.k[1], p: x.p, i: 0 })), pts = [];
  for (const [t, c] of a.p) {
    const mid = t + (o.b === 300 ? 150 : 0), mn = minute(mid), mu = [];
    for (const z of others) { while (z.i + 1 < z.p.length && z.p[z.i + 1][0] <= t) z.i++; const [zt, zc] = z.p[z.i]; if (zt <= t && t - zt <= 600 && zc >= 50 && zc <= 960) mu.push(solve(zc / 1000, z.k)); }
    pts.push({ t: mid, mn, p: c / 1000, f: 1 - Math.exp(-m.l * rest(mn)), o: mu.length ? 1 - Math.exp(-mu.reduce((s, v) => s + v, 0) / mu.length) : null });
    if (c >= 985 && mn >= 0) break;             // gol: linia e hotărâtă
  }
  S.push({ m, pts });
}
const cut = M[Math.floor(M.length * .6)]?.t ?? 0, late = s => s.m.t >= cut;
console.log(JSON.stringify({ cuPreturi: S.length, rezultatAltfel: diff, zeroZero: S.filter(s => !s.m.y).length, cuAltePiete: S.filter(s => s.pts.some(x => x.o != null)).length, volumMedian: vol.sort((x, y) => x - y)[vol.length >> 1] }));

// ── Amestecul: prețul + cât spun în plus formula și celelalte piețe (greutăți învățate pe primele 60%)
const X = x => [1, lo(clip(x.p)), lo(clip(x.f)) - lo(clip(x.p)), x.o == null ? 0 : lo(clip(x.o)) - lo(clip(x.p))];
const at = (s, k) => s.pts.find(x => x.mn >= k && x.mn < k + 5 && x.p > .03 && x.p < .98 && s.m.red > x.mn);
const train = S.filter(s => !late(s)).flatMap(s => { const v = [3, 10, 20, 30, 40, 50].map(k => at(s, k)).filter(Boolean); return v.map(x => ({ x: X(x), y: s.m.y, w: 1 / v.length })); });
let W = [0, 1, 0, 0], best = 1e9;                    // greutăți între 0 și 1; o diferență sub 0.5 pe tot setul nu e semnal, rămâne prețul
for (let u = 0; u <= 1.001; u += .05) for (let v = 0; u + v <= 1.001; v += .05) { const w = [0, 1, u, v], l = train.reduce((s, r) => { const p = sg(r.x.reduce((z, n, i) => z + n * w[i], 0)); return s - r.w * Math.log(r.y ? p : 1 - p); }, 0) + (u + v > 0 ? .5 : 0); if (l < best - 1e-9) { best = l; W = w; } }
for (const s of S) for (const x of s.pts) x.a = sg(X(x).reduce((z, v, i) => z + v * W[i], 0));
console.log(`Amestec invatat: formula ${(100 * W[2]).toFixed(0)}%, celelalte piete ${(100 * W[3]).toFixed(0)}%, restul pretul Over 0.5`);

const pad = (v, n) => String(v).padStart(n);
const st = v => { const n = v.length; if (!n) return { n, a: 0, e: 9 }; const a = v.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / Math.max(1, n - 1)); return { n, a, e: n > 1 ? 1.96 * sd / Math.sqrt(n) : 9 }; };
const c = s => s.n ? pad(s.n, 4) + pad((100 * s.a).toFixed(1), 7) + ' ±' + (s.e > 1 ? '?' : (100 * s.e).toFixed(1)).padEnd(5) : pad(0, 4) + '     -       ';

console.log('\n=== 1. CINE STIE MAI BINE CA VINE GOLUL? (Brier pe partea nevazuta, mai mic = mai bun) ===\nminut     n   gol %    pret  formula  alte piete  amestec | castig amestec');
for (const k of [0, 10, 20, 30, 40, 50]) { const v = S.filter(late).map(s => { const x = at(s, k); return x && x.o != null ? { ...x, y: s.m.y } : null; }).filter(Boolean); if (v.length < 30) continue; const br = f => (v.reduce((s, x) => s + (x[f] - x.y) ** 2, 0) / v.length).toFixed(4), d = st(v.map(x => (x.p - x.y) ** 2 - (x.a - x.y) ** 2)); console.log(pad(k, 5) + pad(v.length, 6) + pad((100 * v.filter(x => x.y).length / v.length).toFixed(1), 8) + pad(br('p'), 8) + pad(br('f'), 9) + pad(br('o'), 12) + pad(br('a'), 9) + ' | ' + d.a.toFixed(4) + ' ±' + d.e.toFixed(4)); }

// ── Cumpărarea. 'ordin' = ordin în așteptare la P (ca botul); 'liber' = la prețul zilei, când semnalul îl întrece cu x
const live = (s, x) => x.mn >= 0 && x.mn < 60 && x.mn < s.m.red;
function entries(P, ok) { const out = []; for (const s of S) { let pv = null; for (let i = 0; i < s.pts.length; i++) { const x = s.pts[i], b = pv; pv = x.p; if (x.mn >= 60 || x.p >= .985 && x.mn >= 0) break; if (live(s, x) && b != null && b > P + .004 && x.p <= P + .004 && x.p > P - .1) { if (ok(x, P / .99)) out.push({ s, i, P, x }); break; } } } return out; }
function free(ok) { const out = []; for (const s of S) { const i = s.pts.findIndex(x => live(s, x) && x.p >= .7 && x.p <= .95 && ok(x, x.p / .99)); if (i >= 0) out.push({ s, i, P: s.pts[i].p, x: s.pts[i] }); } return out; }
const hold = b => (b.s.m.y ? .99 : 0) - b.P;
const row = (nm, v, f = hold) => console.log(nm.padEnd(34) + c(st(v.filter(b => !late(b.s)).map(f))) + '|' + c(st(v.filter(b => late(b.s)).map(f))) + '| gol ' + (100 * v.filter(b => b.s.m.y).length / Math.max(1, v.length)).toFixed(1) + '%');
const SIG = { 'ca acum, fara verificare': () => true, 'formula': (x, n) => x.f >= n, 'alte piete': (x, n) => x.o != null && x.o >= n, 'formula si alte piete': (x, n) => x.f >= n && x.o != null && x.o >= n, 'amestec': (x, n) => x.a >= n };
console.log('\n=== 2. BOTUL TAU: ordin la P, vinde la 99c (c/share: prima parte | partea nevazuta) ===');
for (const P of [.9, .85, .88, .92, .94, .95]) { console.log(`Cumpara la ${Math.round(P * 100)}c`); for (const [n, f] of Object.entries(SIG)) row('  ' + n, entries(P, f)); }
console.log('\n=== 3. PRET LIBER 70-95c: cumpara prima oara cand semnalul trece de prag cu x puncte (fara comision; imediat ar costa inca ~1.5c) ===');
for (const [n, g] of [['formula', 'f'], ['alte piete', 'o'], ['amestec', 'a']]) for (const e of [0, 1, 2, 3, 5]) row(`  ${n} +${e}`, free((x, z) => x[g] != null && x[g] >= z + e / 100));
row('  formula si alte piete +2', free((x, z) => x.f >= z + .02 && x.o != null && x.o >= z + .02));

// ── Ieșirea: fără gol, prețul Over 0.5 scade treptat, nu sare; se poate vinde înainte de 0-0. Vânzarea imediată costă comision + 1¢
function exit(b, stop, tmax) { const p = b.s.pts; for (let i = b.i + 1; i < p.length; i++) { const x = p[i]; if (x.p >= .985) return { g: .99 - b.P, t: b.s.m.t + x.t }; if (stop && x.p <= stop || tmax && x.mn >= tmax) return { g: Math.max(0, x.p - .05 * x.p * (1 - x.p) - .01) - b.P, t: b.s.m.t + x.t }; } return { g: hold(b), t: b.s.m.t + 7200 }; }
function bank(v, stop, tmax, share) { let k = 100, free = 0, n = 0, low = 100; for (const b of [...v].sort((a, z) => a.s.m.t + a.x.t - z.s.m.t - z.x.t)) { if (b.s.m.t + b.x.t < free) continue; const e = exit(b, stop, tmax); k *= 1 + share * e.g / b.P; n++; free = e.t; low = Math.min(low, k); if (k < 1) return `0$ (dupa ${n})`; } return `${k.toFixed(0)}$ (${n})`; }
console.log('\n=== 4. IESIREA INAINTE DE 0-0, la 90c (100$ jucati pe rand; in paranteza nr. de pariuri; prima parte | nevazuta) ===');
for (const n of ['ca acum, fara verificare', 'formula', 'alte piete', 'formula si alte piete', 'amestec']) { const v = entries(.9, SIG[n]), a = v.filter(b => !late(b.s)), z = v.filter(b => late(b.s)); console.log(n + '\n  iesire                 c/share prima | nevazuta          pierdere mare   tot soldul: prima | nevazuta     jumatate: prima | nevazuta');
  for (const [nm, s, t] of [['niciuna (ca acum)', 0, 0], ['vinde la 80c', .8, 0], ['vinde la 75c', .75, 0], ['vinde la 70c', .7, 0], ['vinde la 60c', .6, 0], ['vinde la 50c', .5, 0], ['vinde la minutul 45', 0, 45], ['vinde la minutul 60', 0, 60], ['vinde la minutul 75', 0, 75]]) { const f = b => exit(b, s, t).g, w = v.length ? Math.min(...v.map(f)) : 0; console.log('  ' + nm.padEnd(20) + c(st(a.map(f))) + '|' + c(st(z.map(f))) + pad((100 * w).toFixed(0) + 'c', 8) + '   ' + pad(bank(a, s, t, 1), 16) + ' |' + pad(bank(z, s, t, 1), 16) + '   ' + pad(bank(a, s, t, .5), 12) + ' |' + pad(bank(z, s, t, .5), 12)); } }
