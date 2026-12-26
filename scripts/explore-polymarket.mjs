// Căutare pe hârtie, pe toate piețele Polymarket ale meciurilor terminate: Over 0.5–4.5, GG, 1/X/2. DOAR citește (baza AlohaScan +
// prețurile publice Polymarket). Nu atinge botul. Alege pe primele 60% din meciuri și verifică pe ultimele 40%, pe care nu le-a văzut.
// Prețurile rămân în /tmp/pm-all.jsonl (reluare fără descărcare). Usage: node scripts/explore-polymarket.mjs [/cale/.env]
import fs from 'fs';
import readline from 'readline';
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p), CACHE = '/tmp/pm-all.jsonl', LAG = 8;
const M = (await q(`SELECT l.fixture_id AS id, l.slug, h.match_date AS d, h.home_goals AS hg, h.away_goals AS ag, h.home_team_id AS hi, h.away_team_id AS ai,
    h.home_team_name AS hn, h.away_team_name AS an, v.lambda_home AS lh, v.lambda_away AS la
    FROM polymarket_links l JOIN fixtures_history h ON h.fixture_id = l.fixture_id JOIN lambda_v2 v ON v.fixture_id = l.fixture_id
    WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL ORDER BY h.match_date, l.fixture_id`)).rows
  .map(r => ({ id: Number(r.id), slug: r.slug, t: Date.parse(r.d) / 1000, h: Number(r.hg), a: Number(r.ag), hi: Number(r.hi), ai: Number(r.ai), hn: r.hn || '', an: r.an || '', lh: Number(r.lh), la: Number(r.la), red: [] }));
const byId = new Map(M.map(m => [m.id, m]));
(await q(`SELECT e.fixture_id AS id, e.elapsed AS m, e.team_id AS t FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%')`)).rows.forEach(r => { const m = byId.get(Number(r.id)); if (m) m.red.push([Number(r.m), Number(r.t) === m.hi ? 0 : 1]); });
const hist = createHistory(), START = Date.parse('2026-12-01T00:00:00Z');
await eachMatch(q, (r, tl) => { if (Date.parse(r.match_date) < START) hist.add(r.h, r.a, tl); const m = byId.get(Number(r.fixture_id)); if (m) m.tl = tl; });
await db.end();
const REST = hist.rest(), rest = m => m < 1 ? 1 : REST[Math.min(m, 89) - 1] / 100;

// ── Descărcarea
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
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['afc', 'club', 'the'].includes(w));
const same = (x, y) => { const a = norm(x), b = norm(y); return a.filter(w => b.includes(w)).length / Math.max(1, Math.min(a.length, b.length)); };
function pick(m, more, main) {
  const out = [];
  const add = (k, mk, re) => { const ids = parse(mk.clobTokenIds) || [], os = parse(mk.outcomes) || [], i = os.findIndex(o => re.test(o)); if (i >= 0 && ids[i] && !out.some(x => x.k === k)) out.push({ k, tok: ids[i], fin: Number((parse(mk.outcomePrices) || [])[i]), v: Math.round(Number(mk.volumeNum ?? mk.volume) || 0) }); };
  for (const mk of more) {
    const s = String(mk.question || mk.groupItemTitle || ''), x = /(.*?)O\/U\s+([0-4]\.5)\s*$/i.exec(s);
    if (x && !/half|1st|2nd|first|second|\b[12]h\b/i.test(x[1]) && (!x[1].replace(/[:\-–\s]+$/, '') || /\bvs\.?\b/i.test(x[1]))) add('o' + x[2][0], mk, /over/i);
    else if (/both teams to score/i.test(s) && !/half|1st|2nd/i.test(s)) add('gg', mk, /yes/i);
  }
  for (const mk of main) {
    const s = String(mk.groupItemTitle || mk.question || '');
    if (/draw/i.test(s)) { add('x', mk, /yes/i); continue; }
    if (mk.sportsMarketType && mk.sportsMarketType !== 'moneyline') continue;
    const a = same(s, m.hn), b = same(s, m.an);
    if (Math.abs(a - b) >= .5) add(a > b ? 'g1' : 'g2', mk, /yes/i);
  }
  return out;
}
async function load(m) {
  const [a, b] = await Promise.all([j(`https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(m.slug + '-more-markets')}`), j(`https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(m.slug)}`)]);
  if (a === undefined || b === undefined) return null;
  const bucket = Date.now() / 1000 - m.t < 6.5 * 86400 ? 60 : 300, out = [];
  for (const x of pick(m, a?.[0]?.markets || [], b?.[0]?.markets || [])) {
    const h = await j(`https://data-api.polymarket.com/v2/prices-history?token_id=${x.tok}&start=${Math.round(m.t) - 3600}&end=${Math.round(m.t) + 7800}&bucket_seconds=${bucket}`);
    if (h === undefined) return null;
    const p = (h?.data || []).filter(y => y.price > 0 && y.price < 1).map(y => [Math.round(Number(y.timestamp) - m.t), Math.round(Number(y.price) * 1000)]).sort((y, z) => y[0] - z[0]);
    if (p.length) out.push({ k: x.k, fin: x.fin, v: x.v, p });
  }
  return { id: m.id, b: bucket, mk: out };
}
const lines = async fn => { if (!fs.existsSync(CACHE)) return; for await (const l of readline.createInterface({ input: fs.createReadStream(CACHE) })) { let o; try { o = JSON.parse(l); } catch { continue; } fn(o); } };
const have = new Set(); await lines(o => have.add(o.id));
const todo = M.filter(m => !have.has(m.id)), nTodo = todo.length, t0 = Date.now(); let done = 0, bad = 0;
console.log(`Meciuri terminate cu legatura Polymarket si λ v2: ${M.length}. De descarcat: ${nTodo}`);
await Promise.all(Array.from({ length: 8 }, async () => { while (todo.length) { const m = todo.shift(), o = await load(m); if (o) fs.appendFileSync(CACHE, JSON.stringify(o) + '\n'); else bad++; if (++done % 100 === 0) console.log(`  ${done} din ${nTodo}, ${Math.round((Date.now() - t0) / 60000)} min`); } }));
if (bad) console.log('Nedescarcate (le ia la urmatoarea rulare):', bad);

