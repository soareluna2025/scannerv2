// Două întrebări (Vlad, 01.01.2027): A) meciul cu cele mai multe puncte în ultimele 10 minute iese mai bine decât cel mai nou sau
// unul la întâmplare? B) botul răbdător (ordin sub piață, așteaptă) față de cel de azi (cumpără imediat). DOAR citește baza; nu intră în λ/ML.
// Rulare, din /root/scannerv2: node scripts/measure-ordine-rabdare.mjs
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

const live = x => x.k >= A && x.k <= B, known = x => live(x) && x.act != null && x.act > 0;
const feeOf = p => 0.05 * p * (1 - p), nowCost = p0 => { const p = Math.min(p0 + SLIP, 0.99); return p + feeOf(p); };
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const range = a => { const b = [...a].sort((x, y) => x - y); return [b[Math.floor(b.length * .025)], b[Math.floor(b.length * .975)]]; };
const f1 = v => v.toFixed(1), sum = a => a.reduce((s, x) => s + x, 0);
const deadline = m => m.k0 + (m.win ? (m.goalT ?? 6900) + 60 : (timeOf(m, 90) ?? 6900) + 420);

console.log(`ORDINE SI RABDARE | ${FROM} -> ${M.length ? new Date(M.at(-1).ko).toISOString().slice(0, 10) : '-'} | minutele ${A}-${B}`);
console.log(`piata adevarata ${G.length} | 0-0 si cumparabile dupa minutul ${A}: ${G.filter(m => m.path.some(live)).length}, din care fara statistici ${G.filter(m => m.path.some(live) && !m.path.some(x => live(x) && x.act != null)).length}`);

// A. ORDINEA
const ORDERS = [
  ['cele mai multe puncte', (a, b) => b.s.act - a.s.act || a.s.k - b.s.k],
  ['cel mai nou meci', (a, b) => a.s.k - b.s.k || a.r - b.r],
  ['cele mai putine puncte', (a, b) => a.s.act - b.s.act || a.s.k - b.s.k],
  ['la intamplare', (a, b) => a.r - b.r],
];
function slotsOf(list, pass, max) {
  const out = new Map();
  for (const m of list) { const seen = new Set(); for (const s of m.path) if (pass(s) && s.p + SLIP <= max + 1e-6) {
    const x = Math.floor((m.k0 + s.t) / 60); if (seen.has(x)) continue; seen.add(x); (out.get(x) || out.set(x, []).get(x)).push({ m, s });
  } }
  return [...out].sort((a, b) => a[0] - b[0]);
}
function bots(slots, order, n = 3) {
  const free = Array(n).fill(0), used = new Set(), out = [];
  for (const [x, all] of slots) {
    const cand = all.filter(c => !used.has(c.m.id)), i = free.findIndex(f => f <= x * 60);
    if (i < 0 || cand.length < 2) continue;
    const { m, s } = cand.map(c => ({ ...c, r: rnd() })).sort(order)[0];
    used.add(m.id); free[i] = Math.max(deadline(m), x * 60 + 60);
    out.push({ win: m.win, cost: nowCost(s.p), r: (m.win ? SELL : 0) / nowCost(s.p) - 1 });
  }
  return out;
}
for (const [lam, max] of [[2.75, .92], [3, .92]]) {
  const list = G.filter(m => m.l >= lam), slots = slotsOf(list, known, max);
  console.log(`\nA. CE MECI IA BOTUL, trei boti, lambda ${lam}+, BUY ${Math.round(max * 100)}c\n${''.padEnd(24)}pariuri   0-0   0-0%  permis%`);
  for (const [name, order] of ORDERS) {
    const runs = Array.from({ length: name === 'la intamplare' ? 300 : 1 }, () => bots(slots, order)).filter(o => o.length);
    if (!runs.length) { console.log(name.padEnd(24) + 'prea putine'); continue; }
    const z = runs.map(o => o.filter(x => !x.win).length / o.length);
    console.log(name.padEnd(24) + pad(f1(avg(runs.map(o => o.length))), 7) + pad(f1(avg(runs.map(o => o.filter(x => !x.win).length))), 6) + pad(pc(avg(z)), 7)
      + pad(pc(avg(runs.map(o => 1 - avg(o.map(x => x.cost)) / SELL))), 9) + (runs.length > 1 ? `   (norocul singur da intre ${pc(range(z)[0])} si ${pc(range(z)[1])})` : ''));
  }
  // Toate momentele cu cel puțin două meciuri, nu doar cele prinse de boți: primul din listă față de media celorlalte.
  const duel = (key) => {
    const per = new Map();
    for (const [x, all] of slots) { if (x % 5 || all.length < 2) continue;
      const v = all.map(key), hi = Math.max(...v), top = all.filter((_, i) => v[i] === hi), rest = all.filter((_, i) => v[i] !== hi); if (!rest.length) continue;
      const val = c => avg(c.map(y => (y.m.win ? 1 : 0) - y.s.p)), day = Math.floor(x / 1440); (per.get(day) || per.set(day, []).get(day)).push(val(top) - val(rest)); }
    const days = [...per.values()]; if (days.length < 5) return null;
    const boot = range(Array.from({ length: 1000 }, () => { const a = Array.from(days, () => days[Math.floor(rnd() * days.length)]).flat(); return avg(a); }));
    return { d: avg(days.flat()), boot, n: days.flat().length, days: days.length };
  };
  for (const [name, key] of [['mai multe puncte', c => c.s.act], ['meciul mai nou', c => -c.s.k]]) {
    const d = duel(key); console.log(d ? `primul fata de ceilalti, ${name}: ${pc(d.d)} puncte peste pret (intre ${pc(d.boot[0])} si ${pc(d.boot[1])}) | ${d.n} comparatii, ${d.days} zile` : `${name}: prea putine comparatii`);
  }
}
// Meciurile pe care regula de azi nu le poate cumpăra fiindcă nu au statistici: sunt mai rele?
console.log(`\nA2. CU SI FARA STATISTICI, lambda 2.75+, BUY 92c, fiecare meci o data\n${''.padEnd(24)}pariuri   0-0   0-0%  permis%`);
const once = (list, pass, max) => list.flatMap(m => { const s = m.path.find(x => pass(x) && x.p + SLIP <= max + 1e-6); return s ? [{ m, s, win: m.win, cost: nowCost(s.p) }] : []; });
const has = m => m.path.some(x => live(x) && x.act != null);
for (const [name, list, pass] of [['cu statistici', G.filter(has), live], ['fara statistici', G.filter(m => !has(m)), live]]) {
  const o = once(list.filter(m => m.l >= 2.75), pass, .92), z = o.filter(x => !x.win).length;
  console.log(name.padEnd(24) + (o.length < 5 ? pad(o.length, 7) + '  prea putine' : pad(o.length, 7) + pad(z, 6) + pad(pc(z / o.length), 7) + pad(pc(1 - avg(o.map(x => x.cost)) / SELL), 9)));
}

