// Test pe hârtie: botul ca acum (cumpără Over 0.5 la prețul P când piața coboară până la el, la 0-0, înainte de minutul 60, fără
// cartonaș roșu; vinde la 99¢) vs același bot care cumpără doar dacă și formula „Încă un gol” (λ v2 + timpul rămas) spune destul.
// DOAR citește: baza AlohaScan + istoricul public de prețuri Polymarket (5 minute; 1 minut în ultima săptămână). Nu atinge botul.
// Prețurile descărcate rămân în /tmp/pm-prices.json. Usage: node scripts/backtest-bot-price.mjs [/cale/.env]
import fs from 'fs';
import dotenv from 'dotenv';
import pg from 'pg';
import { eachMatch, createHistory } from '../api/utils/live-history.js';

dotenv.config({ path: process.argv[2] || '/root/scannerv2/.env' });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=180000' });
await db.connect();
const q = (t, p) => db.query(t, p), CACHE = '/tmp/pm-prices.json', SELL = .99, LIMIT_MIN = 60;
const M = (await q(`SELECT l.fixture_id AS id, l.slug, h.match_date AS d, h.home_goals AS hg, h.away_goals AS ag, v.lambda_home AS lh, v.lambda_away AS la
    FROM polymarket_links l JOIN fixtures_history h ON h.fixture_id = l.fixture_id JOIN lambda_v2 v ON v.fixture_id = l.fixture_id
    WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL ORDER BY h.match_date`)).rows
  .map(r => ({ ...r, id: Number(r.id), t: Date.parse(r.d) / 1000, l: Number(r.lh) + Number(r.la), y: Number(r.hg) + Number(r.ag) > 0 ? 1 : 0 }));
const red = {};
(await q(`SELECT e.fixture_id, min(e.elapsed) AS m FROM match_events e JOIN lambda_v2 v ON v.fixture_id = e.fixture_id
    WHERE e.type = 'Card' AND (e.detail ILIKE '%red%' OR e.detail ILIKE 'second yellow%') GROUP BY 1`)).rows.forEach(r => { red[r.fixture_id] = Number(r.m); });
const hist = createHistory(), TL = {}, START = Date.parse('2026-12-01T00:00:00Z');
await eachMatch(q, (r, tl) => { if (Date.parse(r.match_date) < START) hist.add(r.h, r.a, tl); else if (tl) TL[r.fixture_id] = tl; });
await db.end();
const rest = hist.rest(), chance = (l, m) => 1 - Math.exp(-l * (m < 1 ? 1 : rest[Math.min(m, 89) - 1] / 100));

// ── Prețurile Polymarket
let C = {}; try { C = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* prima rulare */ }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function j(u) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(u, { signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (r && r.ok) return r.json();
    if (r && r.status !== 429 && r.status < 500) return null;
    await sleep(Math.min(20, Number(r?.headers.get('retry-after')) || 2 ** i) * 1000);
  }
  return null;
}
const parse = v => typeof v === 'string' ? JSON.parse(v) : v;
async function load(m) {
  const ev = await j(`https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(m.slug + '-more-markets')}`);
  // Doar meciul întreg: „<Gazde> vs. <Oaspeți>: O/U 0.5”
  const mk = (ev?.[0]?.markets || []).find(x => { const s = /(.*?)O\/U\s+0\.5\s*$/i.exec(String(x.question || x.groupItemTitle || '')); return s && !/half|1st|2nd|\b[12]h\b/i.test(s[1]) && (!s[1].replace(/[:\-–\s]+$/, '') || /\bvs\.?\b/i.test(s[1])); });
  if (!mk) return { no: 'fara piata Over 0.5' };
  const tok = parse(mk.clobTokenIds)?.[Math.max(0, (parse(mk.outcomes) || []).findIndex(o => /over/i.test(o)))];
  const bucket = Date.now() / 1000 - m.t < 6.5 * 86400 ? 60 : 300;
  const h = await j(`https://data-api.polymarket.com/v2/prices-history?token_id=${tok}&start=${Math.round(m.t) - 1800}&end=${Math.round(m.t) + 9000}&bucket_seconds=${bucket}`);
  const p = (h?.data || []).filter(x => x.resolution_seconds !== 0 || x.price > 0 && x.price < 1).map(x => [Number(x.timestamp), Number(x.price)]);
  return p.length ? { p, b: bucket } : { no: h ? 'fara preturi' : 'eroare la preturi' };
}
const todo = M.filter(m => !C[m.id] || C[m.id].no === 'eroare la preturi'); let done = 0;
console.log(`Meciuri terminate cu legatura Polymarket si λ v2: ${M.length}. De descarcat: ${todo.length}`);
await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) { const m = todo.shift(); C[m.id] = await load(m); if (++done % 100 === 0) { console.log('  descarcate', done); fs.writeFileSync(CACHE, JSON.stringify(C)); } } }));
fs.writeFileSync(CACHE, JSON.stringify(C));
const why = {}; M.forEach(m => { const k = C[m.id].no || 'cu preturi'; why[k] = (why[k] || 0) + 1; }); console.log(JSON.stringify(why));