// ── Formula: λ pe echipe × partea de goluri rămasă × cartonașe roșii; Poisson independent
const F = [1]; for (let i = 1; i < 12; i++) F[i] = F[i - 1] * i;
const pois = l => F.map((f, i) => Math.exp(-l) * l ** i / f);
function model(m, mn) {
  let h = 0, a = 0; const n = [0, 0], r = rest(mn);
  for (const [g, s] of m.tl) if (g <= mn) { if (s === 'h') h++; else a++; }
  for (const [g, s] of m.red) if (g <= mn) n[s]++;
  const k = (o, p) => (o > 1 ? .45 : o ? .7 : 1) * (p > 1 ? 1.4 : p ? 1.2 : 1);
  const A = pois(m.lh * r * k(n[0], n[1])), B = pois(m.la * r * k(n[1], n[0])), o = { h, a, o0: 0, o1: 0, o2: 0, o3: 0, o4: 0, gg: 0, g1: 0, x: 0, g2: 0 };
  for (let i = 0; i < 12; i++) for (let c = 0; c < 12; c++) {
    const p = A[i] * B[c], x = h + i, y = a + c;
    for (let l = 0; l < 5; l++) if (x + y > l) o['o' + l] += p;
    if (x && y) o.gg += p; if (x > y) o.g1 += p; else if (x === y) o.x += p; else o.g2 += p;
  }
  return o;
}
const hit = (k, h, a) => (k[0] === 'o' ? h + a > +k[1] : k === 'gg' ? h && a : k === 'g1' ? h > a : k === 'x' ? h === a : h < a) ? 1 : 0;
const minute = s => { const r = s / 60 - 2; return r < 0 ? -1 : r <= 47 ? Math.min(45, Math.floor(r)) : r <= 64 ? 45 : Math.floor(r - 19); };
const PH = mn => mn < 0 ? 'inainte' : mn < 30 ? 'min 0-29' : mn < 60 ? 'min 30-59' : 'min 60-80';
const lo = p => Math.log(p / (1 - p)), sg = x => 1 / (1 + Math.exp(-x)), clip = p => Math.min(.995, Math.max(.005, p));

