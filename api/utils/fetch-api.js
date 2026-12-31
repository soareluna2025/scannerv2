// api/utils/fetch-api.js — cererile spre API-Football, prin poarta cu priorități (api-gate.js)
import { noteCall, noteFail, noteApiErrors } from './api-watch.js';
import { guardUrl } from './blacklist.js';
import { gate, noteHeaders, noteLimited, noteDayOver } from './api-gate.js';

const BASE = 'https://v3.football.api-sports.io';

function apiKey() {
  return process.env.API_FOOTBALL_KEY
      || process.env.FOOTBALL_API_KEY
      || process.env.APIFOOTBALL_KEY;
}

const LIMIT_MS = 30_000;   // o cerere fără răspuns se oprește și se reia; înainte putea ține jobul pe loc la nesfârșit
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
export const hasErrors = e => !!e && (Array.isArray(e) ? e.length > 0 : typeof e === 'object' ? Object.keys(e).length > 0 : true);

/**
 * @param {string} url  — URL complet sau cale relativă (ex: /fixtures?live=all)
 * @param {object} options — opțiuni fetch + prio (0 live/bot, 1 normal, 2 backfill) + stop (funcție: renunță din coadă) + calendar (vezi guardUrl)
 * @returns {Promise<Response>}
 * API-ul refuză fie cu 429, fie cu HTTP 200 + errors.rateLimit. Ambele se reîncearcă aici: înainte, al doilea fel ajungea
 * la joburi ca „nu există date”.
 */
export async function fetchApiFootball(url, options = {}) {
  const fullUrl = await guardUrl(url.startsWith('http') ? url : `${BASE}${url}`, { calendar: options.calendar })   // blacklist sau oprit din admin: aruncă înainte de orice consum
    .catch(e => { if (e.switchedOff) { noteCall(); noteFail(e.message, true); } throw e; });   // jobul apare „eroare”, nu „ok” fără să fi făcut ceva
  const { prio = /[?&](live|ids)=/.test(fullUrl) ? 0 : 1, stop, calendar, ...opt } = options;
  const headers = { 'x-apisports-key': apiKey(), ...(opt.headers || {}) };
  const waits = prio === 0 ? [1_000, 2_000] : [5_000, 20_000, 60_000];

  noteCall();
  for (let attempt = 0; ; attempt++) {
    try {
      await gate(prio, stop);
      const limit = AbortSignal.timeout(prio === 0 ? LIMIT_MS / 2 : LIMIT_MS);
      const res = await fetch(fullUrl, { ...opt, headers, signal: opt.signal ? AbortSignal.any([opt.signal, limit]) : limit });
      noteHeaders(res.headers);
      let limited = res.status === 429, data;
      if (!limited) {
        if (!res.ok) throw new Error(`HTTP ${res.status} — ${fullUrl}`);
        data = await res.json();
        limited = !!data?.errors?.rateLimit;
        if (data?.errors?.requests) noteDayOver();
      }
      if (!limited) {
        noteApiErrors(data?.errors);
        res.json = async () => data;
        return res;
      }
      noteLimited();
      throw new Error(`prea multe cereri pe minut — ${fullUrl}`);
    } catch (e) {
      if (e.stopped || opt.signal?.aborted) throw e;
      if (attempt >= waits.length) { noteFail(e.message); throw e; }
      await sleep(waits[attempt]);
    }
  }
}
