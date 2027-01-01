// Ordinea cartonaselor verzi din PolyMarket, inclusiv la pauza, ca la bot. Rulare: node --test scripts/test-act-top.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../public/js/app-ui.js', import.meta.url), 'utf8').match(/function actTopIds\([\s\S]*?\n\}/)[0];
const lam = {}, links = {};
const topN = new Function('window', '_lamV2Total', src + ';return actTopIds;')({ _pmLinks: links }, id => lam[id]);
const top = ms => topN(ms, 1)[0] ?? null;
const m = (id, short, l, shots = 0, x = {}) => { links[id] = 'x'; lam[id] = l; return { fixture: { id, status: { short, elapsed: 20 } }, goals: { home: 0, away: 0 }, events: [], _act: shots == null ? null : { shots_on_target: shots }, ...x }; };
test('λ mai mare e primul, si la pauza, si fara statistici', () => {
  assert.equal(top([m(1, '1H', 2.44, 9), m(2, 'HT', 3.45)]), 2);
  assert.equal(top([m(1, '1H', 3.1, 9), m(2, '2H', 3.9, null)]), 2);
});
test('aproape egal: suturile pe poarta, apoi meciul mai nou', () => {
  assert.equal(top([m(1, '1H', 3.44, 2), m(2, '1H', 3.36, 3)]), 2);
  const old = m(3, '2H', 3.4, 1); old.fixture.status.elapsed = 55; assert.equal(top([old, m(4, '1H', 3.4, 1)]), 4);
});
test('gol, rosu, alta pauza, fara λ sau fara Polymarket = niciodata verde', () => {
  const red = { events: [{ type: 'Card', detail: 'Red Card' }] };
  assert.equal(top([m(1, 'HT', 3, 1, { goals: { home: 1, away: 0 } }), m(2, 'HT', 3, 1, red), m(3, 'BT', 3), m(4, 'NS', 3), m(5, '1H', null)]), null);
  const x = m(6, 'HT', 3); delete links[6]; assert.equal(top([x]), null);
});
test('PolyMarket: primele trei, in ordine', () => {
  const ms = [m(1, '1H', 2.1), m(2, 'HT', 3.9), m(3, '1H', 2.9), m(4, '2H', 3.6), m(5, '1H', 5, 1, { goals: { home: 1, away: 0 } })];
  assert.deepEqual(topN(ms, 3), [2, 4, 3]); assert.deepEqual(topN(ms.slice(4), 3), []);
});
