// Actiunea trimisa la bot. Rulare: node --test scripts/test-action-score.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAction, actionOf } from '../api/utils/action-score.js';
import { createTransmitter, fromPick, hashOf } from '../api/utils/transmit-core.js';

const team = (sot, total, corners) => ({ statistics: [{ type: 'Shots on Goal', value: sot }, { type: 'Total Shots', value: total }, { type: 'Corner Kicks', value: corners }, { type: 'Ball Possession', value: '59%' }] });
const at = (short, minute) => ({ status_short: short, minute });
const T = Date.parse('2026-12-27T15:00:00Z');

test('meciurile din poze: 87 si 30 de puncte', () => {
  const sydney = actionOf(at('2H', 90), readAction([team(14, 28, 8), team(4, 11, 4)], T), T);
  assert.deepEqual(sydney, { average: 0.97, points: 87, shots_on_target: 18, other_shots: 21, corners: 12, last10: null, played: null });
  const sheffield = actionOf(at('2H', 90), readAction([team(3, 7, 4), team(0, 10, 3)], T), T);
  assert.deepEqual([sheffield.points, sheffield.average], [30, 0.33]);
});
test('se imparte la minut, iar pana in minutul 15 la 15', () => {
  const r = readAction([team(1, 1, 0), team(0, 0, 0)], T);
  assert.deepEqual([0, 2, 15, 30].map(m => actionOf(at('1H', m), r, T).average), [0.2, 0.2, 0.2, 0.1]);
});
test('fara actiune e media 0; fara statistici, vechi, neinceput sau terminat e null', () => {
  const zero = readAction([team(0, 0, 0), team(null, null, null)], T);
  assert.equal(actionOf(at('1H', 20), zero, T).average, 0);
  for (const s of [null, undefined, [], [team(null, null, null), team(null, null, null)]]) assert.equal(readAction(s, T), null);
  assert.equal(actionOf(at('1H', 20), null, T), null);
  assert.equal(actionOf(at('1H', 20), zero, T + 180_001), null);
  for (const [s, m] of [['NS', null], ['FT', null], ['ET', 95], ['1H', null]]) assert.equal(actionOf(at(s, m), zero, T), null);
});
test('total suturi mai mic decat cele pe poarta (sursa in urma) nu scade puncte', () => {
  assert.equal(actionOf(at('1H', 20), readAction([team(2, 1, 0), team(0, 0, 0)], T), T).other_shots, 0);
});

test('media pleaca la bot cu scorul si minutul, iar un sut nou se trimite imediat', async () => {
  let clock = T, action = null; const posts = [];
  const pick = { fixture_id: 7, home: 'A', away: 'B', kickoff: '2026-12-27T14:40:00Z', lambda_total: 3.27 };
  const data = { ...fromPick(pick), updated_at_utc: '2026-12-27T14:00:00.000Z' };
  const row = { fixture_id: 7, state: 'active', data, data_hash: hashOf(data), sent_hash: null, sent_at: null, checked_at: null };
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, data, checked_at/.test(sql)) return { rows: [{ ...row }] };
    if (/^SELECT fixture_id, data, data_hash/.test(sql)) return { rows: row.sent_hash === row.data_hash ? [] : [{ ...row }] };
    if (/SET data=\$2, data_hash/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), data_hash: p[2] });
    else if (/SET data=\$2, sent_hash=NULL/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), sent_hash: null });
    else if (/SET sent_hash=\$2/.test(sql)) { Object.assign(row, { sent_hash: p[1], sent_at: p[2] }); return { rows: [{ state: 'active' }] }; }
    return { rows: [] };
  };
  const live = [{ fixture: { id: 7, date: pick.kickoff, status: { short: '1H', elapsed: 20 } }, goals: { home: 0, away: 0 }, teams: {}, events: [] }];
  const tr = createTransmitter({ query, getLive: () => live, getAction: id => (id === 7 ? action : null), fetchFixtures: async () => [], readPicks: async () => [],
    readRiskLeagues: async () => [], now: () => clock, env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async (_, o) => { posts.push(JSON.parse(o.body).matches[0]); return { ok: true }; } });
  const beat = async () => { clock += 2000; tr.onLive(live, clock); await tr.sync(); await new Promise(r => setTimeout(r, 5)); };

  await tr.sync();
  assert.equal(posts.at(-1).action, null);                         // inca fara statistici
  action = readAction([team(1, 3, 2), team(0, 1, 0)], clock);      // 3 + 3 + 2 = 8 puncte
  await beat();
  assert.deepEqual([posts.at(-1).minute, posts.at(-1).action.average, posts.at(-1).lambda_total], [20, 0.4, 3.27]);
  const before = posts.length;
  await beat();                                                    // nimic nou: aceeasi medie, confirmata la 2 s
  assert.ok(posts.length > before);
  assert.equal(posts.at(-1).action.average, 0.4);
  action = readAction([team(2, 4, 2), team(0, 1, 0)], clock);      // inca un sut pe poarta
  await beat();
  assert.deepEqual([posts.at(-1).action.points, posts.at(-1).action.average], [11, 0.55]);
  live[0].fixture.status.elapsed = 22;                             // trece timpul, fara actiune: media coboara
  await beat();
  assert.equal(posts.at(-1).action.average, 0.5);
});

