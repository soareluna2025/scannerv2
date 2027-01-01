// Statisticile live de rezerva (MoviOdds). Rulare: node --test scripts/test-backup-stats.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsBackup, keepBackup, isNil, findMatch, readBackup, createBackup, countCall, MONTH_LIMIT } from '../api/utils/backup-stats.js';
import { actionOf } from '../api/utils/action-score.js';

const T = Date.parse('2026-12-27T12:49:00Z');
const api = (home, away, o = {}) => ({ fixture: { id: o.id || 1622906, date: o.date || '2026-12-27T12:00:00Z', status: { short: o.st || '1H', elapsed: o.min ?? 45 } }, goals: { home: o.h || 0, away: 0 }, teams: { home: { name: home }, away: { name: away } } });
const mo = (league, home, away, sh, on, co, at = '2026-12-27T12:48:43.315340682Z', kickoff_utc) => ({ league, home, away, kickoff_utc, quotes: [{ odds_dec: 1.2 }],
  stats: { home: { shots: sh[0], shots_on_target: on[0], corners: co[0] }, away: { shots: sh[1], shots_on_target: on[1], corners: co[1] }, updated_at: at } });
// raspuns real, 27.12.2026 13:52
const LIST = [
  mo('Indonesia Liga 1 Women', 'Persita Tangerang (W)', 'Garudayaksa (W)', [2, 6], [1, 5], [1, 1]),
  mo('Indonesia Super League', 'Persib Bandung', 'PSIM Yogyakarta', [13, 1], [5, 0], [4, 0]),
  mo('Thailand Premier League', 'Ratchaburi FC', 'Rasi Salai United', [25, 7], [12, 4], [5, 0]),
  mo('Thailand Premier League', 'BG Pathum United', 'Lamphun Warrior FC', [3, 5], [1, 1], [2, 3]),
  mo('Esoccer Battle - 8 mins play', 'Man City (mko1919)', 'Juventus (Bomb1to)', [0, 1], [0, 1], [0, 0]),
];
const persib = api('Persib Bandung', 'PSIM Yogyakarta');

