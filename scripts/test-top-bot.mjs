// Regulile dupa care un meci live intra singur la bot (Vlad, 28.12.2026). Rulare: node --test scripts/test-top-bot.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { topReason, playReason } from '../api/utils/transmit-core.js';
import { byAction } from '../api/utils/action-score.js';
const m = (x = {}) => ({ fixture: { status: { short: '1H', elapsed: 20, ...x.st } }, league: { id: x.lg || 43 }, goals: x.g || { home: 0, away: 0 }, events: x.ev || [], _src: x.src });
const ok = { lambda: 2.75, action: { last10: 4, played: 20 }, linked: true, cups: null, risk: null, lastMinute: 55 };
test('intra doar ce respecta toate regulile', () => {
  assert.equal(topReason(m(), ok), null); assert.equal(topReason(m({ st: { short: 'HT', elapsed: 45 } }), ok), null);
  for (const [a, b] of [[{ st: { short: 'NS', elapsed: null } }, {}], [{ g: { home: 0, away: 1 } }, {}], [{ st: { elapsed: 55 } }, {}], [{ ev: [{ type: 'Card', detail: 'Red Card' }] }, {}], [{ src: 'goal-api-no-cards' }, {}],
    [{}, { lambda: 2.74 }], [{}, { lambda: null }], [{}, { action: null }], [{}, { action: { last10: null } }], [{}, { action: { last10: 0 } }], [{}, { linked: false }], [{ lg: 7 }, { cups: new Set([7]) }], [{ lg: 7 }, { risk: new Set([7]) }]]) assert.ok(topReason(m(a), { ...ok, ...b }), JSON.stringify([a, b]));
});
test('pentru botul cu trei meciuri conteaza jocul: λ si liga au fost deja hotarate la alegere', () => {
  for (const x of [{ lambda: null }, { lambda: 2.1 }]) assert.equal(playReason(m({ lg: 7 }), { ...ok, ...x, cups: new Set([7]) }), null);
  for (const [a, b] of [[{ g: { home: 0, away: 1 } }, {}], [{ st: { elapsed: 55 } }, {}], [{ ev: [{ type: 'Card', detail: 'Red Card' }] }, {}], [{}, { action: null }], [{}, { action: { last10: null } }], [{}, { linked: false }]]) assert.ok(playReason(m(a), { ...ok, ...b }));
});
test('minutul e cel din sliderul botului', () => {
  for (const [limit, elapsed, inside] of [[65, 58, true], [65, 65, false], [55, 58, false], [null, 58, true]]) assert.equal(playReason(m({ st: { short: '2H', elapsed } }), { ...ok, lastMinute: limit }) === null, inside);
});

test('acelasi clasament ca in Aloha-Bot, pe aceleasi date (clasament-cazuri.json)', () => {
  const { matches, order } = JSON.parse(readFileSync(new URL('./clasament-cazuri.json', import.meta.url), 'utf8'));
  assert.deepEqual(matches.filter(x => x.last10 > 0).sort(byAction).map(x => x.id), order);
});
test('motivele: fara statistici, se aduna date, fara actiune acum', () => {
  assert.equal(playReason(m(), { ...ok, action: null }), 'fara statistici');
  assert.equal(playReason(m(), { ...ok, action: { last10: null } }), 'se aduna date');
  assert.equal(playReason(m(), { ...ok, action: { last10: 0 } }), null);            // are voie, dar sta ultimul la rand
  assert.equal(topReason(m(), { ...ok, action: { last10: 0 } }), 'fara actiune acum');
});
