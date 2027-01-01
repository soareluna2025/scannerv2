// Legatura meci - eveniment Polymarket: cand seamana o singura echipa, hotaraste liga (audit 01.01.2027). Rulare: node --test scripts/test-polymarket-match.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { learnLeagues, matchAll, sameLeague } from '../api/utils/polymarket-match.js';

const T = Date.parse('2027-01-02T15:00:00Z');
const ev = (slug, home, away, t = T) => ({ slug: slug + '-2027-01-02', title: `${home} vs. ${away}`, home, away, t });
const fx = (fixture_id, league_id, home_team_name, away_team_name, t = T) => ({ fixture_id, league_id, home_team_name, away_team_name, t });
const run = (events, list, known = []) => { const r = matchAll(events, list, learnLeagues(events, list, known)); return { ...r, got: r.links.map(l => [l.f.fixture_id, l.kind]) }; };
const known = [{ prefix: 'elc', league_id: 40, n: 30 }, { prefix: 'lal', league_id: 140, n: 30 }, { prefix: 'por2', league_id: 95, n: 9 }];

test('alta liga cu o singura echipa la fel: nu se leaga, iar legatura veche se sterge', () => {
  const r = run([ev('lal-bar-gir', 'FC Barcelona', 'Girona FC')], [fx(1, 242, 'Barcelona SC', 'Emelec')], known);
  assert.deepEqual(r.got, []); assert.deepEqual(r.refused.map(x => [x.f.fixture_id, x.e.slug]), [[1, 'lal-bar-gir-2027-01-02']]);
});
test('aceeasi liga, a doua echipa scrisa altfel: ramane legat', () => {
  const r = run([ev('elc-wat-qpr', 'Watford FC', 'Queens Park Rangers FC'), ev('por2-far-aca', 'SC Farense', 'AA Coimbra')], [fx(1, 40, 'Watford', 'QPR'), fx(2, 95, 'Farense', 'Academica')], known);
  assert.deepEqual(r.got, [[1, 'ora'], [2, 'ora']]); assert.equal(r.refused.length + r.unsure.length, 0);
});
test('liga se invata si din lista de acum; necunoscuta = fara legatura, dar cea veche nu se sterge', () => {
  const qpr = ev('elc-wat-qpr', 'Watford FC', 'Queens Park Rangers FC'), mine = fx(1, 40, 'Watford', 'QPR');
  const r = run([qpr], [mine]); assert.deepEqual([r.got, r.refused.length, r.unsure.length], [[], 0, 1]);
  assert.deepEqual(run([qpr, ev('elc-hul-sto', 'Hull City', 'Stoke City')], [mine, fx(2, 40, 'Hull City', 'Stoke City')]).got.sort(), [[1, 'ora'], [2, 'sigur']]);
});
test('meciul adevarat isi pastreaza evenimentul chiar cu unul asemanator la aceeasi ora', () => {
  const r = run([ev('lal-bar-gir', 'FC Barcelona', 'Girona FC')], [fx(1, 242, 'Barcelona SC', 'Emelec'), fx(2, 140, 'Barcelona', 'Girona')], known);
  assert.deepEqual(r.got, [[2, 'sigur']]);
});
test('o potrivire razleata din alta liga nu schimba liga', () => {
  const m = learnLeagues([], [], [...known, { prefix: 'elc', league_id: 999, n: 1 }]);
  assert.deepEqual([sameLeague(m, 'elc-a-b', 40), sameLeague(m, 'elc-a-b', 999), sameLeague(m, 'xyz-a-b', 40)], [true, false, null]);
});
