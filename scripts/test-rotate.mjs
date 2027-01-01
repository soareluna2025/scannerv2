// Alegerea celor sase meciuri de la bot, trecere cu trecere. Rulare: node --test --experimental-test-module-mocks scripts/test-rotate.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTransmitter, fromPick, ROTATE_MS, TOP_COUNT } from '../api/utils/transmit-core.js';

const KO = '2026-12-29T19:45:00Z', MIN = 60_000;
// pts: id -> puncte in ultimele 10 minute (null = fara statistici, 'aduna' = inca nu are 10 minute); age: minute jucate; price: id -> centi, null (fara oferta), 'cazut' (Polymarket nu raspunde) sau 'fara' (fara piata)
// tari = cate meciuri mai bune (id 101...) tin primele locuri: din cele sase raman trei, pe care se bat meciurile testului; turn() nu le arata.
function rig(names, { auto = true, entry = null, tari = 3 } = {}) {
  const s = { t: Date.parse('2026-12-29T20:06:00Z'), pts: {}, age: {}, price: {}, src: {}, goals: {}, minute: 20, min: {}, auto, gone: new Set(), logs: [] };
  const row = (id, home) => ({ fixture_id: id, kickoff: KO, bot: false, attempted: false, data: fromPick({ fixture_id: id, home, away: 'Rival' + id, kickoff: KO, lambda_total: 3 }) });
  s.rows = [...names.map((home, i) => row(i + 1, home)), ...Array.from({ length: tari }, (_, i) => row(101 + i, 'Tare' + (i + 1)))];
  for (const r of s.rows) { s.pts[r.fixture_id] = r.fixture_id > 100 ? 1000 : 50 - r.fixture_id; s.price[r.fixture_id] = 85; }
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
    getAction: id => (s.pts[id] == null ? null : { onTarget: 0, shots: 60, corners: 0, at: s.t }),
    getRecent: id => ({ last10: s.pts[id] === 'aduna' ? null : s.pts[id], played: s.age[id] ?? s.minute }),
    onPolymarket: async () => true, readSlugs: async ids => new Map(ids.map(id => [id, 'slug-' + id])),
    priceOf: async id => { const p = s.price[id]; return { market: p !== 'fara', cents: typeof p === 'number' ? p : null, failed: p === 'cazut' }; },
    env: entry == null ? {} : { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async () => ({ ok: true, json: async () => ({ min_minute: s.first, exclude_minute: 75, buy_cents: entry - 1, max_entry_cents: entry, held_match_ids: s.held || [] }) }) }); };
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
test('lista se reface la 30 s; fara pret, un meci de la bot ramane tot aproape 2 minute', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  assert.equal(ROTATE_MS, 30_000);
  assert.deepEqual(await s.turn(ROTATE_MS), [1, 2, 3]); assert.equal(s.tr.rules().nextIn, 30_000);
  s.pts[4] = 90; assert.deepEqual(await s.turn(ROTATE_MS), [1, 2, 4]);           // clasament nou: se vede la trecerea urmatoare
  s.price[2] = null;
  for (const after of [30, 60, 90]) assert.deepEqual(await s.turn(ROTATE_MS), [1, 2, 4], after + ' s fara pret');
  assert.deepEqual(await s.turn(ROTATE_MS), [1, 3, 4]); assert.equal((await s.why(2)).why, 'pret necunoscut');   // la 120 s iese
  assert.match(readFileSync('api/transmit.js', 'utf8'), /setInterval\(\(\) => transmitter\.rotate\(\), ROTATE_MS\)/);
  assert.match(readFileSync('public/js/transmit.js', 'utf8'), /le reface la 30 de secunde/);
});
test('Polymarket nu raspunde pentru niciun meci: alegerea merge ca inainte, iar jurnalul o spune o singura data', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  await s.turn(); for (const r of s.rows) s.price[r.fixture_id] = 'cazut';
  for (let i = 0; i < 5; i++) assert.deepEqual(await s.turn(), [1, 2, 3]);
  assert.equal(s.logs.filter(l => /nu raspunde pentru niciun meci/.test(l)).length, 1);
  for (const r of s.rows) s.price[r.fixture_id] = 85; s.price[2] = null; assert.deepEqual(await s.turn(), [1, 2, 3]); assert.deepEqual(await s.turn(), [1, 3, 4]);
  assert.equal(s.logs.filter(l => /raspunde din nou/.test(l)).length, 1);
});
test('o singura cerere cazuta nu inseamna sursa cazuta', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  s.price[1] = 'cazut'; assert.deepEqual(await s.turn(), [2, 3, 4]);
});

