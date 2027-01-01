// La bot pleaca toate meciurile live din Alese, trecere cu trecere. Rulare: node --test --experimental-test-module-mocks scripts/test-rotate.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTransmitter, fromPick, ROTATE_MS, TOP_COUNT, limitOf } from '../api/utils/transmit-core.js';

const KO = '2026-12-29T19:45:00Z', MIN = 60_000;
// lam: id -> λ; shots: id -> suturi pe poarta (null = fara statistici); min: id -> minutul; price: id -> centi.
function rig(names, { auto = true, bot = false } = {}) {
  const s = { t: Date.parse('2026-12-29T20:06:00Z'), shots: {}, price: {}, src: {}, goals: {}, minute: 20, min: {}, auto, gone: new Set(), logs: [] };
  const row = (id, home) => ({ fixture_id: id, kickoff: KO, bot: false, attempted: false, data: fromPick({ fixture_id: id, home, away: 'Rival' + id, kickoff: KO, lambda_total: 3 }) });
  s.rows = names.map((home, i) => row(i + 1, home)); s.asked = [];
  for (const r of s.rows) { s.shots[r.fixture_id] = 1; s.price[r.fixture_id] = 85; r.data.lambda_total = Math.max(0.5, Math.round((4 - r.fixture_id / 10) * 100) / 100); }
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, (kickoff|data), /.test(sql) && /state='active' AND kickoff/.test(sql)) return { rows: structuredClone(s.rows) };
    if (/fixture_id<>\$1/.test(sql)) return { rows: structuredClone(s.rows.filter(r => r.fixture_id !== p[0])) };
    if (/^SELECT fixture_id, state, kickoff/.test(sql)) return { rows: s.rows.map(r => ({ ...structuredClone(r), state: 'active' })) };
    if (/^SELECT auto/.test(sql)) return { rows: [{ auto: s.auto }] };
    if (/SET pulled=/.test(sql)) { const r = s.rows.find(x => x.fixture_id === p[0]); if (r) r.pulled = p[1]; }
    if (/pulled IS NOT NULL/.test(sql)) return { rows: s.rows.filter(r => r.pulled != null).map(r => ({ fixture_id: String(r.fixture_id), pulled: r.pulled })) };
    const to = /SET bot=(TRUE|FALSE)/.exec(sql);
    if (to) for (const id of p[0].slice(1, -1).split(',').map(Number)) s.rows.find(r => r.fixture_id === id).bot = to[1] === 'TRUE';
    return { rows: [] };
  };
  const getLive = () => s.rows.filter(r => !s.gone.has(r.fixture_id)).map(r => ({ fixture: { id: r.fixture_id, date: KO, status: { short: '1H', elapsed: s.min[r.fixture_id] ?? s.minute } }, teams: {}, league: { id: 43 }, events: [],
    goals: { home: s.goals[r.fixture_id] || 0, away: 0 }, _src: s.src[r.fixture_id] }));
  s.restart = () => { s.tr = createTransmitter({ query, getLive, fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [1], now: () => s.t,
    getAction: id => (s.shots[id] == null ? null : { onTarget: s.shots[id], shots: 9, corners: 0, at: s.t }), readLambda: async id => s.rows.find(r => r.fixture_id === id).data.lambda_total, onTop: ids => { s.green = ids; },
    getRecent: () => ({ last10: 0, played: 20 }),
    onPolymarket: async () => true, readSlugs: async ids => new Map(ids.map(id => [id, 'slug-' + id])),
    priceOf: async id => { s.asked.push(id); const p = s.price[id]; return { market: p !== 'fara', cents: typeof p === 'number' ? p : null, failed: p === 'cazut' }; },
    env: !bot ? {} : { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async () => ({ ok: true, json: async () => ({ min_minute: s.first, exclude_minute: 75, buy_cents: 96, buy_steps: [[0, 80], [2, 84], [2.5, 88], [3, 92], [3.3, 94], [3.7, 96]].map(([from_lambda, cents]) => ({ from_lambda, cents })), held_match_ids: s.held || [] }) }) }); };
  s.restart();
  s.turn = async (after = MIN) => {
    s.t += after; const log = console.log, before = s.logs.length;
    console.log = (...a) => s.logs.push(a.join(' '));
    try { await s.tr.rotate(); await s.tr.sync(); await new Promise(r => setTimeout(r, 5)); } finally { console.log = log; }
    s.fresh = s.logs.slice(before);
    return s.rows.filter(r => r.bot && r.fixture_id < 100).map(r => r.fixture_id);
  };
  s.hello = async () => { s.auto = false; for (const r of s.rows) r.bot = false; await s.turn(); s.auto = true; };   // niciun meci la bot: semnalul de viata aduce setarile
  s.why = async id => (await s.tr.list()).find(m => m.fixture_id === id);
  return s;
}

