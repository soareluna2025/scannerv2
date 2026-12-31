// Cât ieșeau boții în decembrie cu setările de acum? (Vlad, 01.01.2027) DOAR citește baza; nu intră în λ/ML.
// Rulare, din /root/scannerv2: node scripts/simuleaza-boti.mjs
import dotenv from 'dotenv';
import pg from 'pg';
import { readFileSync } from 'node:fs';

dotenv.config({ path: '/root/scannerv2/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000 -c max_parallel_workers_per_gather=0' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;
const FROM = '2026-12-01', SELL = 0.99, SLIP = 0.01, HALF = 45.5, A = 15, B = 75;
const med = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const pad = (v, n) => String(v).padStart(n), pc = v => (100 * v).toFixed(1), avg = a => a.reduce((s, x) => s + x, 0) / a.length;

const M = (await q(`SELECT p.fixture_id::int AS id, p.bucket_s AS bucket, p.secs, p.prices, h.match_date AS ko,
      (v.lambda_home + v.lambda_away)::float8 AS l, h.league_id::int AS lg, (h.home_goals + h.away_goals)::int AS g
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
const T = (await q('SELECT min_lambda::float8 AS lam, no_cups, no_risk FROM transmit_settings WHERE id=1'))[0] ?? { lam: 3, no_cups: false, no_risk: false };
await db.end();
for (const m of M) if (m.st.size) m.st.set(0, { pts: 0, sot: 0 });     // la minutul 0 orice meci are 0 puncte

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

// Setările: din bot (BOT, trecute mai jos sau prin variabila de mediu) și din Ponturi (λ, cupe, risc 0-0, citite din bază).
const BOT = { buy: .92, sell: .997, first: 10, last: 55, start: 100, stakes: ['tot', 10, 10], ...JSON.parse(process.env.BOT || '{}') };
const ex = JSON.parse(readFileSync((process.env.SCANNER_DIR || '/root/scannerv2') + '/public/over05_exclusions.json', 'utf8'));
T.lam = Math.max(3, T.lam ?? 3);     // Vlad: lambda 3 minim
const cups = new Set(ex.cups), risk = new Set(ex.risk_leagues), GAP = 60, LEAST = 5;     // Polymarket: cel puțin 5 acțiuni
const L = G.filter(m => m.l >= T.lam && !(T.no_cups && cups.has(m.lg)) && !(T.no_risk && risk.has(m.lg)));
const costOf = p0 => { const p = Math.min(p0 + SLIP, 0.99); return p + 0.05 * p * (1 - p); };
const pass = x => x.k >= BOT.first && x.k < BOT.last && x.act != null && x.act > 0 && x.p + SLIP <= BOT.buy + 1e-6;
const endOf = (m, s) => { const i = m.secs.findIndex((t, j) => t > s.t && m.prices[j] >= BOT.sell - 1e-5);
  return m.k0 + (i >= 0 ? Math.max(m.secs[i], s.t + 60) : (timeOf(m, 90) ?? 6900) + 420); };
const soldIn = (m, s) => m.prices.some((p, j) => m.secs[j] > s.t && p >= BOT.sell - 1e-5);
// Pe zile: meciurile bune în fiecare minut.
const days = new Map();
for (const m of L) { const d = new Date(m.k0 * 1000).toISOString().slice(0, 10), seen = new Set();
  if (!days.has(d)) days.set(d, new Map());
  for (const s of m.path) if (pass(s)) { const x = Math.floor((m.k0 + s.t) / 60); if (seen.has(x)) continue; seen.add(x); const D = days.get(d); (D.get(x) || D.set(x, []).get(x)).push({ m, s }); } }
const order = [...days.keys()].sort();
function play(list, stakes) {
  const B = stakes.map((stake, i) => ({ name: 'ABC'[i] ?? String(i + 1), stake, money: BOT.start, free: -1, last: -1, bets: 0, zero: 0, low: BOT.start, dead: null })), log = [];
  list.forEach((d, n) => {
    const used = new Set(); for (const b of B) b.free = -1; let lastBuy = -1e9;
    for (const [x, all] of [...days.get(d)].sort((a, b) => a[0] - b[0])) {
      if (x * 60 - lastBuy < GAP) continue;
      const cand = all.filter(c => !used.has(c.m.id)); if (cand.length < 2) continue;
      const c = cand.sort((a, b) => b.s.act - a.s.act || a.s.k - b.s.k || b.m.l - a.m.l)[0], cost = costOf(c.s.p);
      const b = B.filter(b => b.free <= x * 60 && (b.stake === 'tot' ? b.money : b.money >= b.stake ? b.stake : 0) >= LEAST * cost).sort((p, q) => p.last - q.last)[0];
      if (!b) continue;
      const put = b.stake === 'tot' ? b.money : b.stake, won = c.m.win || soldIn(c.m, c.s), back = won ? put / cost * BOT.sell : 0;
      used.add(c.m.id); lastBuy = x * 60; b.last = n * 1e6 + x % 1440; b.free = endOf(c.m, c.s);
      b.money += back - put; b.bets++; if (!won) b.zero++; b.low = Math.min(b.low, b.money);
      if (b.money < LEAST * .92 || (b.stake !== 'tot' && b.money < b.stake)) b.dead ??= d;
      log.push({ d, b: b.name, k: c.s.k, p: c.s.p + SLIP, won, money: b.money });
    }
  });
  return { B, log, total: B.reduce((s, b) => s + b.money, 0) };
}
const $ = v => v.toFixed(1), START = BOT.start * BOT.stakes.length;
console.log(`TREI BOTI CU ${BOT.start}$ | ${order[0]} -> ${order.at(-1)} | BUY ${pc(BOT.buy)}c SELL ${pc(BOT.sell)}c minutele ${BOT.first}-${BOT.last} | Ponturi: lambda ${T.lam}+, fara cupe ${T.no_cups ? 'da' : 'nu'}, fara risc ${T.no_risk ? 'da' : 'nu'}`);
console.log(`meciuri dupa filtre ${L.length}, cu statistici ${L.filter(m => m.st.size > 1).length}, cumparabile vreodata ${L.filter(m => m.path.some(pass)).length} | zile ${order.length}`);
let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const PLANS = [['CUM E ACUM', BOT.stakes], ['toti cu 10$ fix', [10, 10, 10]], ['toti cu 20$ fix', [20, 20, 20]], ['toti cu tot soldul', ['tot', 'tot', 'tot']]];
for (const [name, stakes] of PLANS) {
  const r = play(order, stakes);
  console.log(`\n${name}: ${START}$ -> ${$(r.total)}$ (${r.total >= START ? '+' : ''}${$(r.total - START)}$)`);
  for (const b of r.B) console.log(`  Bot ${b.name} (${b.stake === 'tot' ? 'tot soldul' : b.stake + '$ fix'}): ${b.bets} pariuri, ${b.zero} cu 0-0, final ${$(b.money)}$, cel mai jos ${$(b.low)}$${b.dead ? ', ramas fara bani ' + b.dead : ''}`);
  // Alte luni posibile, din aceleași zile trase la sorți: cât de mult ține de noroc.
  const alt = Array.from({ length: 2000 }, () => play(order.map(() => order[Math.floor(rnd() * order.length)]), stakes).total - START).sort((a, b) => a - b), at = f => $(alt[Math.floor(alt.length * f)]);
  console.log(`  luni la sorti: jumatate din ele intre ${at(.25)}$ si ${at(.75)}$, 95% intre ${at(.025)}$ si ${at(.975)}$, pe plus ${pc(alt.filter(v => v > 0).length / alt.length)}%`);
}
console.log('\nPARIURILE, cum e acum (ziua, bot, minut, pret, rezultat, soldul botului):');
for (const x of play(order, BOT.stakes).log) console.log(`${x.d.slice(5)} ${x.b} min ${pad(Math.floor(x.k), 2)} ${pad(pc(x.p), 5)}c ${x.won ? 'gol' : '0-0 !!'} ${$(x.money)}$`);
console.log('\nGATA, nu s-a scris nimic.');
