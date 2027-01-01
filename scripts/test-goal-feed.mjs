// GOAL API, sursa live provizorie (Vlad, 28.12.2026): doar meciurile Polymarket, cereri puține, nimic inventat, oprit = ca înainte.
// Rulare: node --test --experimental-test-module-mocks scripts/test-goal-feed.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createGoalFeed, parse, readStats, toEvents } from '../api/utils/goal-feed.js';
import { needsBackup } from '../api/utils/backup-stats.js';
import { applyFixture } from '../api/utils/transmit-core.js';

const T0 = Date.parse('2026-12-28T15:00:00Z'), M = 60_000, iso = t => new Date(t).toISOString();
const ours = (id, home, away, t = T0) => ({ fixture: { id, date: iso(t) }, league: { id: 43 }, teams: { home: { id: id * 10, name: home }, away: { id: id * 10 + 1, name: away } } });
const rest = (id, home, away, h, a, min, t, period = 'FIRST_HALF') => ({ id, homeTeamName: home, awayTeamName: away, homeTeamScore: String(h), awayTeamScore: String(a), matchMinute: String(min), matchPeriod: period, kickoffUtc: iso(T0), clockUpdatedAt: iso(t) });
const push = (id, h, a, min, t, x = {}) => ({ id, clock: { minute: String(min), elapsed: min, extra: null, period: 'FIRST_HALF', updatedAt: iso(t) }, match_hometeam_score: String(h), match_awayteam_score: String(a), goalscorer: [], cards: [], statistics: [], ...x });
const STATS = [{ type: 'Corners', home: '1', away: '0' }, { type: 'On Target', home: '2', away: '0' }, { type: 'Off Target', home: '1', away: '0' }];

function rig(fixtures, { slots = 25, left = 995, priority } = {}) {
  const r = { t: T0, list: [], calls: [], sockets: [], left, one: {}, fail: null };
  class Socket extends EventEmitter {
    constructor(url, o) { super(); r.auth = o?.headers?.Authorization; this.sent = []; r.sockets.push(this); queueMicrotask(() => this.emit('open')); }
    send(s) { const m = JSON.parse(s); this.sent.push(m); if (m.type === 'auth') queueMicrotask(() => this.msg({ type: 'auth_success', data: { maxSubscriptions: slots } })); }
    msg(m) { this.emit('message', JSON.stringify(m)); }
    close() { this.closed = true; this.emit('close'); }
  }
  r.feed = createGoalFeed({ key: () => 'k', loadFixtures: async () => fixtures, Socket, now: () => r.t, priority,
    fetchFn: async url => { r.calls.push(url); if (r.fail) return new Response('{}', { status: r.fail }); r.left--;
      return new Response(JSON.stringify({ data: url.endsWith('/live') ? r.list : r.one[url.split('/').pop()] }), { headers: { 'x-ratelimit-remaining': String(r.left), 'x-ratelimit-limit': '1000' } }); } });
  r.ws = () => r.sockets.at(-1);
  r.subs = () => { const s = new Set(); for (const m of r.ws()?.sent || []) { if (m.type === 'subscribe') s.add(m.matchId); if (m.type === 'unsubscribe') s.delete(m.matchId); } return [...s]; };
  r.at = async t => { r.t = t; await r.feed.work(); await new Promise(ok => setTimeout(ok, 2)); };
  return r;
}