test('motivul fiecarui meci live din Alese: in jurnal cu numele lui, doar cand se schimba, si pe cartonas', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby', 'Everton', 'Fulham']), out = () => s.fresh.filter(l => /nu e la bot/.test(l)).join('\n');
  s.src[5] = 'goal-api-no-cards'; s.pts[6] = null;
  assert.deepEqual(await s.turn(), [1, 2, 3]);
  assert.match(out(), /Derby - Rival4 \(4\) nu e la bot: locuri ocupate: 46 puncte in ultimele 10 minute, ultimul intrat 47/);
  assert.match(out(), /Everton - Rival5 \(5\) nu e la bot: cartonase necunoscute/); assert.match(out(), /Fulham - Rival6 \(6\) nu e la bot: nu are inca suturi si cornere/);
  assert.equal(out().split('\n').length, 3);
  await s.turn(); assert.equal(out(), '');                                                        // neschimbat = nimic nou in jurnal
  s.pts[4] = 20; await s.turn(); assert.equal(out(), '');
  s.src[5] = undefined; s.pts[5] = 90; s.price[4] = null;
  assert.deepEqual(await s.turn(), [1, 2, 5]);
  assert.match(out(), /Cardiff .* nu e la bot: locuri ocupate: 47 puncte in ultimele 10 minute, ultimul intrat 48/); assert.match(out(), /Derby .* pret necunoscut/); assert.equal(out().split('\n').length, 2);
  assert.deepEqual((await s.why(3)).lost, [[47, 20], [48, 20]]); assert.equal((await s.why(1)).lost, null);
  s.goals[4] = 1; await s.turn(); assert.match(out(), /Derby .* nu e 0-0 in joc/);
  await s.tr.withdraw(1); await s.turn(); assert.match(out(), /Arsenal .* retras de Vlad/);
  s.auto = false; await s.turn(); assert.match(out(), /Arsenal .* manual: netrimis/);
});
test('pretul peste BUY apare ca motiv; meciul cu pariu nu apare', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff'], { entry: 88 }); s.held = [3]; s.price[2] = 91;
  s.auto = false; await s.turn(); s.auto = true; await s.turn();                             // prima trecere: botul isi spune setarile
  assert.deepEqual(s.rows.slice(0, 3).map(r => r.bot), [true, false, false]);
  assert.ok(s.logs.some(l => /Burnley - Rival2 \(2\) nu e la bot: pretul e peste BUY/.test(l))); assert.equal((await s.why(2)).why, 'pret'); s.fresh = []; await s.turn(); assert.ok(!s.fresh.some(l => /Cardiff.*nu e la bot/.test(l)));
});

