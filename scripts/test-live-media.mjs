import test from 'node:test';
import assert from 'node:assert/strict';
import { needsBackup } from '../api/utils/backup-stats.js';
import { createGoalFeed, readStats } from '../api/utils/goal-feed.js';

const match = (home, away, minute = 18) => ({
  fixture: { id: 1, date: '2026-12-30T15:00:00.000Z', status: { short: '1H', elapsed: minute } },
  goals: { home, away },
  teams: { home: { name: 'Home FC' }, away: { name: 'Away FC' } },
});

test('MoviOdds backup remains eligible after either team scores', () => {
  assert.equal(needsBackup(match(1, 0), null, true, Date.parse('2026-12-30T15:18:00Z')), true);
  assert.equal(needsBackup(match(0, 2), null, true, Date.parse('2026-12-30T15:18:00Z')), true);
});

test('MoviOdds backup still respects the minute limit and playing status', () => {
  assert.equal(needsBackup(match(0, 0, 71), null, true, Date.now()), false);
  assert.equal(needsBackup({ ...match(0, 0), fixture: { ...match(0, 0).fixture, status: { short: 'FT', elapsed: 90 } } }, null, true, Date.now()), false);
});

test('GOAL statistics request retries after a transient provider failure', async () => {
  let clock = Date.parse('2026-12-30T15:00:00Z');
  let statsCalls = 0;
  const kickoff = new Date(clock).toISOString();
  const liveFixture = {
    id: 'goal-1', homeTeamName: 'Home FC', awayTeamName: 'Away FC', leagueName: 'Test League', kickoffUtc: kickoff,
    clock: { period: 'FIRST_HALF', elapsed: 10, updatedAt: kickoff },
    homeTeamScore: 0, awayTeamScore: 0,
  };
  const fetchFn = async url => {
    if (url.endsWith('/fixtures/live')) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: [liveFixture] }) };
    if (url.endsWith('/statistics')) {
      statsCalls++;
      if (statsCalls === 1) return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { match: { fullTime: [
        { type: 'On Target', home: 2, away: 1 },
        { type: 'Off Target', home: 3, away: 2 },
        { type: 'Corners', home: 4, away: 1 },
      ] } } }) };
    }
    throw new Error('Unexpected URL: ' + url);
  };
  class FakeSocket {
    on() {}
    send() {}
    close() {}
  }
  const feed = createGoalFeed({
    key: () => 'test-key',
    loadFixtures: async () => [match(0, 0)],
    Socket: FakeSocket,
    fetchFn,
    now: () => clock,
    base: 'https://goal.test/v1',
    socketUrl: 'wss://goal.test/ws',
  });

  await feed.work();
  clock += 21_000;
  await feed.work();
  assert.equal(statsCalls, 1);
  clock += 60_001;
  await feed.work();
  assert.equal(statsCalls, 2);
  assert.deepEqual(feed.stats(1), { onTarget: 3, shots: 8, corners: 5, at: clock });
});

test('GOAL partial statistics are not converted into invented zero values', () => {
  assert.equal(readStats([{ type: 'On Target', home: 1, away: 0 }], 18), null);
  assert.deepEqual(readStats([
    { type: 'On Target', home: 1, away: 0 },
    { type: 'Off Target', home: 2, away: 1 },
    { type: 'Corners', home: 0, away: 0 },
  ], 18), { onTarget: 1, shots: 4, corners: 0 });
});