test('scor lipsă sau perioadă necunoscută = nicio citire, nu 0–0', () => {
  assert.equal(parse({ homeTeamScore: '', awayTeamScore: '0', matchPeriod: 'FIRST_HALF', matchMinute: '5' }), null);
  assert.equal(parse({ homeTeamScore: '0', awayTeamScore: '0', matchPeriod: 'NOT_STARTED' }), null);
  assert.equal(parse({ homeTeamScore: 0, awayTeamScore: 0, matchPeriod: 'HALF_TIME', matchMinute: 'Half Time' }).elapsed, 45);
});
test('șuturi și cornere; fără cifre sau zero peste tot = null, deci MoviOdds', () => {
  assert.deepEqual(readStats(STATS, 24), { onTarget: 2, shots: 3, corners: 1 });
  assert.equal(readStats([], 24), null);
  assert.equal(readStats(STATS.map(s => ({ ...s, home: '0', away: '0' })), 24), null);
});
test('cartonașul roșu ajunge la bot, chiar fără echipă cunoscută', () => {
  const ev = toEvents({ home: 0, away: 1, goals: [{ time: '45+2', away_scorer: 'X', home_scorer: '' }], cards: [{ time: '30', card: 'red card', home_fault: '', away_fault: 'Y' }, { time: '31', card: 'red card' }, { time: '9', card: 'yellow card', home_fault: 'Fredrik' }] }, 1, 2);
  const s = applyFixture({ score: {}, home_team: { id: 1 }, away_team: { id: 2 }, cards: {}, goals: [] }, { fixture: { status: { short: '1H', elapsed: 45, extra: 2 } }, goals: { home: 0, away: 1 }, teams: {}, events: ev });
  assert.deepEqual(s.cards, { home_yellow: 1, away_yellow: 0, home_red: 1, away_red: 1 });
  assert.deepEqual([s.goals[0].team, s.goals[0].minute, s.goals[0].extra_minute], ['away', 45, 2]);
});
test('leagă după nume și oră, trece pe canal, golul vine fără cereri', async () => {
  const r = rig([ours(1, 'Farnham Town', 'Dorking Wanderers'), ours(2, 'Woking', 'Yeovil Town')]);
  await r.at(T0 - 10 * M); assert.equal(r.calls.length, 0);          // înainte de start: nicio cerere
  r.list = [rest('a', 'Farnham', 'Dorking', 0, 0, 1, T0 + M), rest('z', 'Altii', 'Straini', 3, 0, 1, T0 + M)];
  await r.at(T0 + M); await r.at(T0 + M + 2000);
  assert.deepEqual(r.feed.live().map(m => m.fixture.id), [1]); assert.deepEqual(r.subs(), ['a']);
  assert.equal(r.feed.stats(1), null); assert.equal(r.feed.live()[0]._src, 'goal-api-no-cards');   // doar din listă: roșiile nu se știu
  const n = r.calls.length;
  r.t = T0 + 2 * M; r.ws().msg({ type: 'match_update', data: push('a', 1, 0, 2, r.t, { statistics: STATS, goalscorer: [{ time: '2', home_scorer: 'A' }] }) });
  const m = r.feed.live()[0];
  assert.deepEqual([m.goals.home, m.goals.away, m.fixture.status.short, m.fixture.status.elapsed, m._at], [1, 0, '1H', 2, T0 + 2 * M]);
  const sent = applyFixture({ score: {}, home_team: {}, away_team: {}, cards: {}, goals: [] }, m); assert.equal(sent.live_source, 'goal-api');
  assert.equal('live_source' in applyFixture(sent, { ...m, _src: undefined }), false);   // înapoi la API-Football
  assert.equal(m.teams.home.id, 10); assert.equal(r.calls.length, n);
  assert.deepEqual(r.feed.stats(1), { onTarget: 2, shots: 3, corners: 1, at: T0 + 2 * M });
  assert.equal(needsBackup({ ...m, goals: { home: 0, away: 0 }, fixture: { ...m.fixture, status: { short: '1H', elapsed: 20 } } }, r.feed.stats(1), false, r.t), false);
  r.ws().msg({ type: 'match_update', data: push('a', 0, 0, 1, T0 + M) });                                   // citire veche: nu șterge golul
  assert.equal(r.feed.live()[0].goals.home, 1);
  await r.at(T0 + 7 * M); assert.deepEqual(r.feed.status().missing, ['Woking - Yeovil Town']);
});
test('ora din pachet rămâne cea a citirii: date vechi nu par proaspete, după 5 minute meciul iese', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M);
  r.fail = 500; await r.at(T0 + 5 * M); assert.equal(r.feed.live()[0]._at, T0 + 3 * M);
  await r.at(T0 + 9 * M); assert.throws(() => r.feed.live(), /GOAL API: HTTP 500/);
});
test('sursa îngheață: minutul merge după ceas, cel mult 45, și se îndreaptă când revine', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]), minute = () => r.feed.live()[0].fixture.status.elapsed;
  const tick = async (min, m = min) => { r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, m, T0 + m * M)]; await r.at(T0 + min * M); };
  await tick(30); assert.equal(minute(), 30);
  await tick(32, 30); assert.equal(minute(), 30);                                   // două minute: încă normal
  await tick(35, 30); assert.equal(minute(), 35);
  await tick(37); assert.equal(minute(), 37);
  for (let m = 40; m <= 58; m += 2) await tick(m, 37);
  assert.equal(minute(), 45);
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 45, T0 + 60 * M, 'HALF_TIME')]; await r.at(T0 + 60 * M);
  r.t += 4 * M; assert.deepEqual([minute(), r.feed.live()[0].fixture.status.short], [45, 'HT']);
});
test('canalul care tace 2 minute și jumătate sau nu mai răspunde se redeschide', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  const step = async s => { for (let i = 0; i < s; i += 5) await r.at(r.t + 5000); };
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M); await r.at(T0 + 3 * M + 2000);
  await step(140); assert.equal(r.sockets.length, 1);                               // fără pong deloc: doar liniștea contează
  await step(25); assert.equal(r.sockets.length, 2);
  r.ws().ping = function () { if (!this.dead) this.emit('pong'); };
  await step(40); assert.equal(r.sockets.length, 2);
  r.ws().dead = true; await step(35); assert.equal(r.sockets.length, 3);
});
test('pornit la pauză: cifrele se cer o singură dată, iar media nu mai lipsește', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]); r.one.statistics = { match: { fullTime: STATS }, hasStatistics: true };
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 45, T0 + 47 * M, 'HALF_TIME')]; await r.at(T0 + 50 * M); assert.equal(r.feed.stats(1), null);
  for (let i = 1; i < 20; i++) await r.at(T0 + 50 * M + i * 15_000);
  assert.deepEqual({ ...r.feed.stats(1), at: 0 }, { onTarget: 2, shots: 3, corners: 1, at: 0 }); assert.ok(r.t - r.feed.stats(1).at < 180_000);
  assert.equal(r.calls.filter(u => u.endsWith('/statistics')).length, 1);
});
test('canalul cere antetul cu cheia; un pachet fără cifre nu le șterge pe cele bune; de ce nu merge se vede în admin', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M); await r.at(T0 + 3 * M + 2000); assert.equal(r.auth, 'Bearer k');
  r.t = T0 + 4 * M; r.ws().msg({ type: 'match_update', data: push('a', 0, 0, 4, r.t, { statistics: STATS }) });
  r.t = T0 + 5 * M; r.ws().msg({ type: 'match_update', data: push('a', 0, 0, 5, r.t) }); assert.equal(r.feed.stats(1).onTarget, 2); assert.equal(r.feed.stats(1).at, T0 + 4 * M);
  r.ws().close(); await r.at(T0 + 5 * M + 30_000); r.ws().emit('error', new Error('Unexpected server response: 401')); r.ws().emit('close', 1006);
  assert.match(r.feed.status().channel_error, /401/);
});
test('finalurile unei zile, pentru meciurile fără scor la Polymarket', async () => {
  const f = ours(1, 'Woking', 'Yeovil Town'), r = rig([]), done = { ...rest('a', 'Woking', 'Yeovil', 2, 1, 90, T0, 'FINISHED') };
  r.one['2026-12-28?limit=500&offset=0'] = [done]; assert.deepEqual((await r.feed.finals('2026-12-28', [f])).get(1), { home: 2, away: 1 }); assert.equal(r.calls.length, 1);
  r.one['2026-12-28?limit=500&offset=0'] = [{ ...done, matchStatus: 'After ET' }]; assert.equal((await r.feed.finals('2026-12-28', [f])).size, 0);
});
test('golul scos de VAR se întoarce la 0–0', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 1, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M); await r.at(T0 + 3 * M + 2000);
  r.t = T0 + 5 * M; r.ws().msg({ type: 'match_update', data: push('a', 0, 0, 5, r.t) });
  assert.equal(r.feed.live()[0].goals.home, 0);
});
test('peste 25 de meciuri: 0–0 stau pe canal, cele cu gol vechi eliberează locul', async () => {
  const names = ['Arsenal', 'Bologna', 'Cadiz'], r = rig(names.map((n, i) => ours(i + 1, n, 'Rival' + n)), { slots: 2 });
  r.list = names.map((n, i) => rest('g' + i, n, 'Rival' + n, 0, 0, 1, T0 + M)); await r.at(T0 + M); await r.at(T0 + M + 2000);
  assert.equal(r.subs().length, 2); const gone = r.subs()[0], rest3 = ['g0', 'g1', 'g2'].find(x => !r.subs().includes(x));
  r.ws().msg({ type: 'match_update', data: push(gone, 1, 0, 2, r.t + 1) }); await r.at(T0 + 3 * M); assert.ok(r.subs().includes(gone));   // gol proaspăt: rămâne (VAR)
  r.list = names.map((n, i) => rest('g' + i, n, 'Rival' + n, 'g' + i === gone ? 1 : 0, 0, 9, T0 + 9 * M)); await r.at(T0 + 9 * M);
  assert.ok(!r.subs().includes(gone)); assert.ok(r.subs().includes(rest3));
});
test('meciurile din Alese și cel cu pariu au loc pe canal; fără listă rămâne ordinea veche; nicio cerere în plus', async () => {
  const names = ['Arsenal', 'Bologna', 'Cadiz', 'Dortmund'], who = { v: null }, g = i => 'g' + i;
  const r = rig(names.map((n, i) => ours(i + 1, n, 'Rival' + n)), { slots: 2, priority: () => { if (who.v === 'cade') throw new Error('baza'); return who.v; } });
  const list = (min, goals = {}) => names.map((n, i) => rest(g(i), n, 'Rival' + n, goals[i] || 0, 0, min, T0 + min * M));
  r.list = list(1); await r.at(T0 + M); await r.at(T0 + M + 2000);
  const before = r.subs(), out = [0, 1, 2, 3].filter(i => !before.includes(g(i))), calls = r.calls.length;
  assert.equal(before.length, 2);
  who.v = 'cade'; await r.at(r.t + 2000); assert.deepEqual(r.subs(), before);                     // lista nu se citește: nimeni nu e mutat
  who.v = { chosen: new Set([out[0] + 1]), held: new Set() }; await r.at(r.t + 2000);             // tocmai ales: loc la următoarea trecere
  assert.ok(r.subs().includes(g(out[0]))); assert.equal(r.subs().length, 2); assert.equal(r.calls.length, calls);
  who.v = null; const now2 = r.subs(); await r.at(r.t + 2000); assert.deepEqual(r.subs(), now2);
  // Ales cu gol vechi: nu mai are întâietate. Cu pariu: are loc oricum.
  const bet = out[1], old = out[0]; r.list = list(3, { [bet]: 1, [old]: 1 }); await r.at(T0 + 4 * M);
  who.v = { chosen: new Set([old + 1]), held: new Set([bet + 1]) }; r.list = list(12, { [bet]: 1, [old]: 1 }); await r.at(T0 + 12 * M);
  assert.ok(r.subs().includes(g(bet))); assert.ok(!r.subs().includes(g(old))); assert.equal(r.subs().length, 2);
});
test('loc refuzat: meciul ales reîncearcă după un minut, celelalte după zece', async () => {
  for (const [chosen, back] of [[true, true], [false, false]]) {
    const r = rig([ours(1, 'Woking', 'Yeovil Town')], { priority: () => ({ chosen: new Set(chosen ? [1] : []), held: new Set() }) });
    r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M); await r.at(T0 + 3 * M + 2000);
    r.ws().msg({ type: 'subscribe_response', success: false, data: { matchId: 'a' } });
    const asked = () => r.ws().sent.filter(m => m.type === 'subscribe').length, n = asked();
    await r.at(r.t + 30_000); assert.equal(asked(), n); await r.at(r.t + 40_000); await r.at(r.t + 2000);
    assert.equal(r.sockets.reduce((t, s) => t + s.sent.filter(m => m.type === 'subscribe').length, 0) > n, back);
  }
});
test('finalul: apare o dată, rămâne pentru bot; „final” la minutul 30 nu e crezut', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 30, T0 + 30 * M)]; await r.at(T0 + 30 * M); await r.at(T0 + 30 * M + 2000);
  r.t = T0 + 31 * M; r.ws().msg({ type: 'match_update', data: push('a', 0, 0, 30, r.t, { clock: { period: 'FINISHED', updatedAt: iso(r.t) } }) });
  assert.equal(r.feed.live()[0].fixture.status.short, '1H');
  r.t = T0 + 108 * M; r.ws().msg({ type: 'match_update', data: push('a', 0, 1, 90, r.t, { clock: { minute: '90+3', elapsed: 90, extra: 3, period: 'SECOND_HALF', updatedAt: iso(r.t) } }) });
  r.t += M; r.ws().msg({ type: 'match_update', data: push('a', 0, 1, 90, r.t, { clock: { period: 'FINISHED', updatedAt: iso(r.t) } }) });
  assert.deepEqual([r.feed.live()[0].fixture.status.short, r.feed.live()[0].goals.away], ['FT', 1]);
  r.t += 10 * M; assert.equal(r.feed.live().length, 0);
  const b = r.feed.byIds([1])[0]; assert.equal(b.fixture.status.short, 'FT'); assert.equal(b._at, r.t);
});
test('ceasul lor înghețat la 70: finalul se crede după minutul afișat', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 1, 0, 70, T0 + 85 * M, 'SECOND_HALF')]; await r.at(T0 + 85 * M); await r.at(T0 + 85 * M + 2000);
  const end = (t, h) => r.ws().msg({ type: 'match_update', data: push('a', h, 0, 70, t, { clock: { period: 'FINISHED', updatedAt: iso(t) } }) });
  r.t = T0 + 90 * M; end(r.t, 1); assert.notEqual(r.feed.byIds([1])[0]?.fixture.status.short, 'FT');   // afișat 75: prea devreme
  for (let t = T0 + 91 * M; t <= T0 + 109 * M; t += 2 * M) { r.t = t; r.ws().msg({ type: 'match_update', data: push('a', 1, 0, 70, t, { clock: { minute: '70', elapsed: 70, period: 'SECOND_HALF', updatedAt: iso(t) } }) }); }
  assert.equal(r.feed.live()[0].fixture.status.elapsed, 90);
  r.t = T0 + 110 * M; end(r.t, 2); assert.deepEqual([r.feed.byIds([1])[0].fixture.status.short, r.feed.byIds([1])[0].goals.home], ['FT', 2]);
});
test('meci dispărut din listă: întrebat direct, finalul nu se pierde', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')], { slots: 25 });
  r.list = [rest('a', 'Woking', 'Yeovil', 2, 0, 90, T0 + 107 * M, 'SECOND_HALF')]; await r.at(T0 + 107 * M);
  r.list = []; r.one.a = { ...rest('a', 'Woking', 'Yeovil', 2, 1, 90, T0 + 110 * M, 'FINISHED') };
  for (let i = 1; i < 6; i++) await r.at(T0 + (107 + 2.1 * i) * M);
  assert.deepEqual(r.feed.byIds([1])[0].goals, { home: 2, away: 1 });
});
test('o zi întreagă, de la 13:40 la miezul nopții: sub cererile rămase, iar la capăt se oprește', async () => {
  const fx = []; for (let h = -2; h < 7; h++) for (let i = 0; i < 6; i++) fx.push(ours((h + 3) * 100 + i, `Unu${h + 3}x${i}`, `Doi${h + 3}x${i}`, T0 + h * 60 * M));
  const r = rig(fx, { left: 950 });
  for (let t = T0 - 140 * M; t < T0 + 480 * M; t += 10_000) await (r.t = t, r.feed.work());      // cel mai rău caz: niciun meci găsit
  assert.ok(r.calls.length < 900, String(r.calls.length)); assert.ok(r.calls.length > 200);
  const q = rig(fx, { left: 14 }); for (let t = T0; t < T0 + 400 * M; t += 10_000) await (q.t = t, q.feed.work());
  assert.ok(q.left >= 10, String(q.left));
});
test('canal căzut: se redeschide singur și se abonează din nou', async () => {
  const r = rig([ours(1, 'Woking', 'Yeovil Town')]);
  r.list = [rest('a', 'Woking', 'Yeovil', 0, 0, 3, T0 + 3 * M)]; await r.at(T0 + 3 * M); await r.at(T0 + 3 * M + 2000); r.ws().close();
  await r.at(T0 + 3 * M + 20_000); await r.at(T0 + 3 * M + 22_000); assert.equal(r.sockets.length, 2); assert.deepEqual(r.subs(), ['a']);
  r.feed.stop(); assert.ok(r.ws().closed); assert.deepEqual(r.feed.live(), []);
});

