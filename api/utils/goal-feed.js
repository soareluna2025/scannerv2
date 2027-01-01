// api/utils/goal-feed.js — GOAL API, sursa live PROVIZORIE cât API-Football nu are abonament (Vlad, 28.12.2026).
// Doar meciurile legate de Polymarket. Se pornește și se oprește din admin (Unelte > Control); oprit = totul merge ca înainte.
// Întoarce meciurile în forma API-Football, pe codurile noastre, deci scannerul, cartonașele și botul le citesc la fel.
// Consum: canalul live (25 de meciuri odată) nu costă cereri; lista tuturor meciurilor live costă o cerere, la 40–120 s.
import { findMatch } from './backup-stats.js';
import { combine } from './polymarket-score.js';

const BASE = 'https://api.goal-api.com/v1', SOCKET = 'wss://api.goal-api.com/ws';
const LIST_FAST = 40_000, LIST_SLOW = 120_000, LIST_MAX = 600_000;
const KEEP = 60, STOP = 10;             // cereri păstrate pentru finaluri și reporniri; sub STOP nu mai pleacă niciuna până la reîncărcare
const STALE = 5 * 60_000;               // fără nicio veste de 5 minute: meciul iese din Live, nu arătăm un scor vechi
const FROZEN = 150_000;                 // ceasul lor stă pe loc deși se joacă (31.12: 5 și 8 minute la Al-Ittihad - Al Taawon): minutul se ține după ora noastră
const SILENT = 150_000;                 // canalul trimite cam la un minut de joc; mai mult = îl redeschidem
const FINAL_SHOW = 5_000;               // cât stă finalul în listă, ca scannerul să-l salveze
const VAR_MS = 6 * 60_000, MIN = 60_000;
const PERIOD = { FIRST_HALF: '1H', HALF_TIME: 'HT', SECOND_HALF: '2H', EXTRA_TIME: 'ET', PENALTIES: 'P' };
const int = v => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const time = v => { if (!v) return NaN; const s = String(v); return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z'); };

// O citire (listă, meci sau canal) în aceeași formă; null = nu se poate folosi (mai bine nimic decât un 0–0 inventat).
export function parse(x) {
  const c = x?.clock || {}, period = String(c.period ?? x?.matchPeriod ?? '').toUpperCase();
  const home = int(x?.match_hometeam_score ?? x?.homeTeamScore), away = int(x?.match_awayteam_score ?? x?.awayTeamScore);
  if (home === null || away === null || (!PERIOD[period] && period !== 'FINISHED')) return null;
  const minute = int(c.elapsed) ?? int(x.matchElapsed) ?? int(parseInt(c.minute ?? x.matchMinute, 10));
  const elapsed = period === 'HALF_TIME' ? 45 : minute;
  if (elapsed === null && period !== 'FINISHED' && period !== 'PENALTIES') return null;
  return { period, elapsed, extra: period === 'HALF_TIME' ? null : int(c.extra ?? x.matchExtra), home, away, clockAt: time(c.updatedAt ?? x.clockUpdatedAt),
    cards: Array.isArray(x.cards) ? x.cards : null, goals: Array.isArray(x.goalscorer) ? x.goalscorer : null, stats: Array.isArray(x.statistics) ? x.statistics : null };
}

// Șuturi și cornere pentru media de acțiune; null = GOAL nu urmărește meciul (atunci întrebăm MoviOdds).
export function readStats(list, minute) {
  const sum = name => { const s = (list || []).find(v => String(v.type).toLowerCase() === name); const h = int(s?.home), a = int(s?.away); return h === null || a === null ? null : h + a; };
  const onTarget = sum('on target'), off = sum('off target'), corners = sum('corners');
  if (onTarget === null || off === null || corners === null) return null;
  const shots = onTarget + off + (sum('blocked shots') ?? sum('shots blocked') ?? 0);
  return shots + corners === 0 && minute >= 10 ? null : { onTarget, shots, corners };
}

export function toEvents(st, homeId, awayId) {
  const out = [], at = v => { const [m, e] = String(v ?? '').split('+'); return { elapsed: int(parseInt(m, 10)), extra: int(parseInt(e, 10)) }; };
  const left = { home: st.home, away: st.away };
  for (const g of st.goals || []) {
    const side = g.home_scorer || g.home_scorer_id ? 'home' : g.away_scorer || g.away_scorer_id ? 'away' : null;
    if (!side || left[side]-- <= 0) continue;
    const info = String(g.info || '');
    out.push({ type: 'Goal', detail: /own/i.test(info) ? 'Own Goal' : /pen/i.test(info) ? 'Penalty' : 'Normal Goal', time: at(g.time),
      team: { id: side === 'home' ? homeId : awayId }, player: { name: g[side + '_scorer'] || null } });
  }
  for (const c of st.cards || []) {
    const kind = String(c.card ?? c.type ?? c.card_type ?? ''), red = /red/i.test(kind);
    if (!red && !/yellow/i.test(kind)) continue;
    const away = !(c.home_fault || c.home_player_id) && !!(c.away_fault || c.away_player_id);   // echipa necunoscută: cartonașul se numără oricum (la gazde)
    out.push({ type: 'Card', detail: red ? 'Red Card' : 'Yellow Card', time: at(c.time), team: { id: away ? awayId : homeId }, player: { name: c[away ? 'away_fault' : 'home_fault'] || null } });
  }
  return out;
}

// loadFixtures = meciurile noastre de pe Polymarket care se pot juca acum; Socket = clasa din pachetul „ws”.
// priority() = { chosen, held }: codurile meciurilor din Alese și ale celor cu pariu; null = lista nu se poate citi acum.
export function createGoalFeed({ key, loadFixtures, Socket, fetchFn = fetch, now = Date.now, log = () => {}, poly = null, priority = () => null, base = BASE, socketUrl = SOCKET }) {
  let ours = [], oursAt = -Infinity, listAt = -Infinity, okAt = 0, busy = false, error = null, unfound = [];
  let left = null, limit = null, resetAt = 0;
  let ws = null, ready = false, chError = null, max = 25, wsTry = 0, wsNext = 0, heard = 0, asked = 0, ponged = 0;
  const games = new Map(), byGoal = new Map(), subs = new Set(), denied = new Map();   // games: codul nostru -> starea

  const playing = g => g.st && g.st.period !== 'FINISHED';
  const fresh = g => now() - g.at < STALE;

  async function get(path) {
    if (left !== null && left <= STOP && now() < resetAt) throw new Error('cererile de azi s-au terminat');
    const r = await fetchFn(base + path, { headers: { Authorization: 'Bearer ' + key() }, signal: AbortSignal.timeout(12_000) });
    const h = n => { const v = r.headers.get(n); return v !== null && Number.isFinite(Number(v)) ? Number(v) : null; };
    left = h('x-ratelimit-remaining') ?? left; limit = h('x-ratelimit-limit') ?? limit;
    const d = new Date(now()), midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1), rs = h('x-ratelimit-reset');
    resetAt = rs && rs * 1000 > now() && rs * 1000 <= now() + 26 * 3_600_000 ? rs * 1000 : midnight;
    if (r.status === 429) { left = 0; throw new Error('cererile de azi s-au terminat'); }
    if (r.status === 401 || r.status === 403) throw new Error('cheia e refuzată');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).data;
  }

  function apply(g, x, live) {
    const st = parse(x);
    if (!st) return;
    const old = g.st;
    if (old?.period === 'FINISHED') return;
    if (old && (st.clockAt < old.clockAt)) return;                        // citire mai veche decât ce avem
    if (st.period === 'FINISHED' && !((old ? minuteOf(g).elapsed : st.elapsed) >= 85)) return;   // minutul afișat, nu ceasul înghețat; „final” trimis din greșeală în timpul meciului
    if (Number.isNaN(st.clockAt) && old) st.clockAt = old.clockAt;
    for (const k of ['cards', 'goals', 'stats']) if (!st[k] || (k === 'stats' && !st[k].length)) st[k] = old?.[k] ?? null;   // lista nu le are: rămân cele de pe canal
    if (x.statistics?.length) g.statsAt = now();
    if (old && old.home + old.away !== st.home + st.away) { g.goalAt = now(); g.rise = st.home + st.away > old.home + old.away; }
    if (st.period === 'FINISHED') { g.finalAt = now(); g.after = old?.period; if (st.elapsed === null) st.elapsed = old?.elapsed ?? 90; }
    if (!old || st.period !== old.period || st.elapsed !== old.elapsed || st.extra !== old.extra) g.movedAt = now();
    g.st = st; g.at = now(); g.gone = 0;
    if (live) heard = now();
  }

  function link(list) {
    const rows = list.map(x => ({ x, home: x.homeTeamName, away: x.awayTeamName, league: x.leagueName, kickoff_utc: new Date(time(x.kickoffUtc) || NaN) }))
      .map(r => ({ ...r, kickoff_utc: Number.isNaN(+r.kickoff_utc) ? null : r.kickoff_utc.toISOString() }));
    const ids = new Set(list.map(x => String(x.id))), picks = new Map();
    unfound = [];
    for (const f of ours) {
      const g = games.get(f.fixture.id);
      if (g) { if (!ids.has(g.goalId)) g.gone++; continue; }
      const hit = findMatch(f, rows);
      if (!hit) { if (now() > Date.parse(f.fixture.date) + 5 * MIN) unfound.push(f); continue; }
      picks.set(f, String(hit.x.id));
    }
    for (const [f, id] of picks) {
      // Același meci GOAL cerut de două meciuri ale noastre = nesigur, nu legăm niciunul.
      if (byGoal.has(id) || [...picks.values()].filter(v => v === id).length > 1) { unfound.push(f); continue; }
      const g = { f, goalId: id, st: null, at: 0, statsAt: 0, goalAt: 0, gone: 0, asked: 0, askAt: 0, linkedAt: now(), statsAsked: false };
      games.set(f.fixture.id, g); byGoal.set(id, g);
      log(`GOAL: ${f.teams.home.name} - ${f.teams.away.name} legat`);
    }
    for (const x of list) { const g = byGoal.get(String(x.id)); if (g) apply(g, x, false); }
  }

  // Cine stă pe canal: pariul botului, apoi 0–0 și golurile proaspete (VAR) din Alese, apoi celelalte la fel, apoi restul. Cât e loc, nimeni nu e scos.
  // Fără loc pe canal nu se știu cartonașele, deci meciul nu poate ajunge la bot. Lista Alese nu se citește = ordinea fără ea.
  const first = () => { try { return priority() || {}; } catch { return {}; } };
  function wanted() {
    const { chosen, held } = first(), id = g => Number(g.f.fixture.id);
    const rank = new Map([...games.values()].filter(g => playing(g) && !(denied.get(g.goalId) > now())).map(g => [g,
      held?.has(id(g)) ? 0 : !(scoreOf(g).home + scoreOf(g).away === 0 || now() - g.goalAt < VAR_MS) ? 3 : chosen?.has(id(g)) ? 1 : 2]));
    return [...rank.keys()].sort((a, b) => rank.get(a) - rank.get(b) || subs.has(b.goalId) - subs.has(a.goalId) || (a.st.elapsed ?? 0) - (b.st.elapsed ?? 0)).slice(0, max);
  }
  const send = o => { try { ws.send(JSON.stringify(o)); } catch { /* închiderea canalului tratează */ } };
  function channel() {
    const want = new Set(wanted().map(g => g.goalId));
    if (!want.size) { if (ws && !subs.size) shut(); else for (const id of subs) drop(id); return; }
    if (!ws) { if (now() >= wsNext) open(); return; }
    if (!ready) return;
    for (const id of [...subs]) if (!want.has(id)) drop(id);
    for (const id of want) if (!subs.has(id)) { subs.add(id); send({ type: 'subscribe', resource: 'match', matchId: id }); }
    if (asked && ponged && ponged < asked && now() - asked > 10_000) { log('GOAL: legătura nu mai răspunde, o redeschid'); return shut(); }
    if (now() - asked >= 15_000) { asked = now(); try { ws.ping?.(); } catch { /* închiderea canalului tratează */ } }
    if (now() - heard > SILENT && [...subs].some(id => byGoal.get(id).st.period !== 'HALF_TIME')) { log('GOAL: canalul tace, îl redeschid'); shut(); }
  }
  function drop(id) { subs.delete(id); if (ready) send({ type: 'unsubscribe', resource: 'match', matchId: id }); }
  function shut() { const s = ws; ws = null; ready = false; subs.clear(); if (s) { try { s.close(); } catch { /* deja închis */ } } }
  function open() {
    const s = ws = new Socket(socketUrl, { headers: { Authorization: 'Bearer ' + key() } }); heard = now(); asked = ponged = 0;   // fără antet, canalul nu se deschide
    wsNext = now() + Math.min(5_000 * 2 ** wsTry++, 5 * MIN);
    s.on('open', () => { if (ws === s) send({ type: 'auth', apiKey: key() }); });
    s.on('pong', () => { if (ws === s) ponged = now(); });   // un server care nu răspunde deloc la ping nu e socotit căzut
    s.on('message', raw => {
      if (ws !== s) return;
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === 'auth_success') { ready = true; chError = null; wsTry = 0; heard = now(); if (m.data?.maxSubscriptions > 0) max = m.data.maxSubscriptions; log(`GOAL: canal deschis, ${max} locuri`); return channel(); }
      if (m.type === 'match_update') { const g = byGoal.get(String(m.data?.id)); if (g) apply(g, m.data, true); return; }
      if (m.type === 'subscribe_response' && m.success === false) { const id = String(m.data?.matchId ?? ''); subs.delete(id);
        const fid = Number(byGoal.get(id)?.f.fixture.id), { chosen, held } = first();
        denied.set(id, now() + (chosen?.has(fid) || held?.has(fid) ? 1 : 10) * MIN); return;   // locul abia eliberat poate fi încă ocupat la ei: cele alese reîncearcă repede
      }
      if (m.type === 'error') { chError = m.error?.code || 'eroare'; log(`GOAL canal: ${m.error?.code || 'eroare'}`); if (!ready || m.error?.category === 'authentication') { wsNext = now() + 5 * MIN; shut(); } }
    });
    s.on('error', e => { if (ws === s) chError = String(e?.message || 'eroare').slice(0, 80); });
    s.on('close', code => { if (ws !== s) return; if (!ready) chError ||= 'închis ' + (code ?? ''); if (chError) log('GOAL canal: ' + chError); ws = null; ready = false; subs.clear(); });
  }

  // Un meci dispărut din listă fără final: îl întrebăm direct, de cel mult 4 ori.
  async function askGone() {
    for (const g of games.values()) {
      if (!playing(g) || g.gone < 2 || now() - g.at < 3 * MIN || g.asked >= 4 || now() < g.askAt) continue;
      g.asked++; g.askAt = now() + 5 * MIN;
      const d = await get('/fixtures/' + encodeURIComponent(g.goalId)); if (d) apply(g, d, false);
      return;
    }
  }

  // Canalul trimite cifrele abia la următorul minut jucat, iar la pauză tace: după o pornire, meciul ar sta fără medie.
  // O singură cerere pe meci, doar dacă după 20 de secunde tot nu avem cifre.
  async function askStats() {
    for (const g of games.values()) {
      if (g.statsAsked || !playing(g) || !fresh(g) || g.st.stats?.length || !(g.st.elapsed >= 5) || now() - g.linkedAt < 20_000) continue;
      g.statsAsked = true;
      const d = await get(`/fixtures/${encodeURIComponent(g.goalId)}/statistics`), list = d?.match?.fullTime;
      if (Array.isArray(list) && list.length && !g.st.stats?.length) { g.st.stats = list; g.statsAt = now(); }
      return;
    }
  }

  function every() {
    const t = now(), start = f => Date.parse(f.fixture.date);
    const waiting = [...games.values()].some(g => playing(g) && !subs.has(g.goalId)) || ours.some(f => !games.has(f.fixture.id) && t >= start(f) - MIN && t < start(f) + 15 * MIN);
    // Împarte cererile rămase până la reîncărcare, ca să ajungă toată ziua.
    const pace = left === null ? 0 : (resetAt - t) / Math.max(1, left - KEEP);
    return Math.min(LIST_MAX, Math.max(waiting ? LIST_FAST : LIST_SLOW, pace));
  }

  async function work() {
    if (busy || !key()) return;
    busy = true;
    try {
      if (now() - oursAt > MIN) {
        ours = await loadFixtures(); oursAt = now();
        const keep = new Set(ours.map(f => f.fixture.id));
        for (const [id, g] of games) if (!keep.has(id) && !(playing(g) && fresh(g)) && !(now() - g.finalAt < 60 * MIN)) { games.delete(id); byGoal.delete(g.goalId); }
      }
      const due = ours.some(f => { const g = games.get(f.fixture.id); return g ? playing(g) || !g.st : now() >= Date.parse(f.fixture.date) - MIN; });
      if (due && now() - listAt >= every()) {
        listAt = now();
        const list = await get('/fixtures/live');
        if (!Array.isArray(list)) throw new Error('răspuns neașteptat');
        okAt = now(); link(list); await askGone();
      }
      await askStats();
      error = null;
    } catch (e) { if (error !== e.message) log('GOAL: ' + e.message); error = e.message; }
    finally { busy = false; }
    // Finalul anunțat de Polymarket închide meciul, dacă și la GOAL e pe sfârșite.
    for (const g of games.values()) if (playing(g) && minuteOf(g).elapsed >= 85 && poly?.get(g.f._pm?.slug)?.ended) { g.after = g.st.period; g.st = { ...g.st, period: 'FINISHED' }; g.finalAt = g.at = now(); }
    poly?.work(ours.filter(f => f._pm?.slug && now() >= Date.parse(f.fixture.date) && !games.get(f.fixture.id)?.finalAt).map(f => f._pm)).catch(() => {});
    channel();
  }

  // Scorul: GOAL și Polymarket la un loc (combine); fără Polymarket rămâne cel de la GOAL.
  const scoreOf = g => combine({ score: { home: g.st.home, away: g.st.away }, at: g.goalAt, rise: g.rise }, poly?.get(g.f._pm?.slug));

  // Minutul de acum. Sursa înghețată ar ține meciul la 65 când se joacă 72, iar botul ar crede-o. Cel mult finalul reprizei.
  function minuteOf(g) {
    const { period, elapsed, extra } = g.st, cap = period === 'FIRST_HALF' ? 45 : period === 'SECOND_HALF' ? 90 : 0, held = now() - g.movedAt;
    if (!(held > FROZEN) || extra || !(elapsed < cap)) return { elapsed, extra };
    return { elapsed: Math.min(cap, elapsed + Math.floor(held / MIN)), extra: null };
  }

  function shape(g) {
    const { _pm, ...f } = g.f, st = { ...g.st, ...minuteOf(g), ...scoreOf(g) }, fin = st.period === 'FINISHED';
    return { ...f, fixture: { ...f.fixture, status: { short: fin ? (g.after === 'PENALTIES' ? 'PEN' : g.after === 'EXTRA_TIME' ? 'AET' : 'FT') : PERIOD[st.period], long: '', elapsed: st.elapsed, extra: st.extra } },
      goals: { home: st.home, away: st.away }, events: toEvents(st, f.teams.home.id, f.teams.away.id), _at: fin ? now() : g.at, _src: st.cards ? 'goal-api' : 'goal-api-no-cards' };   // finalul nu îmbătrânește
  }

  // Finalurile unei zile (UTC), pentru meciurile fără scor la Polymarket. O zi întreagă = câteva cereri, deci se cere rar (scanner.js).
  async function finals(day, fixtures) {
    const rows = [];
    for (let off = 0, page = 0; page < 6; page++, off += 500) {
      const list = await get(`/results/date/${day}?limit=500&offset=${off}`);
      if (!Array.isArray(list) || !list.length || (rows.length && String(list[0].id) === String(rows[0].x.id))) break;
      for (const x of list) { const t = time(x.kickoffUtc); rows.push({ x, home: x.homeTeamName ?? x.homeTeam?.name, away: x.awayTeamName ?? x.awayTeam?.name, league: x.leagueName || '', kickoff_utc: Number.isNaN(t) ? null : new Date(t).toISOString() }); }
      if (list.length < 100) break;
      off += list.length - 500;
    }
    const out = new Map();
    for (const f of fixtures) {
      const x = findMatch(f, rows)?.x; if (!x) continue;
      const home = int(x.homeTeamScore ?? x.homeScore), away = int(x.awayTeamScore ?? x.awayScore), how = [x.matchStatus, x.status, x.match_status].join(' ');
      if (home === null || away === null || String(x.matchPeriod ?? 'FINISHED').toUpperCase() !== 'FINISHED' || /extra|\bet\b|pen|aet|postp|canc|aband|award/i.test(how)) continue;
      out.set(f.fixture.id, { home, away });
    }
    log(`GOAL finaluri ${day}: ${rows.length} în listă, ${out.size} din ${fixtures.length} găsite`);
    return out;
  }

  return {
    work, finals,
    // Lista live, ca răspunsul /fixtures?live=all. Aruncă dacă GOAL chiar nu merge: scannerul scrie motivul, nu „0 meciuri”.
    live() {
      if (!key()) throw new Error('GOAL API: cheia nu e pe server');
      const out = [...games.values()].filter(g => (playing(g) && fresh(g)) || now() - g.finalAt < FINAL_SHOW).map(shape);
      if (!out.length && error) throw new Error('GOAL API: ' + error);
      return out;
    },
    byIds: ids => ids.map(id => games.get(Number(id))).filter(g => g?.st && (g.finalAt || fresh(g))).map(shape),
    stats(id) {
      const g = games.get(Number(id));
      if (!g || !playing(g) || !fresh(g)) return null;
      const s = readStats(g.st.stats, g.st.elapsed);
      return s && { ...s, at: g.st.period === 'HALF_TIME' ? g.at : g.statsAt };   // la pauză cifrele stau pe loc
    },
    status: () => ({ key: !!key(), left, limit, error, channel: ready, channel_error: ready ? null : chError, on_channel: subs.size, linked: [...games.values()].filter(g => playing(g) && fresh(g)).length,
      ok_s: okAt ? Math.round((now() - okAt) / 1000) : null, poly: poly?.status() || null, missing: unfound.map(f => `${f.teams.home.name} - ${f.teams.away.name}`) }),
    stop() { poly?.stop(); shut(); games.clear(); byGoal.clear(); denied.clear(); ours = []; unfound = []; oursAt = listAt = -Infinity; error = null; },
  };
}
