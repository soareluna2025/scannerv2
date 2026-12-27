// Istoricul pretului Over 0.5 pe Polymarket (Vlad, 27.12.2026), ca sa masuram regulile botului pe meciuri reale.
// ZIDUL ANTI-COTE: tabela polymarket_price_history e DOAR pentru masurat decizia de cumparare; nu intra niciodata in λ sau in ML.
// Pretul e cel „observat” de Polymarket, nu neaparat pretul de cumparare (best ask): la masuratori se tine cont de diferenta.
// Polymarket pastreaza 1 minut cel putin 7 zile si 5 minute cel putin 60 de zile. Totul vine prin parametri (testabil fara retea si baza).
import { overToken, fullMatchLine } from './polymarket-over.js';

const GAMMA = 'https://gamma-api.polymarket.com/events/slug/', DATA = 'https://data-api.polymarket.com/v2/prices-history';
export const BEFORE_S = 15 * 60, AFTER_S = 150 * 60;      // 15 minute inainte de start -> 2 ore si jumatate dupa
export const PER_RUN = 60;
const FINE_MS = 6.5 * 864e5;                              // sub 6,5 zile exista pretul pe minut

// Meciurile jucate de pe Polymarket. Data din fixtures sau, daca lipseste, din arhiva fixtures_history (in fixtures finalul ajunge doar cand il prinde scannerul).
// Nu cerem status FT: cu 3 ore dupa start meciul e gata; se sar doar cele amanate sau anulate.
export const PLAYED = `(SELECT l.fixture_id, l.slug, COALESCE(f.match_date, a.match_date) AS match_date, COALESCE(f.home_team_name, a.home_team_name) AS home_team_name,
    COALESCE(f.away_team_name, a.away_team_name) AS away_team_name, COALESCE(a.home_goals, f.home_goals) AS home_goals, COALESCE(a.away_goals, f.away_goals) AS away_goals
  FROM polymarket_links l LEFT JOIN fixtures f ON f.fixture_id = l.fixture_id LEFT JOIN fixtures_history a ON a.fixture_id = l.fixture_id
 WHERE COALESCE(a.status_short, f.status_short, '') NOT IN ('PST','CANC','ABD','WO','AWD','TBD'))`;

export function over05Of(event) {
  const m = (event?.markets || []).find(x => fullMatchLine(x) === '0.5');
  const token = m && overToken(m);
  return token ? { token, volume: Number.isFinite(Number(m.volume)) ? Number(m.volume) : null } : null;
}

export function createPriceHistory({ query, fetchFn = fetch, now = () => Date.now(), log = console.log }) {
  // 404 = nu exista (raspuns valabil); orice alta eroare = se incearca la rularea urmatoare
  const json = async u => {
    const r = await fetchFn(u, { signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  };
  async function read(match) {
    const kick = Math.floor(new Date(match.match_date).getTime() / 1000), bucket = now() - kick * 1000 < FINE_MS ? 60 : 300;
    const out = { bucket, token: null, volume: null, secs: [], prices: [] };
    let found = null;
    for (const slug of [match.slug + '-more-markets', match.slug]) if ((found = over05Of(await json(GAMMA + encodeURIComponent(slug))))) break;
    if (!found) return out;
    Object.assign(out, found);
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const d = await json(`${DATA}?token_id=${found.token}&start=${kick - BEFORE_S}&end=${kick + AFTER_S}&bucket_seconds=${bucket}` + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      for (const x of d?.data || []) {
        const t = Number(x.timestamp), p = Number(x.price);
        if (Number.isInteger(t) && x.price != null && p >= 0 && p <= 1) { out.secs.push(t - kick); out.prices.push(p); }
      }
      cursor = d?.pagination?.has_more ? d.pagination.next_cursor : '';
      if (!cursor) break;
    }
    return out;
  }
  async function pending(limit = PER_RUN) {
    // Intai meciurile la care pretul pe minut e aproape de expirare, apoi cele vechi, la 5 minute.
    return (await query(`SELECT f.fixture_id, f.match_date, f.home_team_name, f.away_team_name, f.slug
        FROM ${PLAYED} f LEFT JOIN polymarket_price_history h ON h.fixture_id = f.fixture_id
       WHERE f.match_date BETWEEN now() - interval '58 days' AND now() - interval '3 hours'
         AND (h.fixture_id IS NULL OR (cardinality(h.secs) = 0 AND h.tries < 3 AND h.saved_at < now() - interval '3 hours'))
       ORDER BY (f.match_date < now() - interval '156 hours'), f.match_date LIMIT ${Number(limit)}`)).rows;
  }
  async function init() {
    await query(`CREATE TABLE IF NOT EXISTS polymarket_price_history (fixture_id BIGINT PRIMARY KEY, token TEXT, bucket_s SMALLINT NOT NULL, secs INTEGER[] NOT NULL,
      prices REAL[] NOT NULL, volume REAL, tries SMALLINT NOT NULL DEFAULT 1, saved_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  }
  async function run() {
    await init();
    const queue = await pending(), out = { meciuri: queue.length, cu_pret: 0, fara_pret: 0, erori: 0 };
    let last = '';
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let m; (m = queue.shift());) try {
        const h = await read(m);
        await query(`INSERT INTO polymarket_price_history (fixture_id, token, bucket_s, secs, prices, volume) VALUES ($1,$2,$3,$4::int[],$5::real[],$6)
          ON CONFLICT (fixture_id) DO UPDATE SET token=EXCLUDED.token, bucket_s=EXCLUDED.bucket_s, secs=EXCLUDED.secs, prices=EXCLUDED.prices, volume=EXCLUDED.volume,
            tries=polymarket_price_history.tries+1, saved_at=now()`, [m.fixture_id, h.token, h.bucket, '{' + h.secs.join(',') + '}', '{' + h.prices.join(',') + '}', h.volume]);
        out[h.secs.length ? 'cu_pret' : 'fara_pret']++;
      } catch (e) { out.erori++; last = e.message; }
    }));
    if (last) log('ultima eroare:', last);
    return out;
  }
  return { init, pending, read, run };
}
