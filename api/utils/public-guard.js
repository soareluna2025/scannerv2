// api/utils/public-guard.js — adresele publice din AlohaScan (analiza, detaliile, echipa…): oricine le poate deschide, deci
// 1) fiecare vizitator are o limită de cereri; 2) la analiză și detalii, datele meciului vin de la noi (fluxul live sau baza), nu din adresă.
// Cererile pornite chiar de server (auto-predict) și cele cu cheie internă trec neschimbate.
const MIN = 60_000, HOUR = 60 * MIN, OLD_MS = 7 * 24 * HOUR;
// Limite largi pentru Vlad: Pre-meci cere până la 100 de analize la o deschidere, detaliile se reîmprospătează singure.
const NORMAL = { minute: 60, hour: 1200 };
export const LIMITS = { simulate: { minute: 20, hour: 300 }, enrich: { minute: 300, hour: 3000 }, match: { minute: 30, hour: 600 },
  team: NORMAL, 'standings-data': NORMAL, 'venue-weather': NORMAL, generator: NORMAL };
export const RARE_PER_HOUR = 60;   // meciuri necunoscute sau mai vechi de 7 zile: toți vizitatorii la un loc

const local = a => /^(::1|(::ffff:)?127\.0\.0\.1)$/.test(a || '');
// Nginx (HTTPS) scrie adresa adevărată în X-Forwarded-For. Venită direct pe portul 3000, nota aceea o poate scrie oricine: nu o credem.
export function clientOf(req) {
  const from = req.socket?.remoteAddress || '?', note = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return { ip: local(from) && note ? note : from, self: local(from) && !note };
}

export function createLimiter({ now = Date.now } = {}) {
  const seen = new Map();   // „adresă|vizitator|fereastră” -> { n, until }
  const hit = (key, max, span) => {
    const t = now(), e = seen.get(key);
    if (e && t < e.until) return ++e.n <= max;
    if (seen.size > 5000) for (const [k, v] of seen) if (t >= v.until) seen.delete(k);
    if (seen.size > 20_000) seen.clear();
    seen.set(key, { n: 1, until: t + span });
    return true;
  };
  return {
    allow(name, ip) { const l = LIMITS[name]; return !l || (hit(`${name}|${ip}|m`, l.minute, MIN) && hit(`${name}|${ip}|h`, l.hour, HOUR)); },
    allowRare: name => hit(`${name}|*`, RARE_PER_HOUR, HOUR),
  };
}

const LIVE = new Set(['1H', '2H', 'HT', 'ET', 'BT', 'P', 'LIVE', 'INT']);
const id = v => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2147483648 ? n : null; };
const text = v => (v == null ? '' : String(v));
// Ca enrichUrl() din app-ui.js, dar din fluxul nostru live.
function stat(m, type) { return (m.statistics || []).slice(0, 2).map(t => parseFloat((t?.statistics || []).find(s => s.type === type)?.value) || 0); }

// Întoarce { q, rare }: parametrii siguri și dacă meciul e necunoscut sau vechi. q.view = '1' = se calculează, dar nu se salvează nimic.
export async function safeMatch(q, { idKey, query, live = [], now = Date.now }) {
  const h = id(q.h), a = id(q.a), fid = id(q[idKey]);
  if (!h || !a || (q[idKey] && !fid)) return { error: 'Parametri greșiți' };
  const out = { h: String(h), a: String(a), ...(fid ? { [idKey]: String(fid) } : {}), ...(q.view === '1' ? { view: '1' } : {}) };   // nimic altceva din adresă
  const unknown = { q: { ...out, view: '1' }, rare: true };
  if (!fid) return unknown;
  const m = live.find(x => Number(x.fixture?.id) === fid);
  if (m && id(m.teams?.home?.id) && id(m.teams?.away?.id)) {
    const st = m.fixture.status || {}, ref = text(m.fixture.referee).split(',')[0].trim();
    Object.assign(out, { h: String(m.teams.home.id), a: String(m.teams.away.id), hn: text(m.teams.home.name), an: text(m.teams.away.name), lg: text(m.league?.name), lgid: text(m.league?.id), dt: text(m.fixture.date) });
    if (ref && ref !== 'null') out.ref = ref;
    if (LIVE.has(st.short)) {
      const sot = stat(m, 'Shots on Goal'), sum = t => String(stat(m, t).reduce((x, y) => x + y, 0));
      Object.assign(out, { status_short: st.short, elapsed: String(st.elapsed || 0), hg: String(m.goals?.home ?? 0), ag: String(m.goals?.away ?? 0),
        soth: String(sot[0] || 0), sota: String(sot[1] || 0), da: sum('Dangerous Attacks'), yc: sum('Yellow Cards') });
    } else out.view = '1';
    return { q: out, rare: false };
  }
  const { rows } = await query(
    `SELECT f.home_team_id, f.away_team_id, f.home_team_name, f.away_team_name, f.league_id, f.match_date, f.referee, l.name AS league_name FROM (
       SELECT home_team_id, away_team_id, home_team_name, away_team_name, league_id, match_date, referee, 1 AS o FROM fixtures WHERE fixture_id=$1
       UNION ALL
       SELECT home_team_id, away_team_id, home_team_name, away_team_name, league_id, match_date, referee, 2 FROM fixtures_history WHERE fixture_id=$1
     ) f LEFT JOIN leagues l ON l.league_id = f.league_id ORDER BY f.o LIMIT 1`, [fid]);
  const r = rows[0];
  if (!r || !id(r.home_team_id) || !id(r.away_team_id)) return unknown;
  const at = r.match_date ? new Date(r.match_date).getTime() : NaN, ref = text(r.referee).split(',')[0].trim();
  Object.assign(out, { h: String(r.home_team_id), a: String(r.away_team_id), hn: text(r.home_team_name), an: text(r.away_team_name),
    lg: text(r.league_name), lgid: text(r.league_id), dt: Number.isFinite(at) ? new Date(at).toISOString() : '' });
  if (ref) out.ref = ref;
  if (at > now()) out.status_short = 'NS'; else out.view = '1';   // început sau terminat: nu mai schimbă ce s-a salvat înainte de start
  return { q: out, rare: !(now() - at < OLD_MS) };
}