const many = n => Array.from({ length: n }, (_, i) => 'Gazde' + (i + 1)), ids = n => Array.from({ length: n }, (_, i) => i + 1);

test('toate meciurile live din Alese pleaca la bot, nu sase: fara statistici, prea scumpe si sub minutul lui', async () => {
  const s = rig(many(40), { bot: true }); s.first = 15; s.shots[3] = null; s.price[4] = 99; s.price[5] = null; s.price[6] = 'cazut'; s.min[7] = 2;
  await s.hello();
  assert.deepEqual(await s.turn(), ids(40));
  assert.equal(ROTATE_MS, 30_000);
});
test('nu pleaca: cu gol, cu rosu, trecut de ultimul minut, cu cartonase nestiute sau fara λ; motivul e in jurnal o singura data', async () => {
  const s = rig(many(6), { bot: true }), out = () => s.fresh.filter(l => /nu e la bot/.test(l)).join('\n');
  await s.hello();
  s.goals[1] = 1; s.min[2] = 75; s.src[3] = 'goal-api-no-cards'; s.rows[3].data.lambda_total = null;
  assert.deepEqual(await s.turn(), [5, 6]);
  assert.match(out(), /Gazde1 .* nu e 0-0 in joc/); assert.match(out(), /Gazde2 .* a trecut de minutul din bot/);
  assert.match(out(), /Gazde3 .* cartonase necunoscute/); assert.match(out(), /Gazde4 .* nu are λ/);
  await s.turn(); assert.equal(out(), '');
});
test('un gol scoate meciul de la bot, celelalte raman', async () => {
  const s = rig(many(3)); assert.deepEqual(await s.turn(), [1, 2, 3]);
  s.goals[2] = 1; assert.deepEqual(await s.turn(), [1, 3]);
});
test('locul pe cartonas: λ, apoi suturile pe poarta, apoi meciul mai nou', async () => {
  const s = rig(many(4)); for (const [i, l] of [3.15, 3.78, 3.84, 3.81].entries()) s.rows[i].data.lambda_total = l;
  Object.assign(s.shots, { 2: 4, 3: 2, 4: 4 }); s.min[4] = 40; await s.turn();
  assert.deepEqual(await Promise.all([2, 4, 3, 1].map(async id => (await s.why(id)).place)), [1, 2, 3, 4]);
});
test('meciurile cu pariu raman la bot si se urmaresc mai departe', async () => {
  const s = rig(many(10), { bot: true }); s.held = [1, 2, 3]; await s.hello();
  for (const id of s.held) s.rows[id - 1].bot = true;
  assert.deepEqual(await s.turn(), ids(10)); assert.deepEqual([...s.tr.priority().held], [1, 2, 3]);
  s.goals[1] = 1; assert.deepEqual(await s.turn(), ids(10));
  assert.match(readFileSync('public/js/transmit.js', 'utf8'), /Pariurile boților/);
});
test('retras de Vlad: nu se mai intoarce singur, nici dupa o repornire; „Trimite” il duce inapoi', async () => {
  const s = rig(many(3)); await s.turn(); await s.tr.withdraw(2); s.shots[2] = 20;
  assert.deepEqual(await s.turn(), [1, 3]); s.restart(); assert.deepEqual(await s.turn(), [1, 3]); assert.equal((await s.why(2)).pulled, true);
  assert.equal(await s.tr.addLive(2), true); assert.deepEqual(await s.turn(), [1, 2, 3]);
});
test('pe Manual trimite Vlad cate vrea, si sub minutul din bot', async () => {
  const s = rig(many(12), { auto: false, bot: true }); s.first = 15; s.minute = 3; await s.hello();
  for (const id of ids(12)) assert.equal(await s.tr.addLive(id), true);
  for (const r of s.rows) r.bot = true;
  assert.deepEqual(await s.turn(), ids(12));
  s.goals[5] = 1; assert.equal((await s.turn()).includes(5), false);
});
test('cartonasele verzi: primele trei dupa λ care sunt la pretul treptei lor', async () => {
  const s = rig(many(6), { bot: true }); await s.hello();                       // λ 3.9, 3.8, 3.7, 3.6, 3.5, 3.4
  Object.assign(s.price, { 1: 97, 2: 96, 3: 'fara', 4: 95, 5: 94, 6: null }); await s.turn();
  assert.deepEqual(s.green, [2, 5, 6]); assert.equal(TOP_COUNT, 3);
  s.minute = 5; s.first = 15; await s.hello(); await s.turn(); assert.deepEqual(s.green, []);
});
test('pretul dupa λ, ca in bot', () => {
  const steps = [[0, 80], [2, 84], [2.5, 88], [3, 92], [3.3, 94], [3.7, 96]].map(([from_lambda, cents]) => ({ from_lambda, cents }));
  assert.deepEqual([0.9, 1.99, 2, 2.62, 2.99, 3, 3.3, 3.69, 3.7, 5].map(l => limitOf(steps, l)), [80, 80, 84, 88, 88, 92, 94, 94, 96, 96]);
  assert.deepEqual([limitOf(null, 3), limitOf(steps, null)], [null, null]);
});
test('nu mai exista regulile vechi', () => {
  for (const f of ['api/utils/transmit-core.js', 'api/transmit.js', 'public/js/transmit.js']) assert.doesNotMatch(readFileSync(f, 'utf8'), /BOT_COUNT|primele (șase|sase)|cele mai bune (șase|sase)|60 de secunde|minimum 3 puncte|max_entry/);
});