// Botul vechi nu stie de „min_minute"; cel nou il trimite in raspuns si primeste campurile noi. Meciurile pleaca oricum.
for (const [name, answers] of [['bot vechi, apoi nou, apoi iar vechi', [undefined, 15, undefined]], ['bot nou de la inceput', [15, 15, 15]]]) test('compatibilitate: ' + name, async () => {
  let clock = T, answer = answers[0]; const posts = [];
  const pick = { fixture_id: 7, home: 'A', away: 'B', kickoff: '2026-12-27T14:40:00Z', lambda_total: 3.27 }, data = { ...fromPick(pick), updated_at_utc: '2026-12-27T14:00:00.000Z' };
  const row = { fixture_id: 7, state: 'active', data, data_hash: hashOf(data), sent_hash: null, sent_at: null, checked_at: null };
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, data, checked_at/.test(sql)) return { rows: [{ ...row }] };
    if (/^SELECT fixture_id, data, data_hash/.test(sql)) return { rows: row.sent_hash === row.data_hash ? [] : [{ ...row }] };
    if (/SET data=\$2, data_hash/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), data_hash: p[2] });
    else if (/SET data=\$2, sent_hash=NULL/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), sent_hash: null });
    else if (/SET sent_hash=\$2/.test(sql)) { Object.assign(row, { sent_hash: p[1], sent_at: p[2] }); return { rows: [{ state: 'active' }] }; }
    return { rows: [] };
  };
  const live = [{ fixture: { id: 7, date: pick.kickoff, status: { short: '1H', elapsed: 20 } }, goals: { home: 0, away: 0 }, teams: {}, events: [] }];
  const log = console.log, err = console.error; console.log = console.error = () => {};
  const tr = createTransmitter({ query, getLive: () => live, getAction: () => ({ onTarget: 1, shots: 4, corners: 2, at: clock }), getRecent: () => ({ last10: 5, played: 20 }), fetchFixtures: async () => [], readPicks: async () => [],
    readRiskLeagues: async () => [], now: () => clock, env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async (_, o) => { posts.push(JSON.parse(o.body).matches[0]); return { ok: true, json: async () => ({ exclude_minute: 75, min_minute: answer, buy_cents: 85, max_entry_cents: 86, held_match_ids: [] }) }; } });
  const beat = async () => { clock += 2000; tr.onLive(live, clock); await tr.sync(); await new Promise(r => setTimeout(r, 5)); };
  try {
    for (answer of answers) {
      const before = posts.length;
      for (let i = 0; i < 4; i++) await beat();
      assert.ok(posts.length > before, 'meciul nu mai pleaca');
      const { action } = posts.at(-1);
      assert.deepEqual([action.points, 'last10' in action, 'played' in action], [8, answer === 15, answer === 15]);
      if (answer === 15) assert.deepEqual([action.last10, action.played], [5, 20]);
    }
  } finally { console.log = log; console.error = err; }
});
