// Sigle lipsa (Vlad, 27.12.2026). API-Football nu are sigla tuturor echipelor: trimite o poza valida cu „image not available”.
// Poza falsa se recunoaste dupa continut; in locul ei merge sigla de la Polymarket, iar daca nici ei n-o au, null = initialele echipei.
// Pozele echipelor nu consuma apeluri din planul API-Football. Fara baza si fara retea in teste: totul vine prin createLogoFix().
import { createHash } from 'node:crypto';
import { sim } from './team-match.js';

// Verificat pe 1.494 de echipe: aceeasi poza la 12, 4 si 3 cluburi fara legatura intre ele. Echipele a doua (Jong PSV = PSV) au voie sa aiba aceeasi sigla.
export const FAKE = new Set(['68ac0d5773', 'fbe651acfa', 'a3208b6176']);
export const PER_RUN = 150;
const HOST = 'polymarket-upload.s3.us-east-2.amazonaws.com';
export const imageKey = bytes => createHash('md5').update(bytes).digest('hex').slice(0, 10);

// Sigla echipei noastre din evenimentul Polymarket; null daca nu e sigur care dintre cele doua e, sau daca are doar mingea generica.
export function pickLogo(name, teams) {
  const [best, other] = (Array.isArray(teams) ? teams : []).map(t => ({ t, s: sim(name, t?.name) })).sort((a, b) => b.s - a.s);
  if (!best || best.s < 0.6 || (other && other.s >= best.s)) return null;
  try {
    const u = new URL(best.t.logo);
    if (u.protocol !== 'https:' || u.hostname !== HOST || /soccer(%20|[ _-])?ball/i.test(u.pathname)) return null;
    return u.href.replace(/'/g, '%27');
  } catch { return null; }
}

export function createLogoFix({ query, fetchFn = fetch, leagues, log = console.log }) {
  const get = u => fetchFn(u, { signal: AbortSignal.timeout(8000) });
  return async function run() {
    await query('CREATE TABLE IF NOT EXISTS team_logo_check (team_id INTEGER PRIMARY KEY, fake BOOLEAN NOT NULL, logo TEXT, checked_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    // Echipele cu meci aproape. Sigla buna se reverifica la 30 de zile, cea lipsa la 1 zi (poate a aparut intre timp).
    const { rows } = await query(`SELECT t.id, t.name, t.slug, c.logo FROM (
        SELECT DISTINCT ON (x.id) x.id, x.name, l.slug, f.match_date FROM fixtures f LEFT JOIN polymarket_links l ON l.fixture_id = f.fixture_id
          CROSS JOIN LATERAL (VALUES (f.home_team_id, f.home_team_name), (f.away_team_id, f.away_team_name)) x(id, name)
         WHERE f.match_date BETWEEN now() - interval '4 hours' AND now() + interval '3 days' AND f.league_id = ANY($1::int[]) AND x.id IS NOT NULL
         ORDER BY x.id, (l.slug IS NULL), f.match_date) t
      LEFT JOIN team_logo_check c ON c.team_id = t.id
      WHERE c.team_id IS NULL OR c.checked_at < now() - CASE WHEN c.fake THEN interval '1 day' ELSE interval '30 days' END
      ORDER BY t.match_date LIMIT ${PER_RUN}`, ['{' + [...leagues].join(',') + '}']);
    const out = { checked: 0, fake: 0, found: 0, failed: 0 }, queue = [...rows];
    const one = async t => {
      const img = await get(`https://media.api-sports.io/football/teams/${t.id}.png`);
      if (!img.ok && img.status !== 404) throw new Error('HTTP ' + img.status);
      const fake = !img.ok || FAKE.has(imageKey(Buffer.from(await img.arrayBuffer())));
      let logo = null;
      if (fake && t.slug) {
        const r = await get('https://gamma-api.polymarket.com/events/slug/' + encodeURIComponent(t.slug));
        if (!r.ok) throw new Error('HTTP ' + r.status);
        logo = pickLogo(t.name, (await r.json()).teams);
      }
      logo = logo || (fake && t.logo) || null;   // sigla gasita la un meci mai vechi ramane
      await query('INSERT INTO team_logo_check (team_id, fake, logo, checked_at) VALUES ($1,$2,$3,now()) ON CONFLICT (team_id) DO UPDATE SET fake=EXCLUDED.fake, logo=EXCLUDED.logo, checked_at=now()', [t.id, fake, logo]);
      out.checked++;
      if (fake) { out.fake++; if (logo) out.found++; log('SIGLA-LIPSA', t.id, t.name, '->', logo || 'initiale'); }
    };
    await Promise.all(Array.from({ length: 5 }, async () => { for (let t; (t = queue.shift());) await one(t).catch(() => { out.failed++; }); }));   // fara raspuns = se incearca la rularea urmatoare
    return out;
  };
}