let net, slug = 'epl-bur-lin-2026-12-29';
mock.module('../api/db.js', { namedExports: { query: async () => ({ rows: [{ slug }] }) } });
globalThis.fetch = async url => net(String(url));
const market = { question: 'Burnley vs. Lincoln: O/U 0.5', outcomes: '["Over","Under"]', clobTokenIds: '["11","12"]' };
test('pretul: „nu raspunde" se deosebeste de „fara oferta" si de „fara piata"', async () => {
  const { over05 } = await import('../api/polymarket-prices.js'), json = v => new Response(JSON.stringify(v));
  net = () => new Response('', { status: 500 });
  assert.deepEqual(await over05(1), { market: true, cents: null, failed: true });          // evenimentul nu se poate citi: nu stim ca nu are piata
  slug = 'd'; net = u => (u.includes('/events') ? json([{ markets: [{ ...market, clobTokenIds: '["77","1"]' }] }]) : json({ asks: [{ price: '0.875' }] }));
  assert.deepEqual(await over05(1), { market: true, cents: 87.5, failed: false });
  slug = 'a'; net = () => json([{ markets: [] }]); assert.deepEqual(await over05(1), { market: false, cents: null, failed: false });
  for (const [i, [book, want]] of [[() => json({ asks: [{ price: '0.87' }] }), { cents: 87, failed: false }], [() => json({ asks: [] }), { cents: null, failed: false }],
    [() => new Response('', { status: 404 }), { cents: null, failed: false }], [() => { throw new Error('timeout'); }, { cents: null, failed: true }]].entries()) {
    slug = 'b' + i; net = u => (u.includes('/events') ? json([{ markets: [{ ...market, clobTokenIds: `["${20 + i}","1"]` }] }]) : book());
    assert.deepEqual(await over05(1), { market: true, ...want });
  }
});