// ── Botul pe hârtie. Minutul din ceas: ~2 minute întârziere la start, pauza ~18 minute cu tot cu prelungiri
const minute = s => { const r = s / 60 - 2; return r < 0 ? -1 : r <= 47 ? Math.min(45, Math.floor(r)) : r <= 64 ? 45 : Math.floor(r - 19); };
function buys(P) {
  const out = [];
  for (const m of M) {
    const c = C[m.id], tl = TL[m.id]; if (!c.p || (m.y && !tl)) continue;
    // Un preț care coboară la P înseamnă că golul nu a căzut încă (după gol, Over 0.5 sare la ~1). Nu tăiem după minutul golului:
    // ar scoate tocmai pariurile câștigate repede. Rămâne doar o plasă de siguranță.
    const goal = m.y ? tl[0][0] : 999; let prev = null;
    for (const [t, p] of c.p) {
      const mn = minute(t + c.b / 2 - m.t), pv = prev; prev = p;
      if (mn < 0) continue;
      if (mn >= LIMIT_MIN || mn > goal + 5 || mn >= (red[m.id] || 999)) break;
      if (pv != null && pv > P + .004 && p <= P + .004) { out.push({ id: m.id, l: m.l, mn, y: m.y, ch: chance(m.l, mn), t: m.t }); break; }
    }
  }
  return out;
}
const pad = (v, n) => String(v).padStart(n);
function line(nm, B, P) {
  const n = B.length; if (!n) { console.log(nm.padEnd(30) + pad(0, 6)); return; }
  const g = B.map(b => (b.y ? SELL : 0) - P), a = g.reduce((s, v) => s + v, 0) / n, sd = Math.sqrt(g.reduce((s, v) => s + (v - a) ** 2, 0) / Math.max(1, n - 1));
  console.log(nm.padEnd(30) + pad(n, 6) + pad((100 * B.filter(b => b.y).length / n).toFixed(1), 9) + pad((100 * B.reduce((s, b) => s + b.ch, 0) / n).toFixed(1), 10) + pad((100 * a).toFixed(1), 9) + pad('±' + (196 * sd / Math.sqrt(n)).toFixed(1), 7) + pad((100 * a * n).toFixed(0), 9));
}
for (const P of [.9, .85, .88, .92]) {
  const B = buys(P), be = P / SELL;
  console.log(`\n=== CUMPARA LA ${Math.round(P * 100)}c, VINDE LA 99c (iese pe zero la ${(100 * be).toFixed(1)}% gol) ===\nvarianta                      pariuri   gol %  formula %  c/share  marja   total c`);
  line('1 botul ca acum', B, P);
  line('2 doar formula >= pragul', B.filter(b => b.ch >= be), P);
  line('  ce ar fi sarit', B.filter(b => b.ch < be), P);
  line('3 doar formula >= prag - 3p', B.filter(b => b.ch >= be - .03), P);
  line('4 doar λ >= 2.9', B.filter(b => b.l >= 2.9), P);
  for (const [a, z] of [[0, 15], [15, 30], [30, 60]]) line(`  minutele ${a}-${z - 1}`, B.filter(b => b.mn >= a && b.mn < z), P);
  if (P === .9) { const h = Math.floor(B.length / 2), f = B.filter(b => b.ch >= be); line('  prima jumatate, ca acum', B.slice(0, h), P); line('  a doua jumatate, ca acum', B.slice(h), P); const tm = B[h]?.t; line('  prima jumatate, cu formula', f.filter(b => b.t < tm), P); line('  a doua jumatate, cu formula', f.filter(b => b.t >= tm), P); }
}
