// Actiunea din ultimele 10 minute jucate. Rulare: node --test scripts/test-action-history.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, lastPoints } from '../api/utils/action-history.js';
import { actionOf, byAction } from '../api/utils/action-score.js';
import { readBackup } from '../api/utils/backup-stats.js';

const MIN = 60_000;
// O baza de proba care tine randurile din action_history, ca la o repornire.
function base() {
  const db = { rows: new Map(), down: false };
  db.query = async (sql, p = []) => {
    if (db.down) throw new Error('baza oprita');
    if (/^INSERT INTO action_history/.test(sql)) p[0].forEach((id, i) => db.rows.set([id, p[1][i], p[2][i]].join('|'), { fixture_id: id, part: p[1][i], played: p[2][i], first_half: p[3][i], points: p[4][i], source: p[5][i], recorded_at: p[6][i] }));
    if (/^SELECT fixture_id, part/.test(sql)) return { rows: [...db.rows.values()].sort((a, b) => a.fixture_id - b.fixture_id || a.part - b.part || a.played - b.played) };
    if (/^DELETE/.test(sql)) db.cleaned = sql;
    return { rows: [] };
  };
  return db;
}
async function rig(db = base(), t = Date.parse('2026-12-31T18:00:00Z')) {
  const s = { t, db };
  s.log = createHistory({ query: db.query, now: () => s.t });
  await s.log.load();
  // Un minut din meci, cu punctele de la minutul lui; points null = nicio citire.
  s.at = (id, short, elapsed, points, { extra = null, source = 'GOAL', age = 0 } = {}) => {
    s.t += MIN;
    return s.log.note(id, { short, elapsed, extra }, points === null ? null : { at: s.t - age, points }, source);
  };
  s.play = (id, from, to, points, short = '1H') => { let r; for (let m = from; m <= to; m++) r = s.at(id, short, m, points(m)); return r; };
  s.save = async () => { s.t += 11_000; await s.log.flush(); };
  return s;
}

test('punctele de acum minus cele de acum 10 minute; pana atunci „se aduna date"', async () => {
  const s = await rig();
  assert.equal(s.play(1, 3, 12, m => m).last10, null);                 // are date doar de la minutul 3
  assert.deepEqual(s.play(1, 13, 13, m => m), { last10: 10, played: 13 });
  assert.equal(s.play(1, 14, 30, () => 20).last10, 0);                 // stins: 0, nu „fara date"
});
test('minutul 60, agitat la inceput si stins acum, pierde in fata minutului 16, activ acum', async () => {
  const s = await rig();
  s.play(1, 1, 45, m => Math.min(m, 30) * 2); const old = s.play(1, 46, 60, () => 60, '2H'), young = s.play(2, 1, 16, m => m);
  assert.deepEqual([old.last10, young.last10], [0, 10]);
  assert.deepEqual([{ id: 1, lambda: 4, ...old }, { id: 2, lambda: 3, ...young }].sort(byAction).map(x => x.id), [2, 1]);
});
test('minutul 50: fereastra ia si finalul primei reprize, cu prelungiri; pauza nu se numara', async () => {
  const s = await rig();
  s.play(1, 1, 45, m => m);
  for (const extra of [1, 2, 3]) s.at(1, '1H', 45, 45 + extra, { extra });      // 48 de minute jucate, 48 de puncte
  for (let i = 0; i < 15; i++) assert.deepEqual(s.at(1, 'HT', 45, 48), { last10: 10, played: 48 });
  assert.deepEqual(s.play(1, 46, 50, () => 48, '2H'), { last10: 5, played: 53 });     // minutele 44-48 din prima repriza + 5 din a doua
});
test('repornire: istoricul ramane, si finalul primei reprize; ce nu s-a scris se scrie data viitoare', async () => {
  const s = await rig();
  s.play(1, 1, 45, m => m); s.at(1, '1H', 45, 50, { extra: 4 });
  s.db.down = true; await s.save(); s.db.down = false; await s.save();
  assert.match(s.db.cleaned, /7 days/);
  const after = await rig(s.db, s.t);
  assert.deepEqual(after.at(1, '2H', 46, 50), { last10: 10, played: 50 });      // 45+4 si inca un minut; la minutul 40 avea 40
  assert.equal([...s.db.rows.values()].filter(r => r.part === 1).length, 46);
});
test('alta sursa = istoricul o ia de la capat, dar minutele jucate raman', async () => {
  const s = await rig();
  s.play(1, 1, 30, m => m);
  assert.deepEqual(s.at(1, '1H', 31, 90, { source: 'MoviOdds' }), { last10: null, played: 31 });
  for (let m = 32; m <= 40; m++) assert.equal(s.at(1, '1H', m, 90, { source: 'MoviOdds' }).last10, null);
  assert.equal(s.at(1, '1H', 41, 93, { source: 'MoviOdds' }).last10, 3);
  await s.save(); assert.deepEqual([...new Set([...s.db.rows.values()].map(r => r.part + r.source))], ['1GOAL', '2MoviOdds']);
  assert.equal((await rig(s.db, s.t)).at(1, '1H', 42, 93, { source: 'MoviOdds' }).last10, 3);     // dupa repornire: doar sursa de acum
});
test('o cifra corectata in jos nu da actiune negativa si nu ascunde sutul de dupa ea', async () => {
  const s = await rig();
  s.play(1, 1, 20, () => 20);
  assert.equal(s.at(1, '1H', 21, 17).last10, 0);
  assert.equal(s.at(1, '1H', 22, 20).last10, 3);
});
test('citire lipsa: cel mult 2 minute in urma; o gaura mai mare nu se ghiceste', () => {
  assert.equal(lastPoints([[20, 5], [32, 9]]), 4);
  assert.equal(lastPoints([[20, 5], [28, 7], [33, 9]]), null);
  assert.equal(lastPoints([[20, 5], [28, 5], [33, 9]]), 4);      // neschimbat peste gaura: cifra se stie
  assert.equal(lastPoints([]), null);
});
test('MoviOdds: ora reala a cifrelor. Cifrele oprite tin de minutul lor, nu par lipsa de actiune', async () => {
  const s = await rig();
  s.play(1, 1, 30, m => m, '1H');
  const m = { fixture: { status: { short: '1H', elapsed: 34 } } }, side = n => ({ shots: n, shots_on_target: 0, corners: 0 });
  const t = Date.parse('2026-12-31T19:00:00Z');
  const read = readBackup({ stats: { home: side(20), away: side(10), updated_at: new Date(t - 4 * MIN).toISOString() } }, m, t);
  assert.deepEqual([read.at, read.seen], [t - 4 * MIN, t]);
  assert.equal(actionOf({ status_short: '1H', minute: 34 }, read, t).points, 30);                 // citita acum: buna
  assert.equal(actionOf({ status_short: '1H', minute: 34 }, read, t + 181_000), null);            // necitita de 3 minute: nu
  const o = { source: 'MoviOdds' };
  s.t += 0; for (let i = 1; i <= 20; i++) s.at(2, '1H', i, i, o);
  assert.deepEqual(s.at(2, '1H', 24, 20, { ...o, age: 4 * MIN }), { last10: 10, played: 24 });    // tot cifrele minutului 20: 10, nu 6
});