test('Persib - PSIM: 28 de puncte, media 0,62', () => {
  const r = readBackup(findMatch(persib, LIST), persib, T);
  assert.deepEqual(r, { onTarget: 5, shots: 14, corners: 4, at: Date.parse(LIST[1].stats.updated_at), seen: T, source: 'MoviOdds' });
  assert.deepEqual(actionOf({ status_short: '1H', minute: 45 }, r, T), { average: 0.62, points: 28, shots_on_target: 5, other_shots: 9, corners: 4, last10: null, played: null });
});
test('potrivirea numelor: aceeasi echipa scrisa altfel da, alt meci nu', () => {
  assert.equal(findMatch(api('Ratchaburi', 'Rasi Salai United'), LIST)?.home, 'Ratchaburi FC');
  const nl = [mo('England National League', 'Halifax', 'Scunthorpe Utd', [1, 1], [0, 0], [0, 0]), mo('England National League South', 'AFC Totton', 'Farnborough Town', [1, 1], [0, 0], [0, 0]), mo('England National League', 'Hornchurch', 'Boreham Wood', [1, 1], [0, 0], [0, 0])];
  assert.equal(findMatch(api('FC Halifax Town', 'Scunthorpe'), nl)?.home, 'Halifax');
  assert.equal(findMatch(api('AFC Totton', 'Farnborough'), nl)?.home, 'AFC Totton');
  assert.equal(findMatch(api('AFC Hornchurch', 'Boreham Wood'), nl)?.home, 'Hornchurch');
  for (const m of [api('PSIM Yogyakarta', 'Persib Bandung'), api('Persita', 'Garudayaksa'), api('Persib Bandung', 'Persija'), api('Manchester City', 'Juventus')]) assert.equal(findMatch(m, LIST), null);
  assert.equal(findMatch(persib, [LIST[1], { ...LIST[1] }]), null);                                         // doua la fel = nesigur
  assert.equal(findMatch(persib, [{ ...LIST[1], kickoff_utc: '2026-12-27T17:00:00Z' }]), null);             // alta ora
});
test('zero peste tot, cifre lipsa sau flux oprit = fara medie', () => {
  const zero = mo('x', 'Persib Bandung', 'PSIM Yogyakarta', [0, 0], [0, 0], [0, 0]);
  assert.equal(readBackup(zero, persib, T), null);
  assert.equal(readBackup(zero, api('a', 'b', { min: 5 }), T).shots, 0);
  assert.equal(readBackup(mo('x', 'a', 'b', [null, 1], [0, 0], [0, 0]), persib, T), null);
  assert.equal(readBackup({ home: 'a', away: 'b' }, persib, T), null);
  assert.equal(readBackup(LIST[1], persib, T + 6 * 60_000), null);
  assert.ok(readBackup(LIST[1], api('a', 'b', { st: 'HT' }), T + 6 * 60_000));
});
test('se cere pentru toate meciurile in joc, din minutul 1 pana in 75, fara statistici de la sursa principala', () => {
  const ok = { at: T - 10_000 }, old = { at: T - 130_000 }, mine = { at: T - 10_000, source: 'MoviOdds' };
  assert.equal(needsBackup(persib, null, true, T), true);
  assert.equal(needsBackup(api('a', 'b', { st: '2H', min: 75 }), null, true, T), true);
  assert.equal(needsBackup(persib, null, false, T), false);     // API inca n-a raspuns sau a dat eroare
  assert.equal(needsBackup(persib, ok, true, T), false);
  assert.equal(needsBackup(persib, old, false, T), true);
  assert.equal(needsBackup(persib, mine, true, T), true);       // tinem media la zi
  assert.equal(needsBackup(api('a', 'b', { min: 1 }), null, true, T), true);
  assert.equal(needsBackup(api('a', 'b', { h: 1 }), null, true, T), true); assert.equal(isNil(api('a', 'b', { h: 1 })), false);
  assert.equal(needsBackup(api('a', 'b', { st: '2H', min: 80 }), null, true, T, 80), true);   // „ultimul minut” din bot peste 75
  assert.equal(keepBackup({ ...mine, seen: T }, old, T), true);      // GOAL a ramas in urma: raman cifrele MoviOdds
  assert.equal(keepBackup({ ...mine, seen: T }, ok, T), false); assert.equal(keepBackup(ok, old, T), false); assert.equal(keepBackup(null, old, T), false);
  for (const o of [{ st: '2H', min: 76 }, { st: 'FT', min: 90 }, { st: 'NS', min: null }]) assert.equal(needsBackup(api('a', 'b', o), null, true, T), false);
});

