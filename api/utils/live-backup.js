// Scorul live de rezerva (cerut de Vlad, 27.12.2026): cand API-Football nu mai raspunde (plan expirat, pana, oprit din admin),
// scorul si minutul vin din MoviOdds, din aceeasi cerere ca statisticile (utils/backup-stats.js).
// Doar functii pure: transforma meciurile din baza + raspunsul MoviOdds in forma API-Football. Cotele nu se citesc.
import { SOURCE, findMatch, readBackup } from './backup-stats.js';

export const API_DOWN_MS = 60_000;        // API-Football tace de un minut -> trecem pe rezerva
export const BOT_AGE_MS = 60_000;         // la bot, datele pleaca marcate cu un minut mai vechi: le afiseaza, dar nu cumpara (el refuza peste 10 s)
export const KEEP_MS = 200_000;           // lista mai veche de atat nu se mai arata (la ritmul rar vine la 2 minute)
const CLOCK_MAX_AGE_MS = 5 * 60_000;      // ceas mai vechi = flux oprit, nu mai adaugam minute
const PHASE = { first_half: '1H', half_time: 'HT', second_half: '2H', before_extra_time: 'BT', extra_time_first_half: 'ET',
  extra_time_half_time: 'BT', extra_time_second_half: 'ET', penalties: 'P', ended: 'FT' };

export function readScore(s) {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(typeof s === 'string' ? s : '');
  return m && { home: Number(m[1]), away: Number(m[2]) };
}

// { short, elapsed, extra } ca la API-Football. Fara ceas: LIVE fara minut (nu inventam unul din ora de start).
export function readStatus(stats, t) {
  const c = stats?.clock;
  if (!c || !Number.isFinite(c.minute)) return { short: PHASE[c?.phase] || 'LIVE', elapsed: null, extra: null };
  let short = PHASE[c.phase];
  if (!short) short = c.period === 1 ? '1H' : c.period === 2 ? (!c.ticking && c.minute <= 50 ? 'HT' : '2H') : c.period === 3 ? 'ET' : 'LIVE';
  let min = c.minute;
  const fresh = t - Date.parse(stats.updated_at) <= CLOCK_MAX_AGE_MS, ref = Date.parse(c.ref);
  if (c.ticking && fresh && Number.isFinite(ref) && Number.isFinite(c.ref_minute))
    min = Math.max(min, Math.floor(c.ref_minute + (c.ref_second || 0) / 60 + Math.max(0, t - ref) / 60_000));
  if (short === 'HT') return { short, elapsed: 45, extra: null };
  const cap = short === '1H' ? 45 : short === '2H' || short === 'BT' ? 90 : short === 'ET' || short === 'P' ? 120 : Infinity;
  return { short, elapsed: Math.min(min, cap), extra: min > cap && (short === '1H' || short === '2H') ? min - cap : null };
}

// fixtures = meciurile din baza care pot fi in joc, in forma API-Football. finished: id -> scor, doar cand sursa spune ca s-a terminat.
export function buildLive(fixtures, list, t) {
  const matches = [], ended = [], finished = {}, reads = new Map();
  for (const f of fixtures) {
    const x = findMatch(f, list), goals = x && readScore(x.score);
    if (!goals) continue;                 // negasit, nesigur sau fara scor: mai bine lipseste decat sa arate gresit
    const st = readStatus(x.stats, t), id = Number(f.fixture.id);
    const m = { ...f, fixture: { ...f.fixture, status: { short: st.short, long: '', elapsed: st.elapsed, extra: st.extra } }, goals, _src: SOURCE, _ng: null, _ng15: null };
    if (st.short === 'FT') { finished[id] = { ...goals, status: 'FT' }; ended.push(m); continue; }
    const read = readBackup(x, m, t);
    if (read) reads.set(id, read);
    matches.push(m);
  }
  return { matches, ended, finished, reads };
}
