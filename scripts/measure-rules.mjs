// „Măsoară regulile” (Vlad): ce preț BUY, ce minute, pauza, prețul minim și acțiunea ar fi câștigat la Over 0.5, pe meciurile jucate.
// Prețul vine din polymarket_price_history (observat, nu prețul de cumpărare: se adaugă SLIP). DOAR citește; nu intră în λ/ML.
// Pariul: cumpărat o singură dată pe meci, la 0-0 și fără roșu; vândut la 99c după gol; fără gol = pierdut. Comision 5% x p x (1-p).
// Rulare: node scripts/measure-rules.mjs [/cale/.env]
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;
const FROM = '2026-12-01', SELL = 0.99, SLIP = 0.01, HALF = 45.5, STAKE = 10;
const med = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null, pad = (v, n) => String(v).padStart(n), pc = v => (100 * v).toFixed(1);

const M = (await q(`SELECT p.fixture_id::int AS id, p.bucket_s AS bucket, p.secs, p.prices, p.volume, h.match_date AS ko, h.home_team_name AS home,
      (v.lambda_home + v.lambda_away)::float8 AS l, h.home_goals + h.away_goals AS g
    FROM polymarket_price_history p JOIN fixtures_history h ON h.fixture_id = p.fixture_id JOIN lambda_v2 v ON v.fixture_id = p.fixture_id
   WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL AND cardinality(p.secs) > 0 AND h.match_date >= $1
   ORDER BY h.match_date`, [FROM])).map(m => ({ ...m, k0: new Date(m.ko).getTime() / 1000, at: new Map(), pts: new Map(), red: Infinity, goal: null }));
const byId = new Map(M.map(m => [m.id, m])), ids = [...byId.keys()];
for (const r of await q(`SELECT fixture_id::int AS id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail, '') NOT ILIKE '%miss%') AS goal,
      min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%red%' OR detail ILIKE 'second yellow%')) AS red
    FROM match_events WHERE fixture_id = ANY($1::int[]) GROUP BY 1`, [ids])) { const m = byId.get(r.id); m.goal = r.goal; m.red = r.red ?? Infinity; }
