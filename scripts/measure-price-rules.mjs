// „Masoara regulile” (Vlad, 28.12.2026): ce se intampla cu regulile botului pe meciuri jucate, cu preturile Polymarket salvate. DOAR citeste.
// Merge si din /tmp: node measure-price-rules.mjs. Pret de cumparare = pretul observat + 1 cent (nu stim sigur ca e pretul de cumparare); castigat = vandut la 99c.
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
if (!process.env.POSTGRES_URL) req('dotenv').config({ path: APP + '/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=120000' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;

const NEVER = 999, LAST = 80, SELL = 0.99, STEP = 0.01;
const [st] = await q(`SELECT count(*)::int n, count(*) FILTER (WHERE cardinality(secs) > 0)::int cu, count(*) FILTER (WHERE bucket_s = 60 AND cardinality(secs) > 0)::int fin FROM polymarket_price_history`);
console.log(`Salvate: ${st.n} meciuri, ${st.cu} cu pret (${st.fin} la minut, restul din 5 in 5 minute)`);

const base = await q(`SELECT h.fixture_id::int id, h.secs, h.prices, h.bucket_s, h.volume, a.match_date, a.home_goals + a.away_goals AS goals, (v.lambda_home + v.lambda_away)::float AS lam
  FROM polymarket_price_history h JOIN fixtures_history a ON a.fixture_id = h.fixture_id AND a.status_short IN ('FT','AET','PEN') AND a.home_goals IS NOT NULL AND a.away_goals IS NOT NULL
  LEFT JOIN lambda_v2 v ON v.fixture_id = h.fixture_id WHERE cardinality(h.secs) > 0`);
const ids = base.map(r => r.id), ev = new Map(), live = new Map();
for (const r of await q(`SELECT fixture_id::int id, min(elapsed) FILTER (WHERE type = 'Goal' AND detail NOT ILIKE '%missed%') AS goal,
    min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%red%' OR detail ILIKE '%second yellow%')) AS red FROM match_events WHERE fixture_id = ANY($1::int[]) GROUP BY 1`, [ids])) ev.set(r.id, r);
for (let i = 0; i < ids.length; i += 200) {
  for (const r of await q(`SELECT fixture_id::int id, elapsed, min(extract(epoch FROM recorded_at))::float t, max(home_goals + away_goals) g,
      max(3 * (home_sot + away_sot) + greatest(home_shots + away_shots - home_sot - away_sot, 0) + home_corners + away_corners) pts
      FROM live_stats WHERE fixture_id = ANY($1::int[]) AND elapsed BETWEEN 1 AND 90 GROUP BY 1, 2`, [ids.slice(i, i + 200)])) {
    if (!live.has(r.id)) live.set(r.id, new Map());
    live.get(r.id).set(r.elapsed, r);
  }
}
await db.end();

// Volumul final NU se foloseste la alegerea meciurilor: la un 0-0 se tranzactioneaza pana la sfarsit, la un gol in minutul 5 se opreste, deci ar pastra mai ales 0-0-urile.
// In schimb: pretul din primele 5 minute trebuie sa fie unul de piata adevarata (80-99c), lucru stiut inainte de rezultat.
const drop = { start: 0, fara_minut: 0 }, M = [], VOL = [[0, 0], [0, 0]];
let clock = 0;
for (const r of base) {
  const big = +(r.volume >= 1000); VOL[big][0]++; if (!r.goals) VOL[big][1]++;
  const e = ev.get(r.id), l = live.get(r.id), kick = new Date(r.match_date).getTime() / 1000;
  let goal = NEVER;
  if (r.goals > 0) {
    const seen = l ? [...l.values()].filter(x => x.g > 0).map(x => x.elapsed) : [];
    goal = Math.min(e?.goal ?? NEVER, seen.length ? Math.min(...seen) : NEVER);
    if (goal === NEVER) { drop.fara_minut++; continue; }                       // s-a dat gol, dar nu stim cand
  }
  if (l && l.size > 20) clock++;
  // Ora reala a fiecarui minut din datele live; unde lipseste: ora de start, plus 17 minute dupa pauza.
  const at = m => { const x = l?.get(m); const t = x ? x.t - kick : (m <= 45 ? m : m + 17) * 60; return t > -600 && t < 9000 ? t : (m <= 45 ? m : m + 17) * 60; };
  const price = sec => { let v = null, s = null; for (let i = 0; i < r.secs.length && r.secs[i] <= sec; i++) { v = r.prices[i]; s = r.secs[i]; } return v == null || sec - s > 900 ? null : v; };
  const p = [];
  for (let m = 1; m <= LAST; m++) p[m] = m < goal && m < (e?.red ?? NEVER) ? price(at(m)) : null;    // null = nu mai e 0-0 fara rosu, sau nu avem pret
  // La 0-0 pretul scade cu minutul. Un pret care urca peste 5 minute, tot la 0-0, era fals (oferte putine la start): il luam pe cel mai mare.
  const raw = p.slice();
  for (let m = 1; m <= LAST; m++) if (raw[m] != null) for (let k = m + 1; k <= Math.min(m + 5, LAST) && raw[k] != null; k++) p[m] = Math.max(p[m], raw[k]);
  const early = [0, 1, 2, 3, 4, 5].map(m => price(at(m) || 0)).filter(x => x != null), open = goal <= 5 ? price(0) : early.length ? Math.max(...early) : null;
  if (open == null || open < 0.80 || open > 0.99) { drop.start++; continue; }
  // la pauza: 8 minute dupa ultimul minut al primei reprize
  p.ht = goal > 45 && (e?.red ?? NEVER) > 45 ? price(l?.get(46) ? at(46) - 420 : 53 * 60) : null;
  const avg = m => { for (let k = m; k > m - 6 && k > 0; k--) { const x = l?.get(k); if (x?.pts != null) return Number(x.pts) / Math.max(k, 15); } return null; };
  M.push({ y: r.goals > 0, p, lam: r.lam, avg });
}
console.log(`In calcul: ${M.length} meciuri (scoase: ${drop.start} fara pret adevarat la start, ${drop.fara_minut} fara minutul golului); ora reala a minutelor la ${clock}`);
console.log(`Terminate 0-0: ${M.filter(m => !m.y).length} (${(100 * M.filter(m => !m.y).length / M.length).toFixed(1)}%)`);
console.log('Dovada pentru volum: 0-0 la volum sub 1000$ = ' + VOL[0][1] + ' din ' + VOL[0][0] + ' (' + (100 * VOL[0][1] / VOL[0][0]).toFixed(1) + '%), peste = ' + VOL[1][1] + ' din ' + VOL[1][0] + ' (' + (100 * VOL[1][1] / VOL[1][0]).toFixed(1) + '%)');

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
function bets(S, cap, until, floor = 0, from = 1) {
  const out = [];
  for (const m of S) for (let k = from; k < until; k++) {
    if (m.p[k] == null) continue;
    const c = m.p[k] + STEP;
    if (c <= cap + 1e-6 && c >= floor - 1e-6) { out.push({ y: m.y, c, k, avg: m.avg(k) }); break; }
  }
  return out;
}
const pad = (v, n) => String(v).padStart(n);
function line(name, B) {
  if (!B.length) return console.log(name.padEnd(24), 'niciun pariu');
  const r = B.map(b => b.y ? 100 * (SELL / b.c - 1) : -100), a = mean(r), se = B.length > 1 ? Math.sqrt(mean(r.map(x => (x - a) ** 2)) / (B.length - 1)) : 0;
  const w = B.filter(b => b.y).length;
  console.log(name.padEnd(24), pad(B.length, 5), pad(B.length - w, 6), pad((100 * w / B.length).toFixed(1), 7), pad((100 * mean(B.map(b => b.c / SELL))).toFixed(1), 7), pad((100 * mean(B.map(b => b.c))).toFixed(0) + 'c', 6),
    pad((a >= 0 ? '+' : '') + a.toFixed(1), 7), `[${(a - 1.96 * se).toFixed(1)} .. ${(a + 1.96 * se).toFixed(1)}]`);
}
const head = t => console.log(`\n== ${t}\n${''.padEnd(24)} ${pad('par.', 5)} ${pad('pierd.', 6)} ${pad('castig%', 7)} ${pad('nevoie%', 7)} ${pad('pret', 6)} ${pad('la 100$', 7)} marja`);

for (const [title, S] of [['TOATE MECIURILE', M], ['λ PESTE 2,9', M.filter(m => m.lam >= 2.9)]]) {
  console.log(`\n######## ${title}: ${S.length} meciuri`);
  console.log('\n== Cat de corect e pretul, cand e inca 0-0');
  for (const m of [10, 20, 30, 40, 'ht', 50, 60, 70, 80]) {
    const X = S.filter(x => x.p[m] != null && x.p[m] < 0.995 && x.p[m] > 0.02);
    if (X.length) console.log(pad(m === 'ht' ? 'pauza' : m + "'", 6), pad(X.length, 5), 'meciuri | pret mediu', pad((100 * mean(X.map(x => x.p[m]))).toFixed(1), 5), '| gol a venit', pad((100 * mean(X.map(x => +x.y))).toFixed(1), 5) + '%');
  }
  head('Limita de minut (cumpara la cel mult 88c)');
  for (const u of [30, 45, 55, 60, 70, 80]) line('pana la minutul ' + u, bets(S, 0.88, u));
  head('Pretul maxim (pana la minutul 55)');
  for (const c of [0.75, 0.80, 0.85, 0.88, 0.91]) line('cel mult ' + Math.round(c * 100) + 'c', bets(S, c, 55));
  head('Pretul minim (cel mult 88c, pana la minutul 80)');
  for (const f of [0, 0.60, 0.70, 0.80, 0.85]) line(f ? 'cel putin ' + Math.round(f * 100) + 'c' : 'fara minim', bets(S, 0.88, 80, f));
  head('Doar la pauza (cel mult 88c)');
  line('la pauza', S.filter(m => m.p.ht != null && m.p.ht + STEP <= 0.88 + 1e-6 && m.p.ht > 0.02).map(m => ({ y: m.y, c: m.p.ht + STEP })));
  const B = bets(S, 0.88, 55, 0, 15).filter(b => b.avg != null), mid = B.map(b => b.avg).sort((a, b) => a - b)[B.length >> 1];
  head(`Media de actiune la cumparare (88c, minutele 15-55), jumatatea de sus = peste ${mid == null ? '-' : mid.toFixed(2)}`);
  line('media mare', B.filter(b => b.avg >= mid)); line('media mica', B.filter(b => b.avg < mid));
}
console.log('\nCitire: castig% trebuie sa fie peste nevoie%. „la 100$” = rezultatul mediu al unui pariu de 100$. Daca marja trece prin 0, nu e dovedit nici castig, nici pierdere.');
