import express from 'express';
import pg from 'pg';
import { createTransmitter } from './api/utils/transmit-core.js';

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
  ssl: { rejectUnauthorized: false },
});
const query = (sql, params) => pool.query(sql, params);

let simulatedFixture = null;
let clock = Date.now();
const tx = createTransmitter({
  query,
  env: {
    TRANSMIT_TEST_BASE_URL: process.env.TRANSMIT_TEST_BASE_URL,
    TRANSMIT_TEST_TOKEN: process.env.TRANSMIT_TEST_TOKEN,
    // Intentionally no production destination or production token.
  },
  now: () => clock,
  getLive: () => [],
  fetchFixtures: async () => simulatedFixture ? [simulatedFixture] : [],
});

const app = express();
app.get('/health', (_req, res) => res.json({ ok: true, role: 'isolated-transmit-sandbox' }));
const server = app.listen(process.env.PORT || 3000, '0.0.0.0', () => {
  console.log('[sandbox] isolated sender online; production destination disabled');
  if (!process.env.POSTGRES_URL) {
    console.log('[sandbox] waiting for isolated POSTGRES_URL; no database or production access');
    return;
  }
  runSelfTest().catch(err => console.error('[sandbox] SELF_TEST_FAILED:', err.message));
});

async function runSelfTest() {
  const fixtureId = 99126015;
  const kickoff = new Date(clock - 60_000).toISOString();
  const pick = {
    fixture_id: fixtureId, league_id: 999, league_name: 'SANDBOX TEST',
    country: 'TEST', home_id: 9101, away_id: 9102,
    home: 'Sandbox Home', away: 'Sandbox Away',
    kickoff, market: 'test-only', p_cal: 0.5, lambda_total: 2.25,
  };

  await tx.add([pick]);
  await tx.sync();

  const first = await query('SELECT sent_hash, sent_at, last_error FROM transmit_test_deliveries WHERE fixture_id=$1', [fixtureId]);
  if (!first.rows[0]?.sent_hash) throw new Error('initial POST was not confirmed: ' + (first.rows[0]?.last_error || 'no delivery record'));
  const firstHash = first.rows[0].sent_hash;
  console.log('[sandbox] PASS 1/3: synthetic scheduled match POST acknowledged by TEST receiver');

  clock += 31_000;
  simulatedFixture = {
    fixture: { id: fixtureId, date: kickoff, status: { short: '1H', elapsed: 12, extra: null } },
    goals: { home: 1, away: 0 },
    teams: { home: { id: 9101, logo: null }, away: { id: 9102, logo: null } },
    events: [{ type: 'Goal', detail: 'Normal Goal', comments: null, team: { id: 9101 }, player: { name: 'Sandbox Player' }, time: { elapsed: 12, extra: null } }],
  };
  await tx.sync();
  const second = await query('SELECT sent_hash, sent_at, last_error FROM transmit_test_deliveries WHERE fixture_id=$1', [fixtureId]);
  if (!second.rows[0]?.sent_hash || second.rows[0].sent_hash === firstHash) {
    throw new Error('updated live state was not delivered: ' + (second.rows[0]?.last_error || 'hash unchanged'));
  }
  console.log('[sandbox] PASS 2/3: updated live score/event POST acknowledged by TEST receiver');

  await tx.remove(fixtureId);
  await tx.sync();
  const remaining = await query('SELECT count(*)::int AS n FROM transmit_test_deliveries WHERE fixture_id=$1', [fixtureId]);
  if (remaining.rows[0].n !== 0) throw new Error('DELETE was not confirmed by TEST receiver');
  console.log('[sandbox] PASS 3/3: DELETE acknowledged by TEST receiver');
  console.log('[sandbox] SELF_TEST_SUCCEEDED: only synthetic fixture used; production config absent');
}