// ── Parcurge meciurile o singură dată: pariuri pe reguli + poze la minute fixe
const cut = M[Math.floor(M.length * .6)]?.t ?? 0, A = {}, SN = {}, BOT = [], info = { meciuri: 0, piete: 0, rezultatAltfel: 0 }, vol = {}, seen = new Set();
const FEE = p => .05 * p * (1 - p) + .01;     // comision de cumpărare imediată + 1¢ diferența dintre cumpărare și vânzare
const push = (o, k, v) => (o[k] || (o[k] = [])).push(v);
await lines(o => {
  const m = byId.get(o.id); if (!m || !m.tl || seen.has(o.id)) return; seen.add(o.id); info.meciuri++;
  const late = m.t >= cut ? 1 : 0, memo = {}, mod = mn => memo[mn] || (memo[mn] = model(m, mn)), ev = [...m.tl.map(g => g[0]), ...m.red.map(r => r[0])];
  for (const { k, fin, v, p } of o.mk) {
    const y = hit(k, m.h, m.a);
    if ((fin > .98 || fin < .02) && Math.round(fin) !== y) { info.rezultatAltfel++; continue; }
    info.piete++; push(vol, k, v);
    const used = new Set(), snap = new Set(); let i0 = 0, chg = -1e9, limit = {}, pv = null;
    for (let i = 0; i < p.length; i++) {
      const t = p[i][0] + (o.b === 300 ? 150 : 0), pr = p[i][1] / 1000, mn = minute(t);
      if (i && p[i][1] !== p[i - 1][1]) chg = t;
      if (mn > 80) break;
      while (p[i0][0] < p[i][0] - 600) i0++;
      const before = pv; pv = pr;
      // botul: ordin de cumpărare la P pe Over 0.5, la 0-0
      if (k === 'o0' && mn >= 0 && mn < 60 && before != null && !m.red.some(r => r[0] <= mn) && mn <= (m.tl[0]?.[0] ?? 999) + 5)
        for (const P of [80, 85, 88, 90, 92, 94, 95]) if (!limit[P] && before > P / 100 + .004 && pr <= P / 100 + .004) { limit[P] = 1; BOT.push({ P, mn, y, late, ch: 1 - Math.exp(-(m.lh + m.la) * rest(mn)) }); }
      if (pr < .05 || pr > .95) continue;
      if (mn >= 0 && (ev.some(g => g <= mn && g > mn - LAG) || Math.abs(pr - p[i0][1] / 1000) > .06 || t - chg > 1200)) continue;   // gol/roșu recent, preț în mișcare sau înghețat
      const s = mod(mn < 0 ? 0 : mn), md = s[k], g = s.h + s.a;
      if (k[0] === 'o' && g > +k[1]) break;
      for (const [c, z] of [['inainte', mn < 0 && t > -900], ['15', mn >= 15 && mn < 20], ['30', mn >= 30 && mn < 35], ['45', mn === 45], ['60', mn >= 60 && mn < 65], ['75', mn >= 75]]) if (z && !snap.has(c)) { snap.add(c); push(SN, k + '|' + c, { pr, md, y, late, v }); }
      const names = [k]; if (k[0] === 'o' && g >= 1 && g === +k[1]) names.push('incaUnGol');
      for (const [side, cost, mp, win] of [['DA', pr, md, y], ['NU', 1 - pr, 1 - md, 1 - y]]) for (const e of [3, 6, 10]) if (mp - cost >= e / 100) for (const nm of names) {
        const key = `${nm}|${side}|${PH(mn)}|${e}`; if (used.has(key)) continue; used.add(key);
        push(A, key, { mk: (win ? .99 : 0) - cost, tk: (win ? .99 : 0) - cost - FEE(cost), late, v, w: win, mp, cost });
      }
    }
  }
});
info.faraEvenimente = M.filter(m => !m.tl).length; console.log(JSON.stringify(info)); console.log('Volum median pe piata ($):', Object.entries(vol).map(([k, v]) => k + ' ' + v.sort((a, b) => a - b)[v.length >> 1]).join(', '));

const NM = { o0: 'Over 0.5', o1: 'Over 1.5', o2: 'Over 2.5', o3: 'Over 3.5', o4: 'Over 4.5', gg: 'GG', g1: 'Gazde', x: 'Egal', g2: 'Oaspeti', incaUnGol: 'Inca un gol (de la 1 gol)' }, pad = (v, n) => String(v).padStart(n);
const st = v => { const n = v.length; if (!n) return { n, a: 0, t: 0, e: 0 }; const a = v.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / Math.max(1, n - 1)), e = sd / Math.sqrt(n) || 1e9; return { n, a, t: a / e, e }; };
const c = s => s.n ? pad(s.n, 5) + pad((100 * s.a).toFixed(1), 7) + ' ±' + (196 * Math.min(1, s.e)).toFixed(1).padEnd(5) : pad(0, 5) + '      -       ';

console.log('\n=== 1. STIE FORMULA CEVA CE PIATA NU STIE? (Brier pe ultimele 40%; cat formula = greutatea aleasa pe primele 60%) ===\npiata, moment             n   piata  formula  amestec  cat formula  castig  marja');
for (const k of Object.keys(NM)) for (const w of ['inainte', '15', '30', '45', '60', '75']) {
  const S = SN[k + '|' + w] || [], a = S.filter(x => !x.late), b = S.filter(x => x.late); if (a.length < 80 || b.length < 60) continue;
  const mix = (x, u) => sg((1 - u) * lo(clip(x.pr)) + u * lo(clip(x.md))); let bu = 0, bl = 1e9;
  for (let u = 0; u <= 1.001; u += .05) { const l = a.reduce((s, x) => { const p = mix(x, u); return s - Math.log(x.y ? p : 1 - p); }, 0); if (l < bl - 1e-9) { bl = l; bu = u; } }
  const br = f => b.reduce((s, x) => s + (f(x) - x.y) ** 2, 0) / b.length, d = st(b.map(x => (x.pr - x.y) ** 2 - (mix(x, bu) - x.y) ** 2));
  console.log((NM[k] + ', ' + w).padEnd(22) + pad(b.length, 5) + pad(br(x => x.pr).toFixed(4), 8) + pad(br(x => x.md).toFixed(4), 9) + pad(br(x => mix(x, bu)).toFixed(4), 9) + pad(Math.round(bu * 100) + '%', 10) + pad(d.a.toFixed(4), 11) + ' ±' + (d.e > 1 ? 0 : 1.96 * d.e).toFixed(4));
}

