// Merită vânzarea la 99,5c în loc de 99c? (Vlad, 01.01.2027) DOAR citește baza; nu intră în λ/ML.
// Rulare, din /root/scannerv2: node scripts/measure-vanzare.mjs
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

console.log(`VANZAREA LA 99,5c | ${FROM} -> ${M.length ? new Date(M.at(-1).ko).toISOString().slice(0, 10) : '-'} | minutele ${A}-${B}`);
console.log(`piata adevarata ${G.length} | 0-0 si cumparabile dupa minutul ${A}: ${G.filter(m => m.path.some(live)).length}, din care fara statistici ${G.filter(m => m.path.some(live) && !m.path.some(x => live(x) && x.act != null)).length}`);


// Cumpărare ca azi (primul moment bun), apoi vânzare la nivelul S: se vinde când prețul de după cumpărare atinge S (sever: trece de el
// cu 0,2c); dacă nu, meciul cu gol se încasează la 1$ la final, iar 0-0 pierde. Un gol anulat de VAR se vede ca vârf la un meci 0-0.
const once = (list, pass, max) => list.flatMap(m => { const s = m.path.find(x => pass(x) && x.p + SLIP <= max + 1e-6); return s ? [{ m, s, cost: nowCost(s.p) }] : []; });
const soldAt = (x, S) => { const i = x.m.secs.findIndex((s, j) => s > x.s.t && x.m.prices[j] >= S - 1e-5); return i < 0 ? null : x.m.secs[i]; };
for (const [lam, max] of [[3, .92], [3, .88], [2.75, .92]]) {
  const o = once(G.filter(m => m.l >= lam), live, max), first = o.map(x => soldAt(x, .99));
  console.log(`\nlambda ${lam}+, BUY ${Math.round(max * 100)}c, ${o.length} pariuri de 10$, 0-0: ${o.filter(x => !x.m.win).length}\n${''.padEnd(18)}castig$  la 100$  vandute  la final 1$  vandute la gol anulat  asteptare dupa 99c: jumatate / 90%`);
  let ref = null;
  for (const [name, S, gap] of [['99c', .99, 0], ['99,5c', .995, 0], ['99,5c sever', .995, .002], ['99,9c', .999, 0], ['1$, la final', 2, 0]]) {
    const at = o.map(x => soldAt(x, S + gap)), r = o.map((x, i) => (at[i] != null ? S : x.m.win ? 1 : 0) / x.cost - 1);
    const lag = at.map((t, i) => t != null && first[i] != null ? (t - first[i]) / 60 : null).filter(v => v != null).sort((a, b) => a - b);
    ref ??= r; const diff = r.map((v, i) => v - ref[i]), mean = avg(diff), sd = Math.sqrt(avg(diff.map(v => (v - mean) ** 2)));
    console.log(name.padEnd(18) + pad(f1(10 * sum(r)), 7) + pad(f1(100 * avg(r)), 9) + pad(at.filter(t => t != null).length, 9) + pad(o.filter((x, i) => at[i] == null && x.m.win).length, 13)
      + pad(o.filter((x, i) => at[i] != null && !x.m.win).length, 12) + (lag.length ? `            ${f1(lag[lag.length >> 1])} / ${f1(lag[Math.floor(lag.length * .9)])} min` : '                      ')
      + `   fata de 99c ${f1(10 * sum(diff))} (${f1(10 * 1.96 * sd * Math.sqrt(o.length))})`);
  }
}
console.log('\nGATA, nu s-a scris nimic.');
