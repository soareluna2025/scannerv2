// Ordinea cartonaselor verzi din PolyMarket, inclusiv la pauza, ca la bot. Rulare: node --test scripts/test-act-top.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../public/js/app-ui.js', import.meta.url), 'utf8').match(/function actTopIds\([\s\S]*?\n\}/)[0];
const lam = {}, links = {};
const topN = new Function('window', '_lamV2Total', src + ';return actTopIds;')({ _pmLinks: links }, id => lam[id]);
const top = ms => topN(ms, 1)[0] ?? null;
const m = (id, short, last10, l = 3, x = {}) => { links[id] = 'x'; lam[id] = l; return { fixture: { id, status: { short } }, goals: { home: 0, away: 0 }, events: [], _act: last10 == null ? null : { last10, played: 30 }, ...x }; };
test('pauza conteaza: Genk (HT, 7) inaintea lui Santa Clara (1H, 2)', () => {
  assert.equal(top([m(1, '1H', 2, 2.44), m(2, 'HT', 7, 3.45)]), 2);
  assert.equal(top([m(1, '1H', 8), m(2, 'HT', 7)]), 1);
  assert.equal(top([m(1, '2H', 5, 3.1), m(2, 'HT', 5, 3.4)]), 2);
});
test('gol, rosu, alta pauza, fara statistici sau fara Polymarket = niciodata verde', () => {
  const red = { events: [{ type: 'Card', detail: 'Red Card' }] };
  assert.equal(top([m(1, 'HT', 9, 3, { goals: { home: 1, away: 0 } }), m(2, 'HT', 9, 3, red), m(3, 'BT', 9), m(4, 'NS', 9), m(5, '1H', null)]), null);
  const x = m(6, 'HT', 9); delete links[6];
  assert.equal(top([x]), null);
});
test('PolyMarket: primele trei, in ordine; mai putine meciuri potrivite = mai putine locuri', () => {
  const ms = [m(1, '1H', 2), m(2, 'HT', 9), m(3, '1H', 5, 2.9), m(4, '2H', 5, 3.6), m(5, '1H', 20, 3, { goals: { home: 1, away: 0 } }), m(6, '1H', null)];
  assert.deepEqual(topN(ms, 3), [2, 4, 3]); assert.deepEqual(topN(ms.slice(4), 3), []); assert.deepEqual(topN(ms.slice(0, 2), 3), [2, 1]);
});
test('zero puncte in ultimele 10 minute sau inca fara 10 minute de date = niciodata verde; la egalitate meciul mai nou', () => {
  const x = (id, last10, played, l) => { const y = m(id, '1H', 1, l); y._act = { last10, played }; return y; };
  assert.deepEqual(topN([x(1, 0, 60, 4), x(2, null, 5, 4), x(3, 6, 60, 4), x(4, 6, 16, 2.8), x(5, 6, 16, 3)], 5), [5, 4, 3]);
});
