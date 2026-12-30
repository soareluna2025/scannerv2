// Alegerea celor trei meciuri de la bot, trecere cu trecere. Rulare: node --test --experimental-test-module-mocks scripts/test-rotate.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter, fromPick } from '../api/utils/transmit-core.js';

const KO = '2026-12-29T19:45:00Z', MIN = 60_000;
// avg: id -> media ceruta; price: id -> centi, null (fara oferta), 'cazut' (Polymarket nu raspunde) sau 'fara' (fara piata)
function rig(names, { auto = true, entry = null } = {}) {
  const s = { t: Date.parse('2026-12-29T20:06:00Z'), avg: {}, price: {}, src: {}, goals: {}, minute: 20, auto, gone: new Set(), logs: [] };
  s.rows = names.map((home, i) => ({ fixture_id: i + 1, kickoff: KO, bot: false, attempted: false, data: fromPick({ fixture_id: i + 1, home, away: 'Rival' + (i + 1), kickoff: KO, lambda_total: 3 }) }));
  for (const r of s.rows) { s.avg[r.fixture_id] = 0.5 - r.fixture_id / 100; s.price[r.fixture_id] = 85; }
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, (kickoff|data), /.test(sql) && /state='active' AND kickoff/.test(sql)) return { rows: structuredClone(s.rows) };
    if (/^SELECT fixture_id, state, kickoff/.test(sql)) return { rows: s.rows.map(r => ({ ...structuredClone(r), state: 'active' })) };
    if (/^SELECT auto/.test(sql)) return { rows: [{ auto: s.auto }] };
    const to = /SET bot=(TRUE|FALSE)/.exec(sql);
    if (to) for (const id of p[0].slice(1, -1).split(',').map(Number)) s.rows.find(r => r.fixture_id === id).bot = to[1] === 'TRUE';
    return { rows: [] };
  };
  const getLive = () => s.rows.filter(r => !s.gone.has(r.fixture_id)).map(r => ({ fixture: { id: r.fixture_id, date: KO, status: { short: '1H', elapsed: s.minute } }, teams: {}, league: { id: 43 }, events: [],
    goals: { home: s.goals[r.fixture_id] || 0, away: 0 }, _src: s.src[r.fixture_id] }));
  s.tr = createTransmitter({ query, getLive, fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [1], now: () => s.t,
    getAction: id => (s.avg[id] == null ? null : { onTarget: 0, shots: Math.round(s.avg[id] * 1000) / 1000 * s.minute, corners: 0, at: s.t }),
    readSlugs: async ids => new Map(ids.map(id => [id, 'slug-' + id])),
    priceOf: async id => { const p = s.price[id]; return { market: p !== 'fara', cents: typeof p === 'number' ? p : null, failed: p === 'cazut' }; },
    env: entry == null ? {} : { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async () => ({ ok: true, json: async () => ({ exclude_minute: 75, buy_cents: entry - 1, max_entry_cents: entry, held_match_ids: s.held || [] }) }) });
  s.turn = async (after = MIN) => {
    s.t += after; const log = console.log, before = s.logs.length;
    console.log = (...a) => s.logs.push(a.join(' '));
    try { await s.tr.rotate(); await s.tr.sync(); await new Promise(r => setTimeout(r, 5)); } finally { console.log = log; }
    s.fresh = s.logs.slice(before);
    return s.rows.filter(r => r.bot).map(r => r.fixture_id);
  };
  s.why = async id => (await s.tr.list()).find(m => m.fixture_id === id);
  return s;
}

test('fara pret cunoscut nu ocupa loc la bot; revine singur cand apare pretul', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  s.price[1] = null;
  assert.deepEqual(await s.turn(), [2, 3, 4]); assert.equal((await s.why(1)).why, 'pret necunoscut');
  s.price[1] = 86; assert.deepEqual(await s.turn(), [1, 2, 3]);
});
test('un meci deja la bot ramane cel mult 2 minute fara pret', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  assert.deepEqual(await s.turn(), [1, 2, 3]);
  s.price[2] = null; assert.deepEqual(await s.turn(), [1, 2, 3]);                 // o lipsa scurta
  s.price[2] = 88; await s.turn(); s.price[2] = null;                             // pretul a aparut: se numara din nou
  assert.deepEqual(await s.turn(), [1, 2, 3]); assert.deepEqual(await s.turn(), [1, 3, 4]);
});
test('Polymarket nu raspunde pentru niciun meci: alegerea merge ca inainte, iar jurnalul o spune o singura data', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  await s.turn(); for (const id of [1, 2, 3, 4]) s.price[id] = 'cazut';
  for (let i = 0; i < 5; i++) assert.deepEqual(await s.turn(), [1, 2, 3]);
  assert.equal(s.logs.filter(l => /nu raspunde pentru niciun meci/.test(l)).length, 1);
  Object.assign(s.price, { 1: 85, 2: null, 3: 85, 4: 85 }); assert.deepEqual(await s.turn(), [1, 2, 3]); assert.deepEqual(await s.turn(), [1, 3, 4]);
  assert.equal(s.logs.filter(l => /raspunde din nou/.test(l)).length, 1);
});
test('o singura cerere cazuta nu inseamna sursa cazuta', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  s.price[1] = 'cazut'; assert.deepEqual(await s.turn(), [2, 3, 4]);
});

let net, slug = 'epl-bur-lin-2026-12-29';
mock.module('../api/db.js', { namedExports: { query: async () => ({ rows: [{ slug }] }) } });
globalThis.fetch = async url => net(String(url));
const market = { question: 'Burnley vs. Lincoln: O/U 0.5', outcomes: '["Over","Under"]', clobTokenIds: '["11","12"]' };
test('pretul: „nu raspunde" se deosebeste de „fara oferta" si de „fara piata"', async () => {
  const { over05 } = await import('../api/polymarket-prices.js'), json = v => new Response(JSON.stringify(v));
  net = () => new Response('', { status: 500 });
  assert.deepEqual(await over05(1), { market: true, cents: null, failed: true });          // evenimentul nu se poate citi: nu stim ca nu are piata
  slug = 'a'; net = () => json([{ markets: [] }]); assert.deepEqual(await over05(1), { market: false, cents: null, failed: false });
  for (const [i, [book, want]] of [[() => json({ asks: [{ price: '0.87' }] }), { cents: 87, failed: false }], [() => json({ asks: [] }), { cents: null, failed: false }],
    [() => new Response('', { status: 404 }), { cents: null, failed: false }], [() => { throw new Error('timeout'); }, { cents: null, failed: true }]].entries()) {
    slug = 'b' + i; net = u => (u.includes('/events') ? json([{ markets: [{ ...market, clobTokenIds: `["${20 + i}","1"]` }] }]) : book());
    assert.deepEqual(await over05(1), { market: true, ...want });
  }
});
