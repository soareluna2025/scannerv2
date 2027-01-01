// Verifică o listă de meciuri: ultimele 3 ale fiecărei echipe, gazde acasă / oaspeți în deplasare, h2h din ultimul an. DOAR citește baza.
// Rulare: git show FETCH_HEAD:scripts/verifica-lista.mjs | node --input-type=module - 1563378,1564510
import dotenv from 'dotenv';
import pg from 'pg';
dotenv.config({ path: '/root/scannerv2/.env', quiet: true });
const ids = String(process.argv.find(a => /^\d+(,\d+)*$/.test(a)) || '').split(',').map(Number).filter(Boolean);
if (!ids.length) { console.log('Lipsesc ID-urile.'); process.exit(1); }
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=120000' });
await db.connect();
const q = async (t, p) => (await db.query(t, p)).rows;
const M = await q(`SELECT fixture_id::int id, home_team_id h, away_team_id a, home_team_name hn, away_team_name an, match_date ko FROM fixtures WHERE fixture_id = ANY($1::int[])`, [ids]);
const teams = [...new Set(M.flatMap(m => [m.h, m.a]))];
const COLS = 'fixture_id::int id, home_team_id h, away_team_id a, home_team_name hn, away_team_name an, home_goals::int hg, away_goals::int ag, match_date d';
const W = `status_short IN ('FT','AET','PEN') AND home_goals IS NOT NULL AND away_goals IS NOT NULL AND match_date < now() AND match_date > now() - interval '366 days' AND (home_team_id = ANY($1::int[]) OR away_team_id = ANY($1::int[]))`;
const seen = new Map();
for (const t of ['fixtures_history', 'fixtures']) for (const r of await q(`SELECT ${COLS} FROM ${t} WHERE ${W}`, [teams])) seen.set(r.id, r);
await db.end();
const R = [...seen.values()].sort((x, y) => y.d - x.d);
const day = d => new Date(d).toISOString().slice(5, 10).split('-').reverse().join('.');
const full = d => new Date(d).toISOString().slice(0, 10).split('-').reverse().join('.');
const own = (r, t) => r.h === t ? [r.hg, r.ag, 'A'] : [r.ag, r.hg, 'D'];
const line = (L, t) => L.map(r => { const [f, g, w] = own(r, t); return `${day(r.d)}${w} ${f}-${g}`; }).join(', ') || 'fara date';
const nil = L => L.filter(r => r.hg + r.ag === 0).length;
const sum = (L, t) => `marcat in ${L.filter(r => own(r, t)[0] > 0).length}/${L.length}, 0-0: ${nil(L)}`;
console.log('VERIFICARE LISTA | scor = echipa noastra - adversar | A acasa, D deplasare');
ids.forEach((id, i) => {
  const m = M.find(x => x.id === id);
  if (!m) return console.log(`${i + 1}. ${id}: NU e in baza`);
  const H = R.filter(r => r.h === m.h || r.a === m.h), A = R.filter(r => r.h === m.a || r.a === m.a);
  const HH = R.filter(r => r.h === m.h).slice(0, 5), AA = R.filter(r => r.a === m.a).slice(0, 5);
  const X = R.filter(r => (r.h === m.h && r.a === m.a) || (r.h === m.a && r.a === m.h)).slice(0, 2);
  console.log(`${i + 1}. ${m.hn} - ${m.an}`);
  console.log(`  G ult3: ${line(H.slice(0, 3), m.h)} | ${sum(H.slice(0, 3), m.h)} | ult10 0-0: ${nil(H.slice(0, 10))}`);
  console.log(`  G acasa5: ${HH.map(r => `${r.hg}-${r.ag}`).join(' ')} | ${sum(HH, m.h)}`);
  console.log(`  O ult3: ${line(A.slice(0, 3), m.a)} | ${sum(A.slice(0, 3), m.a)} | ult10 0-0: ${nil(A.slice(0, 10))}`);
  console.log(`  O depl5: ${AA.map(r => `${r.ag}-${r.hg}`).join(' ')} | ${sum(AA, m.a)}`);
  console.log(`  H2H 1 an: ${X.map(r => `${full(r.d)} ${r.hn} ${r.hg}-${r.ag} ${r.an}`).join(' ; ') || 'niciunul'}`);
});