console.log('\n=== 2. TOATE LAOLALTA: cumpara cand formula spune cu atata peste pret (c/share; prima parte | partea nevazuta) ===');
for (const [nm, f] of [['ordin in asteptare, fara comision', 'mk'], ['cumparare imediata, cu comision', 'tk']]) { console.log(nm); for (const side of ['DA', 'NU']) for (const e of [3, 6, 10]) { const v = Object.entries(A).filter(([k]) => { const s = k.split('|'); return s[0] !== 'incaUnGol' && s[1] === side && s[3] === String(e); }).flatMap(x => x[1]); console.log(`  ${side} +${e}c`.padEnd(12) + c(st(v.filter(x => !x.late).map(x => x[f]))) + ' |' + c(st(v.filter(x => x.late).map(x => x[f])))); } }

const cells = Object.entries(A).map(([k, v]) => ({ k, v, d: st(v.filter(x => !x.late).map(x => x.tk)), t: st(v.filter(x => x.late).map(x => x.tk)), dm: st(v.filter(x => !x.late).map(x => x.mk)), tm: st(v.filter(x => x.late).map(x => x.mk)), g: st(v.filter(x => x.v >= 5000).map(x => x.tk)) })).filter(x => x.d.n >= 40);
console.log(`\n=== 3. CELE MAI BUNE REGULI ALESE PE PRIMA PARTE, verificate pe partea nevazuta (cu comision). Reguli incercate: ${cells.length}; din noroc ar iesi ~${Math.round(cells.length * .025)} cu t>=2 ===\nregula                                          prima parte       | nevazuta          | volum >5000$      t`);
for (const x of cells.sort((a, b) => b.d.t - a.d.t).slice(0, 25)) { const s = x.k.split('|'); console.log(`${NM[s[0]]} ${s[1]}, ${s[2]}, +${s[3]}c`.padEnd(46) + c(x.d) + ' |' + c(x.t) + ' |' + c(x.g) + pad(x.d.t.toFixed(1), 5)); }
const good = cells.filter(x => x.d.t >= 1.5); console.log(`Alese pe prima parte (t>=1.5): ${good.length}; pe plus si in partea nevazuta: ${good.filter(x => x.t.a > 0).length}`);

console.log('\n=== 4. PIATA GRESESTE SINGURA? (fara formula; cumpara la pretul din poza, cu comision) ===');
const B = {}; for (const [k, S] of Object.entries(SN)) { const [mk, w] = k.split('|'), ph = w === 'inainte' ? 'inainte' : +w < 45 ? 'min 15-30' : 'min 45-75'; for (const x of S) for (const [sd, co, wi] of [['DA', x.pr, x.y], ['NU', 1 - x.pr, 1 - x.y]]) push(B, `${NM[mk]} ${sd}, ${ph}, pret ${Math.floor(co * 10 + 1e-9) * 10}-${Math.floor(co * 10 + 1e-9) * 10 + 10}c`, { g: (wi ? .99 : 0) - co - FEE(co), late: x.late }); }
const bc = Object.entries(B).map(([k, v]) => ({ k, d: st(v.filter(x => !x.late).map(x => x.g)), t: st(v.filter(x => x.late).map(x => x.g)) })).filter(x => x.d.n >= 40);
console.log(`grupe incercate: ${bc.length}`); for (const x of bc.sort((a, b) => b.d.t - a.d.t).slice(0, 12)) console.log(x.k.padEnd(46) + c(x.d) + ' |' + c(x.t) + pad(x.d.t.toFixed(1), 6));

console.log('\n=== 5. BOTUL (Over 0.5, ordin la P, fara comision): formula >= prag + x (prima parte | nevazuta) ===');
for (const P of [80, 85, 88, 90, 92, 94, 95]) for (const x of [-99, 0, 2, 4]) { const v = BOT.filter(b => b.P === P && b.ch >= P / 99 + x / 100), g = z => st(v.filter(b => b.late === z).map(b => (b.y ? .99 : 0) - P / 100)); console.log(`  ${P}c ${x === -99 ? 'ca acum' : 'prag+' + x}`.padEnd(16) + c(g(0)) + ' |' + c(g(1)) + ' | gol ' + (100 * v.filter(b => b.y).length / Math.max(1, v.length)).toFixed(1) + '%'); }
