// Cartonasul verde = meciul cu media cea mai mare, inclusiv la pauza, ca la bot. Rulare: node --test scripts/test-act-top.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../public/js/app-ui.js', import.meta.url), 'utf8').match(/function actTopIds\([\s\S]*?\nfunction actTopId.*/)[0];
const lam = {}, links = {};
const top = new Function('window', '_lamV2Total', src + ';return actTopId;')({ _pmLinks: links }, id => lam[id]);
const topN = new Function('window', '_lamV2Total', src + ';return actTopIds;')({ _pmLinks: links }, id => lam[id]);
const m = (id, short, average, l = 3, x = {}) => { links[id] = 'x'; lam[id] = l; return { fixture: { id, status: { short } }, goals: { home: 0, away: 0 }, events: [], _act: average == null ? null : { average }, ...x }; };
test('pauza conteaza: Genk (HT, 0,73) inaintea lui Santa Clara (1H, 0,15)', () => {
  assert.equal(top([m(1, '1H', 0.15, 2.44), m(2, 'HT', 0.73, 3.45)]), 2);
  assert.equal(top([m(1, '1H', 0.8), m(2, 'HT', 0.73)]), 1);
  assert.equal(top([m(1, '2H', 0.5, 3.1), m(2, 'HT', 0.5, 3.4)]), 2);
});
test('gol, rosu, alta pauza, fara medie sau fara Polymarket = niciodata verde', () => {
  const red = { events: [{ type: 'Card', detail: 'Red Card' }] };
  assert.equal(top([m(1, 'HT', 0.9, 3, { goals: { home: 1, away: 0 } }), m(2, 'HT', 0.9, 3, red), m(3, 'BT', 0.9), m(4, 'NS', 0.9), m(5, '1H', null)]), null);
  const x = m(6, 'HT', 0.9); delete links[6];
  assert.equal(top([x]), null);
});
test('PolyMarket: primele trei medii, in ordine; mai putine meciuri potrivite = mai putine locuri', () => {
  const ms = [m(1, '1H', 0.2), m(2, 'HT', 0.9), m(3, '1H', 0.5, 2.9), m(4, '2H', 0.5, 3.6), m(5, '1H', 2, 3, { goals: { home: 1, away: 0 } }), m(6, '1H', null)];
  assert.deepEqual(topN(ms, 3), [2, 4, 3]); assert.deepEqual(topN(ms.slice(4), 3), []); assert.deepEqual(topN(ms.slice(0, 2), 3), [2, 1]);
});
