import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTransmitter } from './transmit-core.js';

test('sends an authenticated heartbeat when selected matches are unchanged', async () => {
  let clock = 1_000_000;
  const requests = [];
  const unchangedMatch = {
    source_match_id: '12345',
    status_short: 'NS',
    kickoff_utc: new Date(clock + 60 * 60_000).toISOString(),
  };
  const query = async sql => {
    if (String(sql).startsWith("SELECT fixture_id, data, checked_at, sent_hash")) {
      return { rows: [{
        fixture_id: 12345,
        data: unchangedMatch,
        checked_at: new Date(clock).toISOString(),
        sent_hash: 'unchanged-hash',
      }] };
    }
    return { rows: [] };
  };
  const transmitter = createTransmitter({
    query,
    fetchFixtures: async () => [],
    getLive: () => [],
    fetchFn: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, status: 200 };
    },
    env: { TRANSMIT_BASE_URL: 'https://aloha-bot.example', TRANSMIT_TOKEN: 'test-token' },
    now: () => clock,
    heartbeatIntervalMs: 30_000,
  });

  await transmitter.sync();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body).matches, []);

  clock += 10_000;
  await transmitter.sync();
  assert.equal(requests.length, 1, 'must not heartbeat on every 10-second scanner cycle');

  clock += 21_000;
  await transmitter.sync();
  assert.equal(requests.length, 2, 'must refresh the Aloha-Bot heartbeat after 30 seconds');
  assert.deepEqual(JSON.parse(requests[1].options.body).matches, []);
});