test('trei boti: cele trei meciuri cu pariu nu ocupa loc, langa ele raman sase de ales', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby', 'Everton', 'Fulham', 'Grimsby', 'Hull', 'Ipswich', 'Jarrow'], { entry: 88, tari: 0 });
  s.held = [1, 2, 3]; await s.hello();                                         // botul isi spune pariurile
  for (const id of s.held) s.rows[id - 1].bot = true;
  assert.deepEqual(await s.turn(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...s.tr.priority().held], [1, 2, 3]);
  assert.match(readFileSync('public/js/transmit.js', 'utf8'), /Pariurile boților/);
});
test('la bot stau primele sase; al saptelea asteapta, cu motivul lui; pe Manual limita e tot sase', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby', 'Everton', 'Fulham', 'Grimsby', 'Hull'], { tari: 0 });
  assert.deepEqual(await s.turn(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual((await s.why(7)).lost, [[43, 20], [44, 20]]); assert.equal((await s.why(7)).bot, false);
  s.pts[8] = 90; assert.deepEqual(await s.turn(), [1, 2, 3, 4, 5, 8]);
  s.auto = false; await assert.rejects(s.tr.addLive(7), /deja sase meciuri/);
  s.rows[0].bot = false; assert.equal(await s.tr.addLive(7), true);
  assert.equal(TOP_COUNT, 3);                                                  // cartonasele verzi din PolyMarket
});
test('un singur meci trece regulile: botul asteapta al doilea', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff'], { tari: 0 }), alone = async () => (await s.tr.list()).filter(m => m.alone).map(m => m.fixture_id);
  await s.turn(); assert.deepEqual(await alone(), []);                          // trei din trei trec
  s.pts[2] = 0; s.pts[3] = null; await s.turn(); assert.deepEqual(await alone(), [1]);   // zero puncte si fara statistici nu se pun la socoteala
  s.pts[2] = 5; s.price[2] = null; await s.turn(); assert.deepEqual(await alone(), [1]);  // la bot inca 2 minute, dar fara pret
  s.price[2] = 86; await s.turn(); assert.deepEqual(await alone(), []);
  s.auto = false; s.rows[1].bot = false; s.rows[2].bot = false; await s.turn(); assert.deepEqual(await alone(), [1]);   // Manual: conteaza doar ce ai trimis
  s.goals[1] = 1; await s.turn(); assert.deepEqual(await alone(), []);
  const ui = readFileSync('public/js/transmit.js', 'utf8');
  assert.match(ui, /botul așteaptă cel mult 60 de secunde altul/); assert.match(ui, /AUTO\?'așteaptă startul':'îl trimiți tu când e live'/);
});
test('clasamentul: puncte in ultimele 10 minute, apoi meciul mai nou, apoi λ; fara 10 minute de date nu intra', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby', 'Everton']);
  Object.assign(s.pts, { 1: 2, 2: 9, 3: 9, 4: 'aduna', 5: 9 }); Object.assign(s.age, { 1: 16, 2: 60, 3: 16, 5: 60 }); s.rows[4].data.lambda_total = 3.4;
  assert.deepEqual(await s.turn(), [2, 3, 5]);
  assert.deepEqual(await Promise.all([3, 5, 2, 1].map(async id => (await s.why(id)).place)), [4, 5, 6, 7]);
  assert.equal((await s.why(4)).why, 'se aduna date'); assert.ok(s.logs.some(l => /Derby .* se aduna date/.test(l)));
});
test('retras de Vlad: ramane retras si dupa o repornire, pana are mai multe puncte', async () => {
  const s = rig(['Burnley', 'Cardiff', 'Derby', 'Everton']);
  await s.turn(); await s.tr.withdraw(2);
  assert.equal(s.rows[1].pulled, 48);
  s.restart(); assert.deepEqual(await s.turn(), [1, 3, 4]); assert.equal((await s.why(2)).pulled, true);
  s.pts[2] = 49; await s.turn(); assert.equal(s.rows[1].pulled, null);
  s.restart(); assert.deepEqual(await s.turn(), [1, 2, 3]);
});
test('zero puncte: ultimul la rand, cu motivul lui; retras de Vlad revine abia cand are mai multe puncte', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby']); s.pts[1] = 0;
  assert.deepEqual(await s.turn(), [2, 3, 4]); assert.equal((await s.why(1)).why, 'fara actiune acum');
  await s.tr.withdraw(2); s.rows[1].bot = false; assert.deepEqual(await s.turn(), [1, 3, 4]);
  s.pts[2] = 49; assert.deepEqual(await s.turn(), [2, 3, 4]);
});

test('sub minutul din bot nu ocupa loc: asteapta in Alese, cu prioritate la date, si intra la minutul lui', async () => {
  const s = rig(['Arsenal', 'Burnley', 'Cardiff', 'Derby'], { entry: 88 }); s.first = 15; s.min[1] = 14;
  await s.hello(); await s.turn();                                             // botul isi spune setarile
  assert.deepEqual(s.rows.filter(r => r.bot && r.fixture_id < 100).map(r => r.fixture_id), [2, 3, 4]);
  assert.equal((await s.why(1)).why, 'asteapta minutul 15'); assert.ok(s.logs.some(l => /Arsenal .* asteapta minutul 15/.test(l)));
  assert.ok(s.tr.priority().chosen.has(1));
  s.min[1] = 15; assert.deepEqual(await s.turn(), [1, 2, 3]);
  s.first = 25; await s.hello(); assert.deepEqual(await s.turn(), []); assert.equal((await s.why(1)).why, 'asteapta minutul 25');   // valoarea vine din bot
  s.auto = false; await assert.rejects(s.tr.addLive(1), /minutul 25/); s.auto = true;
  s.first = undefined; await s.hello(); assert.deepEqual(await s.turn(), [1, 2, 3]);   // bot vechi: fara minut minim, nimic blocat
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
