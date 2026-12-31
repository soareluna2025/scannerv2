// Cifrele live raman dupa repornire. Rulare: node --test scripts/test-action-keep.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createActionKeep } from '../api/utils/action-keep.js';
import { needsBackup } from '../api/utils/backup-stats.js';

function base() {
  const db = { value: null, writes: 0, down: false };
  db.query = async (sql, p) => {
    if (db.down) throw new Error('baza oprita');
    if (/^SELECT/.test(sql)) return { rows: db.value ? [{ value: db.value }] : [] };
    db.value = p[1]; db.writes++; return { rows: [] };
  };
  return db;
}
const read = (at, o = {}) => ({ onTarget: 2, shots: 9, corners: 3, at, ...o });

test('repornire: cifrele de acum un minut se intorc, iar MoviOdds nu mai e intrebat degeaba', async () => {
  const db = base(); let t = 1_000_000_000;
  const a = createActionKeep({ query: db.query, now: () => t }), live = new Map();
  await a.step(live); live.set(7, read(t)); live.set(8, read(t - 200_000));
  t += 10_000; await a.step(live); assert.equal(db.writes, 1);
  t += 10_000; await a.step(live); assert.equal(db.writes, 1);              // neschimbat = nicio scriere
  t += 40_000; const after = new Map(), b = createActionKeep({ query: db.query, now: () => t });
  await b.step(after); assert.deepEqual([...after.keys()], [7]);            // 8 era deja veche
  const m = { fixture: { status: { short: '1H', elapsed: 30 } } };
  assert.equal(needsBackup(m, after.get(7), true, t), false);
});
test('peste 3 minute oprit: nimic vechi; o citire noua nu e inlocuita', async () => {
  const db = base(); let t = 1_000_000_000; db.value = JSON.stringify([[7, read(t - 181_000)], [9, read(t - 1000)], [5, { shots: 'x' }]]);
  const live = new Map([[9, read(t, { shots: 20 })]]);
  await createActionKeep({ query: db.query, now: () => t }).step(live);
  assert.deepEqual([...live.keys()], [9]); assert.equal(live.get(9).shots, 20);
});
test('baza nu raspunde: scannerul merge mai departe si reincearca', async () => {
  const db = base(), logs = []; let t = 1_000_000_000; db.value = JSON.stringify([[7, read(t)]]); db.down = true;
  const k = createActionKeep({ query: db.query, now: () => t, log: x => logs.push(x) }), live = new Map();
  await k.step(live); assert.equal(live.size, 0); assert.equal(logs.length, 1);
  db.down = false; t += 5_000; await k.step(live); assert.equal(live.size, 0);
  t += 5_000; await k.step(live); assert.equal(live.size, 1);
});