process.env.API_FOOTBALL_KEY = 'x';
const db = new Map(); let net = 0;
const query = async (sql, p) => {
  if (/SELECT key, value FROM app_settings/.test(sql)) return { rows: [...db].map(([key, value]) => ({ key, value })) };
  const k = /VALUES \('(\w+)'/.exec(sql); if (k && /app_settings/.test(sql)) db.set(k[1], p[0]);
  return { rows: [], rowCount: 0 };
};
mock.module('../api/db.js', { namedExports: { query, logError: async () => {} }, defaultExport: { query } });
globalThis.fetch = async () => { net++; return new Response('{"response":[]}'); };
test('comutatorul: pornit = nicio cerere API-Football; oprit = pleacă din nou, iar setarea veche rămâne', async () => {
  const sw = await import('../api/utils/api-switch.js'), { fetchApiFootball } = await import('../api/utils/fetch-api.js');
  assert.equal(await sw.goalOn(), false); assert.equal(await sw.apiOff(), false);
  await sw.setGoalOn(true); assert.equal(await sw.apiOff(), true); assert.equal(sw.apiOffNow(), false);
  await assert.rejects(fetchApiFootball('/fixtures?live=all'), /GOAL API/); assert.equal(net, 0);
  const football = (await import('../api/football.js')).default; let body; const res = { setHeader() {}, status() { return res; }, json(b) { body = b; } };
  global.lastLiveData = { matches: [], ts: Date.now() }; await football({ query: {} }, res); assert.deepEqual(body.response, []); assert.equal(net, 0);
  await sw.setGoalOn(false); await fetchApiFootball('/fixtures?live=all'); assert.equal(net, 1);
});
