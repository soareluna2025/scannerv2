// „Regula celor doi martori” (Vlad, 01.01.2027): la 0-0 cumpără doar dacă terenul (acțiune în ultimele 10 minute) ȘI piața (prețul
// Over 0.5 nu a scăzut în aceleași 10 minute) spun da. DOAR citește baza; nu intră în λ/ML.
// Rulare, din /root/scannerv2: node scripts/measure-doi-martori.mjs
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '/root/scannerv2/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;
const FROM = '2026-12-01', SELL = 0.99, SLIP = 0.01, HALF = 45.5, A = 15, B = 75;
const med = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const pad = (v, n) => String(v).padStart(n), pc = v => (100 * v).toFixed(1), avg = a => a.reduce((s, x) => s + x, 0) / a.length;

const M = (await q(`SELECT p.fixture_id::int AS id, p.bucket_s AS bucket, p.secs, p.prices, h.match_date AS ko,
      (v.lambda_home + v.lambda_away)::float8 AS l, (h.home_goals + h.away_goals)::int AS g
    FROM polymarket_price_history p JOIN fixtures_history h ON h.fixture_id = p.fixture_id JOIN lambda_v2 v ON v.fixture_id = p.fixture_id
   WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL AND cardinality(p.secs) > 0 AND h.match_date >= $1
   ORDER BY h.match_date`, [FROM])).map(m => ({ ...m, k0: new Date(m.ko).getTime() / 1000, at: new Map(), st: new Map(), red: Infinity, goal: null, path: [] }));
const byId = new Map(M.map(m => [m.id, m])), ids = [...byId.keys()];
for (const r of await q(`SELECT fixture_id::int AS id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail, '') NOT ILIKE '%miss%') AS goal,
      min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%red%' OR detail ILIKE 'second yellow%')) AS red
    FROM match_events WHERE fixture_id = ANY($1::int[]) GROUP BY 1`, [ids])) {
  const m = byId.get(r.id); m.goal = r.goal; m.red = r.red ?? Infinity;
}
for (let i = 0; i < ids.length; i += 200) for (const r of await q(`SELECT fixture_id::int AS id, elapsed::int AS e, min(extract(epoch FROM recorded_at))::float8 AS t,
      max(COALESCE(home_sot,0) + COALESCE(away_sot,0))::int AS sot, max(COALESCE(home_shots,0) + COALESCE(away_shots,0))::int AS shots,
      max(COALESCE(home_corners,0) + COALESCE(away_corners,0))::int AS cor, bool_or(home_shots IS NOT NULL OR home_sot IS NOT NULL) AS has
    FROM live_stats WHERE fixture_id = ANY($1::int[]) AND elapsed BETWEEN 1 AND 90 GROUP BY 1, 2`, [ids.slice(i, i + 200)])) {
  const m = byId.get(r.id), s = r.t - m.k0;
  if (s < -300 || s > 3 * 3600) continue;                    // scris mai târziu sau meci mutat: nu e ora minutului
  m.at.set(r.e, s);
  if (r.has) m.st.set(r.e, { pts: 3 * r.sot + Math.max(r.shots - r.sot, 0) + r.cor, sot: r.sot });
}
await db.end();

const real = M.filter(m => m.at.size >= 40), usual = new Map();
for (let k = 1; k <= 90; k++) { const v = med(real.map(m => m.at.get(k)).filter(x => x != null)); if (v != null) usual.set(k, v); }
const timeOf = (m, k) => {
  if (k === HALF) { const b = timeOf(m, 46); return b == null ? null : b - 300; }
  if (m.at.size < 40) return usual.get(k) ?? null;
  for (let d = 0; d <= 2; d++) if (m.at.has(k - d)) return m.at.get(k - d) + 60 * d;
  return null;
};
const priceAt = (m, t) => { const i = m.secs.findLastIndex(s => s <= t); return i >= 0 && t - m.secs[i] <= 2 * m.bucket ? m.prices[i] : null; };
const statAt = (m, k) => { for (let d = 0; d <= 2; d++) if (m.st.has(k - d)) return m.st.get(k - d); return null; };
const goalByPrice = m => { let i = m.prices.length; while (i > 0 && m.prices[i - 1] >= 0.97) i--; return i < m.prices.length ? m.secs[i] : null; };
const KS = []; for (let k = 5; k <= 80; k++) { KS.push(k); if (k === 45) KS.push(HALF); }