// B. RABDAREA. Același meci, același moment: cumpără acum sau pune ordin cu d sub piață și așteaptă W minute (golul sau roșul îl retrage).
// sever = piața trebuie să treacă de ordin cu SLIP; bland = ajunge să îl atingă. Adevărul e între ele.
const wait = (m, s, d, W, gap) => m.path.find(x => x.t > s.t && x.t <= s.t + W * 60 && x.k <= B && x.p <= s.p - d - gap + 1e-6);
const GAIN = 10;
for (const [lam, max] of [[2.75, .92], [3, .92], [3, .88]]) {
  const o = once(G.filter(m => m.l >= lam), x => live(x), max);
  console.log(`\nB. RABDAREA, lambda ${lam}+, BUY ${Math.round(max * 100)}c, ${o.length} meciuri, ${GAIN}$ pe pariu\n${''.padEnd(24)}prinse   0-0  goluri ratate  castig$ iesire 99c / 1$   fata de azi (marja)  la 100$ jucati`);
  const base = o.map(x => (x.win ? SELL : 0) / x.cost - 1), gain = (a) => f1(GAIN * sum(a));
  console.log('azi, imediat'.padEnd(24) + pad(o.length, 6) + pad(o.filter(x => !x.win).length, 6) + pad('-', 12) + pad(gain(base), 16) + ' / ' + gain(o.map(x => (x.win ? 1 : 0) / x.cost - 1)) + pad(f1(100 * avg(base)), 34));
  for (const [d, W] of [[0, 15], [.01, 15], [.02, 30], [.04, 60]]) for (const [how, gap] of [['sever', SLIP], ['bland', 0]]) {
    if (d === 0 && gap === 0) continue;
    const hit = o.map(x => wait(x.m, x.s, d, W, gap)), res = pay => o.map((x, i) => hit[i] ? (x.win ? pay : 0) / (x.s.p - d) - 1 : 0), r = res(SELL);
    const diff = r.map((v, i) => v - base[i]), mean = avg(diff), sd = Math.sqrt(sum(diff.map(v => (v - mean) ** 2)) / Math.max(1, diff.length - 1));
    console.log(`-${Math.round(d * 100)}c, ${W} min, ${how}`.padEnd(24) + pad(hit.filter(Boolean).length, 6) + pad(o.filter((x, i) => hit[i] && !x.win).length, 6) + pad(o.filter((x, i) => !hit[i] && x.win).length, 12)
      + pad(gain(r), 16) + ' / ' + gain(res(1)).padEnd(8) + pad(f1(GAIN * mean * o.length), 8) + ` (${f1(GAIN * 1.96 * sd * Math.sqrt(o.length))})` + pad(f1(100 * sum(r) / Math.max(1, hit.filter(Boolean).length)), 10));
  }
}
// Ieșirea: după gol, cât urcă prețul în primele 10 minute?
const after = G.filter(m => m.win && m.goalT != null && m.goalT < 5400).map(m => { const a = m.prices.filter((_, i) => m.secs[i] >= m.goalT && m.secs[i] <= m.goalT + 600); return a.length ? Math.max(...a) : null; }).filter(v => v != null);
if (after.length) console.log(`\nIESIREA: in 10 minute dupa gol pretul ajunge la 99,5c+ in ${pc(after.filter(v => v >= .995).length / after.length)}% din ${after.length} meciuri, la 99,9c+ in ${pc(after.filter(v => v >= .9985).length / after.length)}%`);
console.log('\n0-0% sub permis% = pe plus. GATA, nu s-a scris nimic.');