// Ora reală a fiecărui minut și cifrele de atunci.
for (let i = 0; i < ids.length; i += 200) for (const r of await q(`SELECT fixture_id::int AS id, elapsed::int AS e, min(extract(epoch FROM recorded_at))::float8 AS t,
      max(3 * (COALESCE(home_sot,0) + COALESCE(away_sot,0)) + GREATEST(COALESCE(home_shots,0) + COALESCE(away_shots,0) - COALESCE(home_sot,0) - COALESCE(away_sot,0), 0)
        + COALESCE(home_corners,0) + COALESCE(away_corners,0))::int AS p, bool_or(home_shots IS NOT NULL OR home_sot IS NOT NULL) AS has
    FROM live_stats WHERE fixture_id = ANY($1::int[]) AND elapsed BETWEEN 1 AND 90 GROUP BY 1, 2`, [ids.slice(i, i + 200)])) {
  const m = byId.get(r.id), s = r.t - m.k0;
  if (s < -300 || s > 3 * 3600) continue;                        // scris mai târziu sau meci mutat: nu e ora minutului
  m.at.set(r.e, s); if (r.has) m.pts.set(r.e, r.p);
}
const real = M.filter(m => m.at.size >= 40), usual = new Map();
for (let k = 1; k <= 90; k++) { const v = med(real.map(m => m.at.get(k)).filter(x => x != null)); if (v != null) usual.set(k, v); }
const timeOf = (m, k) => {
  if (k === HALF) { const b = timeOf(m, 46); return b == null ? null : b - 300; }
  if (m.at.size < 40) return usual.get(k) ?? null;
  for (let d = 0; d <= 2; d++) if (m.at.has(k - d)) return m.at.get(k - d) + 60 * d;
  return null;
};
// Ultimul preț văzut până atunci, nu mai vechi de două intervale.
const priceAt = (m, t) => { let i = m.secs.findLastIndex(s => s <= t); return i >= 0 && t - m.secs[i] <= 2 * m.bucket ? m.prices[i] : null; };
const ptsAt = (m, k) => { for (let d = 0; d <= 2; d++) if (m.pts.has(k - d)) return m.pts.get(k - d); return null; };
const KS = []; for (let k = 5; k <= 85; k++) { KS.push(k); if (k === 45) KS.push(HALF); }
// Minutul golului lipsește la unele meciuri (după 27.12 nu mai vin evenimente). Scoase, ar lipsi doar meciuri câștigate: golul se ia
// din preț: de când sare la 97c+ și rămâne acolo. Cumpărarea se oprește cu un interval mai devreme.
const goalByPrice = m => { let i = m.prices.length; while (i > 0 && m.prices[i - 1] >= 0.97) i--; return i < m.prices.length ? m.secs[i] : null; };
let noGoalTime = 0, byPrice = 0; const check = [];
for (const m of M) {
  if (m.g > 0) {
    const s = goalByPrice(m);
    if (m.goal == null) { m.goalT = s; if (s != null) byPrice++; } else { const t = timeOf(m, Math.min(m.goal, 90)); if (s != null && t != null && m.goal <= 85) check.push((s - t) / 60); }
  }
  m.ok = m.g === 0 || m.goal != null || m.goalT != null; if (!m.ok) { noGoalTime++; continue; }
  m.win = m.g > 0; m.path = [];
  for (const k of KS) {
    if (m.win && m.goal != null && m.goal <= k) break;
    if (m.red <= k) break;
    const t = timeOf(m, k); if (m.goalT != null && t != null && t >= m.goalT - m.bucket) break;
    const p = t == null ? null : priceAt(m, t); if (p == null || p < 0.03 || p > 0.985) continue;
    const kk = Math.floor(k), a = ptsAt(m, kk), b = ptsAt(m, kk - 10);
    m.path.push({ k, t, p, act: a == null || b == null ? null : a - b });
  }
  // La 0-0 prețul scade cu minutul. Unul care urcă în următoarele 5 minute, tot la 0-0, era fals (oferte puține): se ia cel mai mare.
  const raw = m.path.map(x => x.p);
  m.path.forEach((x, i) => { for (let j = i + 1; j < raw.length && m.path[j].t - x.t <= 300; j++) x.p = Math.max(x.p, raw[j]); });
  // Piață adevărată = 80-99c la start, lucru știut înainte de rezultat. Volumul final NU se folosește: la 0-0 se tranzacționează
  // până la sfârșit, deci ar păstra mai ales meciurile pierdute (găsit în 28.12.2026).
  const early = [-300, -120, 0, 60, 120, 180].map(t => priceAt(m, t)).filter(p => p != null && p < 0.995);
  m.open = early.length ? Math.max(...early) : null;
}
const G = M.filter(m => m.ok), LIQ = G.filter(m => m.open >= 0.8);
console.log(`MASURA REGULILE | ${FROM} -> ${M.length ? new Date(M.at(-1).ko).toISOString().slice(0, 10) : '-'} | SELL 99c, pret +${SLIP * 100}c, comision inclus, ${STAKE}$ pe pariu`);
console.log(`meciuri cu pret ${M.length} | golul luat din pret ${byPrice}, necunoscut ${noGoalTime} | proba: golul din pret vine la ${med(check)?.toFixed(1) ?? '-'} min dupa cel real (${check.length} meciuri) | cu ora reala a minutelor ${real.length} | pret la 1 min ${M.filter(m => m.bucket === 60).length}, la 5 min ${M.filter(m => m.bucket !== 60).length}`);
console.log(`fara pret adevarat la start (scoase mai jos): ${G.length - LIQ.length} | in calcul ${LIQ.length}, din care 0-0: ${LIQ.filter(m => !m.win).length} | minutul 1 vine la ${usual.has(1) ? Math.round(usual.get(1)) : '-'} s dupa ora de start, minutul 46 la ${usual.has(46) ? Math.round(usual.get(46) / 60) : '-'} min`);

// Prețul observat față de ce a plătit botul (cumpărat direct din piață)
const BOUGHT = [['2026-12-30T21:08:38Z', 'Johnstone', .712], ['2026-12-30T19:37:53Z', 'Crystal Palace', .93], ['2026-12-29T20:21:04Z', 'Watford', .85], ['2026-12-29T20:20:28Z', 'Norwich', .88], ['2026-12-29T17:54:20Z', 'Shmona', .86]];
console.log('\nBotul a platit / pretul observat atunci: ' + BOUGHT.map(([at, name, paid]) => {
  const t = Date.parse(at) / 1000, m = M.find(x => String(x.home).includes(name) && t > x.k0 - 600 && t < x.k0 + 9000), p = m && priceAt(m, t - m.k0);
  return `${name} ${pc(paid)}/${p == null ? '-' : pc(p)}`;
}).join(', '));

