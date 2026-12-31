// Adresele publice: limita și datele verificate. Rulare: node --test scripts/test-public-guard.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientOf, createLimiter, safeMatch, LIMITS, RARE_PER_HOUR } from '../api/utils/public-guard.js';

const T = Date.parse('2026-12-31T16:00:00Z');
const row = (o = {}) => ({ home_team_id: 1, away_team_id: 2, home_team_name: 'A', away_team_name: 'B', league_id: 39, league_name: 'Liga', match_date: '2026-12-31T20:00:00Z', referee: 'M. Oliver, England', ...o });
const run = (q, rows = [row()], live = [], idKey = 'fid') => safeMatch(q, { idKey, live, now: () => T, query: async () => ({ rows }) });
const req = (remoteAddress, xff) => ({ socket: { remoteAddress }, headers: xff ? { 'x-forwarded-for': xff } : {} });

test('cine cere: nota de la Nginx se crede, cea venită direct din afară nu', () => {
  assert.deepEqual(clientOf(req('::ffff:127.0.0.1', '9.9.9.9')), { ip: '9.9.9.9', self: false });
  assert.deepEqual(clientOf(req('8.8.8.8', '127.0.0.1')), { ip: '8.8.8.8', self: false });
  assert.deepEqual(clientOf(req('8.8.8.8', '1.2.3.4')), { ip: '8.8.8.8', self: false });
  assert.equal(clientOf(req('127.0.0.1')).self, true); assert.equal(clientOf(req('::1')).self, true);
});
test('limita e pe vizitator și pe adresă, pe minut și pe oră; Pre-meci încape', () => {
  let t = T; const l = createLimiter({ now: () => t }), ok = (n, name, ip) => Array.from({ length: n }, () => l.allow(name, ip)).filter(Boolean).length;
  assert.equal(ok(200, 'enrich', 'vlad'), 200);                       // două deschideri la rând
  assert.equal(ok(100, 'match', 'x'), LIMITS.match.minute); assert.equal(ok(5, 'match', 'y'), 5); assert.equal(ok(5, 'team', 'x'), 5);
  t += 60_001; assert.equal(ok(5, 'match', 'x'), 5);
  let n = 0; for (let i = 0; i < 59; i++) { t += 60_001; n += ok(100, 'simulate', 'z'); } assert.ok(n <= LIMITS.simulate.hour * 2);
  assert.equal(l.allow('polymarket-prices', 'x'), true);              // fără limită: citește doar din memorie
  assert.equal(Array.from({ length: 100 }, () => l.allowRare('match')).filter(Boolean).length, RARE_PER_HOUR);
});
test('meci care urmează: numele, liga, ora și echipele vin din bază, scorul din adresă se aruncă', async () => {
  const r = await run({ h: '7', a: '8', fid: '5', hn: '<x>', lg: 'fals', lgid: '999', dt: '2020-01-01', elapsed: '80', hg: '5', ag: '0', soth: '30', da: '99', status_short: '2H', force: '1', ref: 'fals' });
  assert.deepEqual(r, { rare: false, q: { h: '1', a: '2', fid: '5', hn: 'A', an: 'B', lg: 'Liga', lgid: '39', dt: '2026-12-31T20:00:00.000Z', ref: 'M. Oliver', status_short: 'NS' } });
});
test('meci live: starea vine din fluxul nostru', async () => {
  const live = [{ fixture: { id: 5, date: '2026-12-31T15:30:00Z', status: { short: '1H', elapsed: 30 } }, teams: { home: { id: 1, name: 'A' }, away: { id: 2, name: 'B' } }, goals: { home: 0, away: 1 }, league: { id: 39, name: 'Liga' },
    statistics: [{ statistics: [{ type: 'Shots on Goal', value: 3 }, { type: 'Yellow Cards', value: 1 }] }, { statistics: [{ type: 'Shots on Goal', value: null }, { type: 'Yellow Cards', value: 2 }] }] }];
  const { q, rare } = await run({ h: '1', a: '2', fid: '5', elapsed: '89', hg: '9', status_short: 'NS' }, [], live);
  assert.equal(rare, false); assert.equal(q.view, undefined);
  assert.deepEqual([q.elapsed, q.hg, q.ag, q.soth, q.sota, q.yc, q.status_short], ['30', '0', '1', '3', '0', '3', '1H']);
});
test('început, vechi sau necunoscut: se arată, dar nu se salvează', async () => {
  let r = await run({ h: '1', a: '2', fid: '5' }, [row({ match_date: '2026-12-31T15:00:00Z' })]); assert.deepEqual([r.q.view, r.rare, r.q.status_short], ['1', false, undefined]);
  r = await run({ h: '1', a: '2', id: '5' }, [row({ match_date: '2026-11-01T15:00:00Z' })], [], 'id'); assert.deepEqual([r.q.id, r.q.view, r.rare], ['5', '1', true]);
  r = await run({ h: '1', a: '2', fid: '5', hn: 'fals' }, []); assert.deepEqual(r, { q: { h: '1', a: '2', fid: '5', view: '1' }, rare: true });
  assert.equal((await run({ h: '1', a: '2', fid: '5', view: '1' })).q.view, '1');
  for (const q of [{ h: 'x', a: '2' }, { h: '1', a: '2', fid: "5' OR 1" }, { h: '-1', a: '2' }, { h: ['1', '3'], a: '2' }]) assert.ok((await run(q)).error);
});