let unknown = 0;
const G = [];
for (const m of M) {
  m.win = m.g > 0;
  const jump = m.win ? goalByPrice(m) : null;
  if (m.win && m.goal == null && jump == null) { unknown++; continue; }
  m.goalT = jump ?? (m.goal != null ? timeOf(m, Math.min(m.goal, 90)) : null);
  for (const k of KS) {
    if ((m.win && m.goal != null && m.goal <= k) || m.red <= k) break;
    const t = timeOf(m, k); if (t == null) continue;
    // Prețul care a sărit deja din cauza golului nu are voie în măsură. Minutul golului știut: se ia prețul de dinainte de salt,
    // iar meciul rămâne (altfel ar lipsi tocmai câștigurile rapide). Gol știut doar din preț: ne oprim cu un interval mai devreme.
    const edge = m.goalT == null ? Infinity : m.goalT - m.bucket;
    if (t >= edge && (m.goal == null || t >= edge + 2 * m.bucket)) break;
    const p = priceAt(m, Math.min(t, edge - 1)); if (p == null || p < 0.03 || p > 0.985) continue;
    const kk = Math.floor(k), a = statAt(m, kk), b = statAt(m, kk - 10), t0 = timeOf(m, kk - 10);
    // Martorul „piața” vede doar intervale încheiate înainte de t: nimic din viitor.
    const w1 = priceAt(m, Math.min(t - m.bucket, edge - 1)), w0 = t0 == null ? null : priceAt(m, t0 - m.bucket);
    m.path.push({ k, t, p, act: a && b ? a.pts - b.pts : null, sot: a && b ? a.sot - b.sot : null, move: w1 == null || w0 == null ? null : w1 - w0 });
  }
  // Prețul PLĂTIT: unul care urcă în următoarele 5 minute, tot la 0-0, era fals (oferte puține). Martorul de mai sus nu folosește asta.
  const raw = m.path.map(x => x.p);
  m.path.forEach((x, i) => { for (let j = i + 1; j < raw.length && m.path[j].t - x.t <= 300; j++) x.p = Math.max(x.p, raw[j]); });
  const early = [-300, -120, 0, 60, 120, 180].map(t => priceAt(m, t)).filter(p => p != null && p < 0.995);
  if (early.length && Math.max(...early) >= 0.8) G.push(m);
}
// Cât scade de obicei prețul în 10 minute, la fiecare minut.
const normal = new Map();
for (const k of KS) { const v = med(G.flatMap(m => m.path.filter(x => Math.abs(x.k - k) <= 2 && x.move != null).map(x => x.move))); if (v != null) normal.set(k, v); }
const ok = x => x.k >= A && x.k <= B && x.act != null && x.move != null;     // aceleași momente pentru toate regulile
const RULES = [
  ['orice meci 0-0', () => true],
  ['AZI: actiune', x => x.act > 0],
  ['actiune + SOT', x => x.act > 0 && x.sot > 0],
  ['DOI MARTORI', x => x.act > 0 && x.move >= 0],
  ['doi, mai usor', x => x.act > 0 && x.move > normal.get(x.k)],
  ['martorul zice NU', x => x.act > 0 && x.move < 0],
  ['doar piata', x => x.move >= 0],
];
const cost = p0 => { const p = Math.min(p0 + SLIP, 0.99); return p + 0.05 * p * (1 - p); };

console.log(`DOI MARTORI | ${FROM} -> ${M.length ? new Date(M.at(-1).ko).toISOString().slice(0, 10) : '-'} | minutele ${A}-${B}`);
console.log(`meciuri cu pret ${M.length} | piata adevarata ${G.length} | cu statistici si pret pe 10 min ${G.filter(m => m.path.some(ok)).length} | gol necunoscut ${unknown} | pret la 1 min ${G.filter(m => m.bucket === 60).length}`);
console.log('scaderea obisnuita in 10 min (centi): ' + [20, 30, 40, 55, 65, 75].map(k => `min ${k}: ${normal.has(k) ? pc(normal.get(k)) : '-'}`).join(' | '));

