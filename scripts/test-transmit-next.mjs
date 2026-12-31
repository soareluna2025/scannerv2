// „Ce urmeaza" pentru pagina „Cursa" din bot. Rulare: node --test scripts/test-transmit-next.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter, fromPick, hashOf, upcomingOf } from '../api/utils/transmit-core.js';

const T0 = Date.parse('2026-12-31T05:00:00Z');
const row = (id, kickoff, more = {}) => {
  const data = { ...fromPick({ fixture_id: id, home: 'Gazde ' + id, away: 'Oaspeti', home_logo: 'https://x.test/a.png', kickoff, lambda_total: 3.1 }), ...more, updated_at_utc: '2026-12-31T04:00:00.000Z' };
  return { fixture_id: id, state: 'active', bot: false, attempted: false, data, data_hash: hashOf(data), sent_hash: null, sent_at: null, checked_at: new Date(T0) };
};
test('lista: doar ce urmeaza, in ordinea orei; meciul abia inceput ramane pana la minutul lui', () => {
  const live = (minute, home = 0) => ({ status: 'live', status_short: '1H', minute, score: { home, away: 0 } });
  const rows = [row(1, '2026-12-31T18:00:00Z'), row(2, '2026-12-31T15:10:00Z'), row(3, '2027-01-03T15:00:00Z'), row(4, '2026-12-31T04:00:00Z'),
    row(5, '2026-12-31T04:52:00Z', live(8)), row(6, '2026-12-31T04:40:00Z', live(20)), row(7, '2026-12-31T04:52:00Z', live(8, 1)), row(8, '2026-12-31T16:00:00Z', { status: 'postponed' })];
  const list = upcomingOf(rows, T0, 15);
  assert.deepEqual(list.map(x => x.id), ['5', '2', '1']);
  assert.deepEqual(list[0], { id: '5', home: { name: 'Gazde 5', logo: 'https://x.test/a.png' }, away: { name: 'Oaspeti', logo: null }, competition: null, kickoff_utc: '2026-12-31T04:52:00.000Z', lambda_total: 3.1, minute: 8 });
});
test('pleaca cu semnalul obisnuit, fara cereri in plus; un mesaj pierdut o trimite din nou', async () => {
  let clock = T0, ok = true; const posts = [], rows = [row(1, '2026-12-31T15:10:00Z')];
  const query = async sql => ({ rows: /^SELECT fixture_id, data, checked_at/.test(sql) ? structuredClone(rows) : [] });
  const tr = createTransmitter({ query, getLive: () => [], fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [], now: () => clock,
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' }, fetchFn: async (_, o) => { posts.push(JSON.parse(o.body)); return { ok, status: ok ? 200 : 503 }; } });
  ok = false; await tr.sync(); ok = true; clock += 10_000; await tr.sync();
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.map(p => [p.matches.length, p.upcoming.length]), [[0, 1], [0, 1]]);
  clock += 10_000; await tr.sync(); assert.equal(posts.length, 2);          // nimic nou = nicio cerere in plus
  clock += 60_000; await tr.sync(); assert.equal(posts[2].upcoming[0].id, '1');   // o data pe minut, ca botul repornit sa o aiba din nou
});