const bet = (p0, win, slip = SLIP) => { const p = Math.min(p0 + slip, 0.99), cost = p + 0.05 * p * (1 - p); return { cost, r: (win ? SELL : 0) / cost - 1, win }; };
function run(list, { lam = 0, max = 1, min = 0, a = 15, b = 75, act = null, only = null, slip = SLIP } = {}) {
  const out = [];
  for (const m of list) {
    if (m.l < lam) continue;
    // BUY = cât plătim; prețul observat trebuie să fie sub el cu tot cu diferență
    const x = m.path.find(s => (only != null ? s.k === only : s.k >= a && s.k <= b) && s.p + slip <= max + 1e-6 && s.p + slip >= min && (act == null || (s.act != null && s.act >= act)));
    if (x) out.push({ ...bet(x.p, m.win, slip), k: x.k, act: x.act, p: x.p + slip, ko: m.k0 });
  }
  return out;
}
const first = (o, lo, hi) => o.filter(x => x.act >= lo && x.act <= hi);
const HEAD = 'pariuri pierdute permise  pret   castig$  (marja)';
function line(name, o) {
  const n = o.length; if (n < 5) { console.log(name.padEnd(17) + pad(n, 5) + '   prea putine'); return; }
  const mean = o.reduce((s, x) => s + x.r, 0) / n, sd = Math.sqrt(o.reduce((s, x) => s + (x.r - mean) ** 2, 0) / (n - 1)), cost = o.reduce((s, x) => s + x.cost, 0) / n;
  console.log(name.padEnd(17) + pad(n, 5) + pad(o.filter(x => !x.win).length, 8) + pad((n * (1 - cost / SELL)).toFixed(1), 9) + pad(pc(o.reduce((s, x) => s + x.p, 0) / n), 7)
    + pad((STAKE * mean * n).toFixed(1), 9) + pad('(' + (STAKE * 1.96 * sd * Math.sqrt(n)).toFixed(0) + ')', 8));
}
const title = t => console.log(`\n${t}\n${''.padEnd(17)}${HEAD}`);
// --boti: boții adevărați, pe rând. Fiecare ține un singur pariu; când se eliberează (gol sau final) ia meciul cu cea mai multă
// acțiune, apoi cel mai nou, la prețul de ATUNCI. Un meci e cumpărat o singură dată.
function bots(list, n, { lam = 3, max, a = 15, b = 75 }) {
  const slots = new Map();
  for (const m of list) if (m.l >= lam) for (const s of m.path) if (s.k >= a && s.k <= b) {
    const x = Math.floor((m.k0 + s.t) / 60); (slots.get(x) || slots.set(x, []).get(x)).push({ m, s });
  }
  const free = Array(n).fill(0), used = new Set(), out = [];
  for (const x of [...slots.keys()].sort((p, q) => p - q)) {
    const once = new Set(), cand = slots.get(x).filter(c => !once.has(c.m.id) && once.add(c.m.id) && !used.has(c.m.id) && c.s.p + SLIP <= max + 1e-6).sort((p, q) => (q.s.act ?? -1) - (p.s.act ?? -1) || p.s.k - q.s.k);
    for (let i = 0; i < n && cand.length; i++) {
      if (free[i] > x * 60) continue;
      const { m, s } = cand.shift(); used.add(m.id);
      const end = m.win ? (m.goalT ?? timeOf(m, Math.min(m.goal, 90)) ?? 7200) + 60 : (timeOf(m, 90) ?? 6900) + 420;
      free[i] = m.k0 + Math.max(end, s.t + 60);
      out.push({ ...bet(s.p, m.win), k: s.k, p: s.p + SLIP, ko: m.k0, day: new Date(m.k0 * 1000).toISOString().slice(0, 10) });
    }
  }
  return out;
}
if (process.argv.includes('--boti')) {
  for (const n of [1, 3]) for (const b of [45, 75]) {
    title(`${n === 1 ? 'UN BOT' : 'TREI BOTI'}, lambda 3+, minutele 15-${b}`);
    for (const max of [.8, .84, .88, .9, .92, .94, .96]) line('BUY ' + Math.round(100 * max) + 'c', bots(LIQ, n, { max, b }));
  }
  title('TREI BOTI, minutele 15-75, preturile platite cu BUY 94c');
  const o = bots(LIQ, 3, { max: .94 });
  for (const [lo, hi] of [[0, .8], [.8, .86], [.86, .9], [.9, .92], [.92, .95]]) line(lo ? `${Math.round(100 * lo)}-${Math.round(100 * hi)}c` : 'sub 80c', o.filter(x => x.p >= lo && x.p < hi));
} else if (process.argv.includes('--cati')) {
  // Câți boți trebuie? Aceeași regulă, tot mai mulți boți; apoi doar zilele cu multe meciuri.
  const perDay = new Map(); for (const m of LIQ) if (m.l >= 3) { const d = new Date(m.k0 * 1000).toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) || 0) + 1); }
  const busy = new Set([...perDay].sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0]));
  console.log('\nzilele cele mai pline (meciuri cu lambda 3+): ' + [...perDay].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d, n]) => d.slice(8) + '.12: ' + n).join(', '));
  for (const [t, max] of [['BUY 88c', .88], ['BUY 94c', .94]]) for (const [z, f] of [['toata luna', () => true], ['doar cele 8 zile pline', x => busy.has(x.day)]]) {
    title(`${t}, lambda 3+, minutele 15-45, ${z}`);
    for (const n of [1, 2, 3, 5, 8, 50]) line(n === 50 ? 'oricati' : n + (n === 1 ? ' bot' : ' boti'), bots(LIQ, n, { max, b: 45 }).filter(f));
  }
} else if (process.argv.includes('--buy-lambda')) {
  // Un meci mai bun merită un BUY mai mare? (Vlad, 01.01.2027: „BUY e același pe toate, deci meciurile bune cad ca prea scumpe”)
  for (const [lo, hi] of [[2.5, 3], [3, 3.3], [3.3, 3.7], [3.7, 99]]) {
    const L = LIQ.filter(m => m.l >= lo && m.l < hi);
    title(`lambda ${lo}${hi === 99 ? '+' : '-' + hi}, minutele 10-60 (${L.length} meciuri, ${L.filter(m => !m.win).length} terminate 0-0)`);
    for (const max of [.84, .88, .9, .92, .94, .96, .98]) line('BUY ' + Math.round(100 * max) + 'c', run(L, { max, a: 10, b: 60 }));
  }
} else {
title('1. LAMBDA (BUY 88c, min 15-75)');
for (const lam of [0, 2.5, 2.75, 2.9, 3, 3.1, 3.3]) line(lam ? 'lambda ' + lam + '+' : 'orice lambda', run(LIQ, { lam, max: .88 }));
for (const lam of [2.75, 3]) {
  title(`2. PRETUL BUY (lambda ${lam}+, min 15-75)`);
  for (const max of [.75, .8, .84, .88, .92]) line('BUY ' + Math.round(100 * max) + 'c', run(LIQ, { lam, max }));
  title(`3. CAND CUMPARI (lambda ${lam}+, BUY 88c)`);
  for (const [a, b] of [[15, 30], [15, 45], [HALF, HALF], [46, 60], [46, 75], [15, 75]]) line(a === HALF ? 'doar la pauza' : `minutele ${a}-${b}`, run(LIQ, { lam, max: .88, a, b }));
  title(`4. ACTIUNEA din 10 min (lambda ${lam}+, BUY 88c, min 15-75)`);
  for (const [n, lo, hi] of [['0 puncte', 0, 0], ['1-2 puncte', 1, 2], ['3-6 puncte', 3, 6], ['7+ puncte', 7, 99]]) line(n, first(run(LIQ, { lam, max: .88, act: 0 }), lo, hi));
}
title('5. CAT DE SIGUR E (lambda 3+, BUY 88c, min 15-75)');
const mid = LIQ.length ? LIQ[LIQ.length >> 1].k0 : 0, base = { lam: 3, max: .88 }, A = LIQ.filter(m => m.k0 < mid), B = LIQ.filter(m => m.k0 >= mid);
line('prima jumatate', run(A, base)); line('a doua jumatate', run(B, base));
line('1a, min 15-45', run(A, { ...base, b: 45 })); line('a 2a, min 15-45', run(B, { ...base, b: 45 }));
line('pret +0c', run(LIQ, { ...base, slip: 0 })); line('pret +2c', run(LIQ, { ...base, slip: .02 }));
}
console.log('\npierdute sub „permise” = pe plus. castig$ = total, marja = incertitudinea (95%). GATA, nu s-a scris nimic.');
await db.end();
