// Scorul live de rezerva (MoviOdds). Rulare: node --test --experimental-test-module-mocks scripts/test-live-backup.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readScore, readStatus, buildLive } from '../api/utils/live-backup.js';

const T = Date.parse('2026-12-28T15:30:00Z'), iso = ms => new Date(ms).toISOString();
const clock = (o, at = T) => ({ clock: { minute: 30, second: 0, ticking: true, period: 1, phase: 'first_half', ref: iso(at), ref_minute: 30, ref_second: 0, ...o }, updated_at: iso(at) });
const fx = (id, home, away) => ({ fixture: { id, date: '2026-12-28T15:00:00Z', status: { short: 'NS' } }, league: { id: 39, name: 'Premier League' }, teams: { home: { id: 1, name: home }, away: { id: 2, name: away } }, goals: {} });
const mo = (home, away, score, stats) => ({ home, away, league: 'England', kickoff_utc: '2026-12-28T15:00:00Z', score, stats, quotes: [{ odds_dec: 1.2 }] });

test('scorul: doar forma „2-1"', () => {
  assert.deepEqual(readScore('2-1'), { home: 2, away: 1 });
  for (const s of [null, undefined, '', '2', 'x-1', 21]) assert.equal(readScore(s), null);
});
test('minutul si repriza', () => {
  const s = (o, t = T) => { const r = readStatus(clock(o), t); return [r.short, r.elapsed, r.extra]; };
  assert.deepEqual(s({}), ['1H', 30, null]);
  assert.deepEqual(s({}, T + 130_000), ['1H', 32, null]);                       // ceasul merge intre doua cereri
  assert.deepEqual(s({}, T + 20 * 60_000), ['1H', 30, null]);                   // flux oprit: nu inventam minute
  assert.deepEqual(s({ minute: 47, ref_minute: 47 }), ['1H', 45, 2]);
  assert.deepEqual(s({ phase: 'half_time', ticking: false, minute: 45, period: 2 }), ['HT', 45, null]);
  assert.deepEqual(s({ phase: undefined, ticking: false, minute: 45, period: 2 }), ['HT', 45, null]);
  assert.deepEqual(s({ phase: 'second_half', period: 2, minute: 93, ref_minute: 93 }), ['2H', 90, 3]);
  assert.equal(s({ phase: 'ended' })[0], 'FT');
  assert.deepEqual(readStatus(undefined, T), { short: 'LIVE', elapsed: null, extra: null });
});
test('meci negasit sau fara scor nu apare; meci terminat pleaca cu scorul final; cotele nu trec mai departe', () => {
  const r = buildLive([fx(1, 'Woking', 'Yeovil Town'), fx(2, 'Worthing', 'Aldershot Town'), fx(3, 'Carlisle', 'Hartlepool'), fx(4, 'Dover', 'Ebbsfleet United')],
    [mo('Woking', 'Yeovil', '1-0', clock({})), mo('Worthing', 'Aldershot', null, clock({})), mo('Carlisle', 'Hartlepool', '2-2', clock({ phase: 'ended' }))], T);
  assert.deepEqual(r.matches.map(m => [m.fixture.id, m.goals, m.fixture.status.elapsed]), [[1, { home: 1, away: 0 }, 30]]);
  assert.deepEqual(r.finished, { 3: { home: 2, away: 2, status: 'FT' } });
  assert.ok(!JSON.stringify(r.matches).includes('odds'));
});

test('scannerul: trece pe rezerva dupa un minut, nu trimite la bot, revine singur', async () => {
  let off = 0; const real = Date.now; Date.now = () => T + off;
  const timers = [], keep = global.setInterval, sql = [], calls = { api: 0, movi: 0 }, sent = [];
  let api = 'ok', movi = [mo('Woking', 'Yeovil', '1-0', clock({}))], bot = 0, moviSwitch = '0';
  process.env.FOOTBALL_API_KEY = 'x'; process.env.MOVIODDS_KEY = 'y';
  mock.module('../api/db.js', { namedExports: { query: async (q, p) => { sql.push(q);
    if (q.includes("key='moviodds_off'")) return { rows: [{ value: moviSwitch }] };
    if (q.includes('FROM fixtures f')) return { rows: [{ id: 1, match_date: '2026-12-28T15:00:00Z', league_id: 39, league: 'Premier League', country: 'England', home_team_id: 1, home: 'Woking', away_team_id: 2, away: 'Yeovil Town' }] };
    return { rows: [] }; } } });
  const am = { ...fx(1, 'Woking', 'Yeovil Town'), goals: { home: 0, away: 0 } }; am.fixture = { ...am.fixture, status: { short: '1H', elapsed: 29 } };
  global.fetch = async u => {
    if (String(u).includes('moviodds')) { calls.movi++; return { ok: true, status: 200, json: async () => ({ matches: movi }) }; }
    calls.api++;
    return { ok: true, status: 200, headers: new Headers(), json: async () => (api === 'ok' ? { errors: [], response: u.includes('live=') ? [am] : [] } : { errors: { plan: 'expirat' }, response: [] }) };
  };
  global.setInterval = (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; };
  global.wsBroadcast = (type, p) => sent.push([type, p]);
  global.onLiveData = () => { bot++; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    (await import('../api/cron/scanner.js')).startScanner();
    const backup = timers.find(x => x.ms === 5_000).fn, live = timers.find(x => x.ms === 2_000).fn;
    await wait(200);
    assert.equal(global.lastLiveData.source, undefined); assert.equal(global.lastLiveData.matches[0].goals.home, 0);
    await backup(); assert.equal(calls.movi, 0);                                   // API merge: zero apeluri
    const botBefore = bot; api = 'down';
    off = 30_000; await backup(); assert.equal(calls.movi, 0);
    off = 61_000; await backup();
    assert.equal(calls.movi, 1); assert.equal(global.lastLiveData.source, 'MoviOdds');
    assert.deepEqual(global.lastLiveData.matches[0].goals, { home: 1, away: 0 });
    assert.equal(global.lastLiveData.matches[0].fixture.status.elapsed, 31);
    const n = sql.length;
    off = 66_000; await backup(); assert.equal(calls.movi, 1);                     // cel mult o cerere pe minut
    assert.ok(!sql.slice(n).some(q => /INSERT|UPDATE/.test(q)));
    assert.equal(bot, botBefore);                                                  // nimic la bot
    off = 122_000; movi = []; await backup();
    assert.deepEqual(global.lastLiveData.matches, []); assert.deepEqual(global.lastLiveData.removed.map(x => x.id), [1]);
    api = 'ok'; await live(); assert.equal(global.lastLiveData.source, undefined); assert.equal(bot, botBefore + 1);   // revine singur
    off = 130_000; const m = calls.movi; await backup(); assert.equal(calls.movi, m);
  } finally { Date.now = real; global.setInterval = keep; }
});
