// Urmarirea zilei (Vlad, 28.12.2026): pret Over 0.5, scor, minut, media si suturi, la fiecare minut, pentru toate meciurile live de pe Polymarket.
// Citeste doar AlohaScan-ul local; scrie numai in /tmp. „ruleaza” = inregistreaza pana la 23:59 (ora Germaniei); „raport” = arata ce s-a strans.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const BASE = process.env.BASE || 'http://127.0.0.1:3000', APP = process.env.APP_DIR || '/root/scannerv2', EVERY = Number(process.env.EVERY_MS) || 60_000;
const berlin = t => new Date(t).toLocaleString('sv', { timeZone: 'Europe/Berlin' }), DAY = berlin(Date.now()).slice(0, 10), arg = process.argv.slice(3);
const FILE = `/tmp/urmarire-${arg.find(x => /^\d{4}-/.test(x)) || DAY}.jsonl`, LOCK = '/tmp/urmarire.pid';
const MINE = new Set((arg.find(x => /^\d+(,|$)/.test(x) && !/-/.test(x)) || '1585435,1585425,1585428,1588539,1585431,1588536,1585429,1588533,1575586,1575584').split(',').map(Number));
const get = async p => { const r = await fetch(BASE + p, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
async function step() {
  const list = (await get('/api/football')).response || []; if (!list.length) return 0;
  const goals = m => (m.goals?.home || 0) + (m.goals?.away || 0), prices = {};
  for (let i = 0; i < list.length; i += 40) Object.assign(prices, (await get('/api/polymarket-prices?ids=' + list.slice(i, i + 40).map(m => `${m.fixture.id}:${goals(m)}`).join(','))).prices || {});
  const t = Date.now(), out = list.map(m => { const a = m._act, red = (m.events || []).filter(e => e.type === 'Card' && /red/i.test(e.detail || '')).length;
    return { t, id: m.fixture.id, n: `${m.teams.home.name} - ${m.teams.away.name}`, st: m.fixture.status.short, min: m.fixture.status.elapsed, h: m.goals?.home, a: m.goals?.away, p: prices[m.fixture.id]?.c ?? null,
      med: a?.average ?? null, sot: a?.shots_on_target ?? null, alt: a?.other_shots ?? null, cor: a?.corners ?? null, src: a?.source || null, red }; });
  fs.appendFileSync(FILE, out.map(x => JSON.stringify(x)).join('\n') + '\n'); return out.length;
}
async function run() {
  try { process.kill(Number(fs.readFileSync(LOCK, 'utf8')), 0); console.log('Ruleaza deja'); return; } catch { fs.writeFileSync(LOCK, String(process.pid)); }
  while (berlin(Date.now()).slice(0, 10) === DAY && !process.env.ONCE) { const t = Date.now(); try { console.log(berlin(t), await step(), 'meciuri'); } catch (e) { console.log(berlin(t), e.message); } await new Promise(ok => setTimeout(ok, Math.max(1000, EVERY - (Date.now() - t)))); }
}
async function report() {
  if (!fs.existsSync(FILE)) { console.log('Nu s-a strans nimic inca: ' + FILE); return; }
  const by = new Map(); for (const l of fs.readFileSync(FILE, 'utf8').split('\n')) { let x; try { x = JSON.parse(l); } catch { continue; } if (!by.has(x.id)) by.set(x.id, []); by.get(x.id).push(x); }
  const lam = new Map(), fin = new Map();
  try {
    const req = createRequire(APP + '/package.json'), pg = req('pg'); if (!process.env.POSTGRES_URL) req('dotenv').config({ path: APP + '/.env', quiet: true });
    const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on' }); await db.connect(); const ids = [[...by.keys()]];
    for (const r of (await db.query('SELECT fixture_id::int id, (lambda_home + lambda_away)::float l FROM lambda_v2 WHERE fixture_id = ANY($1::int[])', ids)).rows) lam.set(r.id, r.l);
    for (const r of (await db.query("SELECT fixture_id::int id, home_goals h, away_goals a FROM fixtures_history WHERE status_short = 'FT' AND fixture_id = ANY($1::int[])", ids)).rows) fin.set(r.id, r);
    await db.end();
  } catch (e) { console.log('fara baza de date:', e.message); }
  const c = p => (p == null ? '-' : p + 'c'), all = [...by].map(([id, R]) => {
    const z = R.at(-1), f = fin.get(id), h = f ? f.h : z.h, a = f ? f.a : z.a, nil = R.filter(x => x.h + x.a === 0), goal = R.find(x => x.h + x.a > 0), pr = nil.map(x => x.p).filter(x => x != null);
    const med = [...R].reverse().find(x => x.med != null), buy = nil.find(x => x.p != null && x.p <= 88 && x.min < 55 && !x.red);
    return { id, z, f, g: h + a, sc: `${h}-${a}`, lam: lam.get(id), low: pr.length ? Math.min(...pr) : null, first: pr[0], goal: goal && nil.length ? goal.min : goal ? '<' + goal.min : null, med, buy };
  });
  for (const [name, S] of [['ALESE PENTRU BOT', all.filter(x => MINE.has(x.id))], ['NEALESE', all.filter(x => !MINE.has(x.id))]]) {
    console.log(`\n== ${name}: ${S.length} meciuri`);
    for (const x of S.sort((p, q) => (q.lam || 0) - (p.lam || 0))) {
      const m = x.med; console.log(`${x.z.n} | λ ${x.lam?.toFixed(2) ?? '-'}\n   ${x.f ? 'FINAL' : `${x.z.st} ${x.z.min}'`} ${x.sc} | pret ${c(x.first)}, cel mai jos ${c(x.low)}, acum ${x.g ? 'gol' : c(x.z.p)} | media ${m ? `${m.med} (${m.sot} pe poarta, ${m.alt} alte suturi, ${m.cor} cornere${m.src ? ', ' + m.src : ''})` : 'lipsa'} | primul gol ${x.goal != null ? x.goal + "'" : 'nu'}` +
        (x.buy ? ` | la 88c: min ${x.buy.min}, ${x.buy.p}c, media ${x.buy.med ?? 'lipsa'} -> ${x.g ? 'CASTIGAT' : x.f ? 'PIERDUT' : 'in joc'}` : ' | la 88c: nu') + (x.z.red ? ` | rosii ${x.z.red}` : ''));
    }
    const B = S.filter(x => x.buy), W = B.filter(x => x.g), L = B.filter(x => x.f && !x.g);
    console.log(`Total: cu gol ${S.filter(x => x.g).length} din ${S.length} | terminate 0-0: ${S.filter(x => x.f && !x.g).length} | fara medie: ${S.filter(x => !x.med).length} | cumparari la 88c: ${B.length} (castigate ${W.length}, pierdute ${L.length}, in joc ${B.length - W.length - L.length})`);
  }
  console.log(`\nInregistrat intre ${berlin(Math.min(...all.map(x => by.get(x.id)[0].t))).slice(11, 16)} si ${berlin(Math.max(...all.map(x => x.z.t))).slice(11, 16)}. Botul tine un singur pariu odata.`);
}
if (process.argv[2] === 'ruleaza') await run(); else await report();