const HEAD = ''.padEnd(18) + 'pariuri  0-0  0-0%    permis%  pret  minut';
function line(name, o) {
  const n = o.length; if (n < 5) { console.log(name.padEnd(18) + pad(n, 7) + '  prea putine'); return; }
  const z = o.filter(x => !x.win).length;
  console.log(name.padEnd(18) + pad(n, 7) + pad(z, 5) + pad(pc(z / n), 6) + pad(pc(1 - avg(o.map(x => x.cost)) / SELL), 11) + pad(pc(avg(o.map(x => x.p))), 6) + pad(Math.round(avg(o.map(x => x.k))), 7));
}
// 1. Fiecare meci o dată: primul moment în care regula spune da.
const firstBuy = (list, rule, max) => list.flatMap(m => { const x = m.path.find(s => ok(s) && s.p + SLIP <= max + 1e-6 && rule(s)); return x ? [{ win: m.win, p: x.p + SLIP, cost: cost(x.p), k: x.k }] : []; });
for (const [lam, max] of [[2.75, .92], [3, .92], [3, .88]]) {
  console.log(`\n1. PRIMUL DA, lambda ${lam}+, BUY ${Math.round(max * 100)}c\n${HEAD}`);
  for (const [name, rule] of RULES) line(name, firstBuy(G.filter(m => m.l >= lam), rule, max));
}
// 2. Trei boți pe rând, din minut în minut: cea mai multă acțiune, apoi meciul mai nou; cel puțin două meciuri bune după regulile de azi.
function bots(list, rule, max, n = 3) {
  const slots = new Map();
  for (const m of list) { const seen = new Set(); for (const s of m.path) if (ok(s) && s.act > 0 && s.p + SLIP <= max + 1e-6) {
    const x = Math.floor((m.k0 + s.t) / 60); if (seen.has(x)) continue; seen.add(x); (slots.get(x) || slots.set(x, []).get(x)).push({ m, s });
  } }
  const free = Array(n).fill(0), used = new Set(), out = [];
  for (const x of [...slots.keys()].sort((a, b) => a - b)) {
    const cand = slots.get(x).filter(c => !used.has(c.m.id)), i = free.findIndex(f => f <= x * 60);
    if (i < 0 || cand.length < 2) continue;
    const best = cand.filter(c => rule(c.s)).sort((a, b) => b.s.act - a.s.act || a.s.k - b.s.k)[0];
    if (!best) continue;
    const { m, s } = best; used.add(m.id);
    free[i] = m.k0 + Math.max(m.win ? (m.goalT ?? 6900) + 60 : (timeOf(m, 90) ?? 6900) + 420, s.t + 60);
    out.push({ win: m.win, p: s.p + SLIP, cost: cost(s.p), k: s.k });
  }
  return out;
}
for (const [lam, max] of [[2.75, .92], [3, .92]]) {
  console.log(`\n2. TREI BOTI, lambda ${lam}+, BUY ${Math.round(max * 100)}c\n${HEAD}`);
  for (const [name, rule] of RULES.slice(1, 5)) line(name, bots(G.filter(m => m.l >= lam), rule, max));
}
// 3. Proba dreaptă: aceleași momente (din 5 în 5 minute), da față de nu, peste ce spune deja prețul. Marja se ia pe meciuri, nu pe minute.
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
console.log('\n3. PESTE CE STIE PRETUL (goluri reale minus pret, in puncte; + = regula stie ceva in plus)');
for (const [name, rule] of [['piata rezista', x => x.move >= 0], ['mai usor', x => x.move > normal.get(x.k)], ['sut pe poarta', x => x.sot > 0]]) {
  const per = G.filter(m => m.l >= 2.75).map(m => m.path.filter(x => ok(x) && x.act > 0 && x.k % 5 === 0).map(x => ({ yes: rule(x), r: (m.win ? 1 : 0) - x.p }))).filter(a => a.length);
  const diff = list => { const s = [[0, 0], [0, 0]]; for (const a of list) for (const x of a) { s[+x.yes][0] += x.r; s[+x.yes][1]++; } return s[0][1] && s[1][1] ? [s[1][0] / s[1][1], s[0][0] / s[0][1]] : null; };
  const d = diff(per); if (!d) { console.log(name.padEnd(16) + 'prea putine'); continue; }
  const boot = Array.from({ length: 1000 }, () => { const r = diff(per.map(() => per[Math.floor(rnd() * per.length)])); return r ? r[0] - r[1] : 0; }).sort((a, b) => a - b);
  const yes = per.flat().filter(x => x.yes).length;
  console.log(`${name.padEnd(16)}da ${pc(d[0])} | nu ${pc(d[1])} | diferenta ${pc(d[0] - d[1])} (intre ${pc(boot[25])} si ${pc(boot[974])}) | momente da ${yes} din ${per.flat().length}, meciuri ${per.length}`);
}
console.log('\n0-0% sub   permis% = bine. GATA, nu s-a scris nimic.');
