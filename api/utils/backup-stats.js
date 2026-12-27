// Al doilea strat de statistici live (cerut de Vlad, 27.12.2026): cand API-Football nu da suturi si cornere la un meci,
// le luam de la MoviOdds. O cerere aduce TOATE meciurile live, deci se face doar cand exista cel putin un meci fara date.
// Din raspuns pastram DOAR suturile, suturile pe poarta si cornerele; cotele nu se citesc si nu se salveaza (zidul anti-cote).
import { sim } from './team-match.js';

export const SOURCE = 'MoviOdds';
const URL_LIVE = 'https://moviodds.com/odds?sport=soccer&in_play=1&groups=1777&stats=1';
export const MONTH_LIMIT = 4900;          // planul gratuit = 5.000 pe luna
const EVERY_MS = 60_000, SLOW_MS = 120_000;   // rar = tot sub cele 3 minute dupa care media expira
const API_LATE_MS = 120_000;
export const LAST_MINUTE = 70;            // cerut de Vlad: dupa minutul 70 niciun apel
const PLAYING = new Set(['1H', 'HT', '2H']);
const OTHER_TEAM = /\((w|women|r|res)\)|\b(women|ladies|reserves?|u ?-?\d{2}|esoccer)\b|\b(ii|b)$/i;

// Meciul are nevoie de rezerva? Doar in joc, pana in minutul 70, 0-0 (dupa gol nu mai conteaza la Over 0.5) si fara statistici de la API-Football.
export function needsBackup(m, read, apiEmpty, t) {
  const st = m.fixture?.status || {}, g = m.goals || {};
  if (!PLAYING.has(st.short) || !(st.elapsed >= 3 && st.elapsed <= LAST_MINUTE) || (g.home || 0) + (g.away || 0) > 0) return false;
  if (read && !read.source) return t - read.at > API_LATE_MS;
  return apiEmpty || !!read;
}

// Acelasi meci in cealalta sursa; null cand nu e sigur (mai bine fara medie decat media altui meci).
export function findMatch(m, list) {
  const home = m.teams?.home?.name || '', away = m.teams?.away?.name || '', ko = Date.parse(m.fixture?.date);
  const found = [];
  for (const x of list) {
    if (/esoccer/i.test(x.league || '')) continue;
    if (OTHER_TEAM.test(home) !== OTHER_TEAM.test(x.home || '') || OTHER_TEAM.test(away) !== OTHER_TEAM.test(x.away || '')) continue;
    const gap = Math.abs(Date.parse(x.kickoff_utc) - ko);        // NaN = ora lipseste
    if (gap > 2 * 3_600_000) continue;
    const a = sim(home, x.home), b = sim(away, x.away), low = Math.min(a, b), high = Math.max(a, b);
    if (low >= 0.8 || (gap <= 15 * 60_000 && high >= 0.85 && low >= 0.5)) found.push({ x, total: a + b });
  }
  found.sort((p, q) => q.total - p.total);
  if (!found.length || (found[1] && found[1].total > found[0].total - 0.2)) return null;
  return found[0].x;
}

// { onTarget, shots, corners, at, source } ca in action-score.js; null = „fara medie".
export function readBackup(x, m, t) {
  const h = x?.stats?.home, a = x?.stats?.away, st = m.fixture?.status || {};
  if (!h || !a) return null;
  const v = [h.shots_on_target, a.shots_on_target, h.shots, a.shots, h.corners, a.corners];
  if (!v.every(n => Number.isFinite(n) && n >= 0)) return null;
  const onTarget = v[0] + v[1], shots = Math.max(v[2] + v[3], onTarget), corners = v[4] + v[5];
  if (shots + corners === 0 && st.elapsed >= 10) return null;    // zero peste tot = sursa nu urmareste meciul
  // Fluxul lor s-a oprit: nu trimitem cifre vechi ca noi. La pauza cifrele stau pe loc in mod normal.
  const breakTime = st.short === 'HT' || (st.short === '2H' && st.elapsed <= 50);
  if (!(t - Date.parse(x.stats.updated_at) <= (breakTime ? 25 : 5) * 60_000)) return null;
  return { onTarget, shots, corners, at: t, source: SOURCE };
}

// Ziua din calendarul lui Vlad (ora Germaniei/Suediei): 2026-12-27
export const localDay = t => new Date(t).toLocaleDateString('sv', { timeZone: 'Europe/Berlin' });
// Un apel in plus: la luna (UTC) si la zi; zilele se pastreaza 62.
export function countCall(u, t) {
  const month = new Date(t).toISOString().slice(0, 7), day = localDay(t), used = u?.month === month ? u.used : 0;
  const days = { ...(u?.days || (u?.used ? { [day]: u.used } : {})) };   // numaratoarea veche nu avea zile: toate apelurile ei sunt din 27.12
  days[day] = (days[day] || 0) + 1;
  return { month, used: used + 1, days: Object.fromEntries(Object.entries(days).sort().slice(-62)) };
}

// load/save = numaratoarea, tinuta in baza ca sa supravietuiasca repornirilor.
export function createBackup({ key, load, save, fetchFn = fetch, now = Date.now, log = () => {} }) {
  let usage = null, nextAt = 0, busy = false;
  // O cerere = toate meciurile live. null = fara raspuns acum (prea devreme, limita, eroare). Nu arunca niciodata.
  async function readList() {
    const t = now();
    if (!key || busy || t < nextAt) return null;
    busy = true;
    nextAt = t + EVERY_MS;
    try {
      const d = new Date(t), month = d.toISOString().slice(0, 7);
      usage ||= (await load()) || { month, used: 0 };
      if (usage.month !== month) usage = { ...usage, month, used: 0 };
      if (usage.used >= MONTH_LIMIT) { log(`MoviOdds: limita lunii atinsa (${usage.used})`); nextAt = t + 3_600_000; return null; }
      const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      if (usage.used > MONTH_LIMIT * d.getUTCDate() / days) nextAt = t + SLOW_MS;    // peste ritmul lunii: la 2 minute
      usage = countCall(usage, t);
      await save(usage);
      const r = await fetchFn(URL_LIVE, { headers: { 'X-API-Key': key }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) {
        if (r.status === 401 || r.status === 403) nextAt = t + 3_600_000;
        if (r.status === 429) nextAt = t + 900_000;
        throw new Error('HTTP ' + r.status);
      }
      const list = (await r.json()).matches;
      return Array.isArray(list) ? list : null;
    } catch (e) { log(`MoviOdds: ${e.message}`); return null; }
    finally { busy = false; }
  }
  // matches = meciurile care au nevoie de statistici; intoarce Map(fixture_id -> citire).
  async function readMissing(matches) {
    const out = new Map(), list = matches.length ? await readList() : null, at = now();
    for (const m of list ? matches : []) {
      const x = findMatch(m, list), read = x && readBackup(x, m, at);
      if (read) out.set(Number(m.fixture.id), read);
      log(`MoviOdds: ${m.teams?.home?.name} - ${m.teams?.away?.name} min ${m.fixture?.status?.elapsed}: ` +
        (read ? `${read.onTarget} pe poarta, ${read.shots} suturi, ${read.corners} cornere` : x ? 'gasit, fara cifre bune' : 'negasit') + ` | ${usage.used} cereri luna asta`);
    }
    return out;
  }
  readMissing.list = readList;
  return readMissing;
}
