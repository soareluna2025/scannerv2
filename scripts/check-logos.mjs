// Verificare siglelor lipsa (27.12.2026). DOAR citeste: baza, imaginile API-Football (nu consuma apeluri din plan) si evenimentele publice Polymarket.
// Merge si din /tmp, fara sa atinga aplicatia.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const APP = process.env.APP_DIR || '/root/scannerv2';
const req = createRequire(APP + '/package.json');
const pg = req('pg');
req('dotenv').config({ path: APP + '/.env', quiet: true });
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL, options: '-c default_transaction_read_only=on -c statement_timeout=60000' });
await db.connect();
const query = (t, p) => db.query(t, p);

const get = (u, ms = 10_000) => fetch(u, { signal: AbortSignal.timeout(ms) });
const imageOf = async id => {
  for (let i = 0; i < 2; i++) try {
    const r = await get(`https://media.api-sports.io/football/teams/${id}.png`);
    if (!r.ok) return 'HTTP ' + r.status;
    const b = Buffer.from(await r.arrayBuffer());
    return createHash('md5').update(b).digest('hex').slice(0, 10) + ' ' + b.length;
  } catch { /* a doua incercare */ }
  return 'fara raspuns';
};
const { rows } = await query(`SELECT DISTINCT ON (t.id) t.id, t.name, l.slug FROM polymarket_links l JOIN fixtures f ON f.fixture_id = l.fixture_id
  CROSS JOIN LATERAL (VALUES (f.home_team_id, f.home_team_name), (f.away_team_id, f.away_team_name)) t(id, name)
  WHERE t.id IS NOT NULL ORDER BY t.id, f.match_date DESC`);
console.log('echipe pe Polymarket:', rows.length);
const queue = [...rows];
await Promise.all(Array.from({ length: 6 }, async () => { for (let t; (t = queue.shift());) t.img = await imageOf(t.id); }));
const count = {};
for (const t of rows) count[t.img] = (count[t.img] || 0) + 1;
const tiznit = rows.find(t => /tiznit/i.test(t.name || ''));
console.log('Tiznit:', tiznit ? `${tiznit.id} | ${tiznit.name} | ${tiznit.img}` : 'nu e in lista');
const missing = rows.filter(t => count[t.img] > 1 || t === tiznit || /^(HTTP|fara)/.test(t.img));
console.log('imagini comune mai multor echipe:', Object.entries(count).filter(([, n]) => n > 1).map(([k, n]) => `${k} = ${n}`).join('; ') || 'niciuna');
let has = 0;
for (const t of missing.slice(0, 60)) {
  let logos = 'fara raspuns';
  try {
    const e = await (await get('https://gamma-api.polymarket.com/events/slug/' + encodeURIComponent(t.slug))).json();
    logos = (e.teams || []).map(x => `${x.name}: ${x.logo || '-'}`).join(' | ') || 'fara echipe';
    if ((e.teams || []).some(x => x.logo)) has++;
  } catch { /* ramane fara raspuns */ }
  console.log(`${t.id} ${t.name} [${t.img}] -> ${logos}`);
}
console.log(`GATA: ${missing.length} echipe fara sigla buna; Polymarket are sigle la ${has} din ${Math.min(missing.length, 60)} verificate`);
await db.end();