const rig = (o = {}) => {
  const s = { t: T, calls: 0, saved: o.saved ?? null, status: 200, fail: false };
  s.run = createBackup({ key: 'key' in o ? o.key : 'k', now: () => s.t, load: async () => s.saved, save: async u => { s.saved = { ...u }; },
    fetchFn: async () => { s.calls++; if (s.fail) throw new Error('retea'); return { ok: s.status === 200, status: s.status, json: async () => ({ matches: LIST }) }; } });
  return s;
};
test('o singura cerere pe minut pentru toate meciurile; zero cereri cand nu lipseste nimic', async () => {
  const s = rig();
  assert.equal((await s.run([])).size, 0); assert.equal(s.calls, 0);
  const out = await s.run([persib, api('Ratchaburi', 'Rasi Salai United', { id: 9 })]);
  assert.deepEqual([...out.keys()], [1622906, 9]); assert.equal(s.calls, 1);
  s.t += 50_000; await s.run([persib]); assert.equal(s.calls, 1);
  s.t += 11_000; await s.run([persib]); assert.equal(s.calls, 2);
  assert.deepEqual(s.saved, { month: '2026-12', used: 2, days: { '2026-12-27': 2 } });
});
test('fara cheie nu se cere nimic; erorile nu opresc scannerul si nu insista', async () => {
  const off = rig({ key: '' }); await off.run([persib]); assert.equal(off.calls, 0);
  const s = rig(); s.fail = true;
  assert.equal((await s.run([persib])).size, 0);
  s.fail = false; s.status = 401; s.t += 61_000; await s.run([persib]); assert.equal(s.calls, 2);
  s.t += 1_800_000; await s.run([persib]); assert.equal(s.calls, 2);     // cheie refuzata: pauza o ora
  s.status = 200; s.t += 1_900_000; assert.equal((await s.run([persib])).size, 0); // cifrele din test sunt deja vechi
  assert.equal(s.calls, 3);
});
test('limita lunii: rareste peste ritm, se opreste la limita, reia luna urmatoare', async () => {
  const s = rig({ saved: { month: '2026-12', used: 4500 } });            // ritmul pana pe 27 = 4.268
  await s.run([persib]); s.t += 61_000; await s.run([persib]); assert.equal(s.calls, 1);
  s.t += 60_000; await s.run([persib]); assert.equal(s.calls, 2);
  const full = rig({ saved: { month: '2026-12', used: MONTH_LIMIT } });
  await full.run([persib]); assert.equal(full.calls, 0);
  full.t = Date.parse('2027-01-01T12:00:00Z'); await full.run([persib]);
  assert.equal(full.calls, 1); assert.deepEqual([full.saved.month, full.saved.used, full.saved.days['2027-01-01']], ['2027-01', 1, 1]);
});
test('apelurile pe zile: ora Germaniei, numaratoarea veche ramane la azi, luna noua nu sterge zilele', () => {
  let u = countCall({ month: '2026-12', used: 40 }, T);
  assert.deepEqual(u, { month: '2026-12', used: 41, days: { '2026-12-27': 41 } });
  u = countCall(u, Date.parse('2026-12-27T23:30:00Z'));                  // 00:30 la noi = ziua urmatoare
  assert.deepEqual(u.days, { '2026-12-27': 41, '2026-12-28': 1 });
  u = countCall(u, Date.parse('2027-01-02T12:00:00Z'));
  assert.deepEqual([u.used, Object.keys(u.days).length], [1, 3]);
  for (let i = 0; i < 90; i++) u = countCall(u, Date.parse('2027-02-01T12:00:00Z') + i * 86_400_000);
  assert.equal(Object.keys(u.days).length, 62);
});

// 01.01.2027: Reading - Milton Keynes Dons era live, dar sursa ii spune „MK Dons": fara minut, fara scor, deci nu a ajuns la bot.
test('numele prescurtate ale surselor live se leaga de numele intreg', () => {
  const other = mo('England League One', 'Leyton Orient', 'Oxford United', [1, 1], [1, 0], [1, 0], undefined, '2026-12-27T12:00:00Z');
  for (const [full, short] of [['Milton Keynes Dons', 'MK Dons'], ['Queens Park Rangers', 'QPR'], ['Tottenham', 'Spurs'], ['Sheffield Wednesday', 'Sheff Wed'], ['West Brom', 'WBA'],
    ['Paris Saint Germain', 'PSG'], ['Borussia Mönchengladbach', 'Gladbach'], ['FC Copenhagen', 'FC København'], ['FK Crvena Zvezda', 'Red Star Belgrade'], ['Los Angeles FC', 'LAFC'],
    ['New York City FC', 'NYCFC'], ['Sporting Kansas City', 'Sporting KC'], ['Hibernian', 'Hibs'], ['Inverness CT', 'Inverness Caledonian Thistle']]) {
    const x = mo('x', 'Reading', short, [1, 1], [1, 0], [1, 0], undefined, '2026-12-27T12:00:00Z');
    assert.equal(findMatch(api('Reading', full), [other, x]), x, `${full} = ${short}`);
  }
});
test('prescurtarile nu leaga alta echipa', () => {
  const pair = (ours, theirs) => findMatch(api('Reading', ours), [mo('x', 'Reading', theirs, [1, 1], [1, 0], [1, 0], undefined, '2026-12-27T12:00:00Z')]);
  assert.equal(pair('Los Angeles Galaxy', 'NYCFC'), null);
  assert.equal(pair('AFC Wimbledon', 'MK Dons'), null);
});
