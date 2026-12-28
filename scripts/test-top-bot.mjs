// Regulile dupa care un meci live intra singur la bot (Vlad, 28.12.2026). Rulare: node --test scripts/test-top-bot.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { topReason } from '../api/utils/transmit-core.js';
const m = (x = {}) => ({ fixture: { status: { short: '1H', elapsed: 20, ...x.st } }, league: { id: x.lg || 43 }, goals: x.g || { home: 0, away: 0 }, events: x.ev || [], _src: x.src });
const ok = { lambda: 2.75, average: 0.4, linked: true, blocked: false, cups: null, risk: null };
test('intra doar ce respecta toate regulile', () => {
  assert.equal(topReason(m(), ok), null); assert.equal(topReason(m({ st: { short: 'HT', elapsed: 45 } }), ok), null);
  for (const [a, b] of [[{ st: { short: 'NS', elapsed: null } }, {}], [{ g: { home: 0, away: 1 } }, {}], [{ st: { elapsed: 55 } }, {}], [{ ev: [{ type: 'Card', detail: 'Red Card' }] }, {}], [{ src: 'goal-api-no-cards' }, {}],
    [{}, { lambda: 2.74 }], [{}, { lambda: null }], [{}, { average: null }], [{}, { linked: false }], [{}, { blocked: true }], [{ lg: 7 }, { cups: new Set([7]) }], [{ lg: 7 }, { risk: new Set([7]) }]]) assert.ok(topReason(m(a), { ...ok, ...b }), JSON.stringify([a, b]));
});
