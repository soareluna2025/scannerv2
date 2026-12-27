// λ din minutul curent, trimis la bot: aceeasi formula ca „Inca un gol” de pe cartonasul live. Rulare: node --test scripts/test-lambda-live.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lambdaLive } from '../api/utils/transmit-core.js';

const rest = Array.from({ length: 89 }, (_, i) => Math.round(1000 * (1 - (i + 1) / 95)) / 10);
const at = (short, minute, lambda_total = 3.27) => ({ status_short: short, minute, lambda_total });

test('scade cu minutul, are trei zecimale si porneste de la λ v2', () => {
  const v = [1, 15, 30, 44].map(m => lambdaLive(at('1H', m), 3.274, rest));
  assert.deepEqual(v, [...v].sort((a, b) => b - a));
  assert.equal(new Set(v).size, 4);
  assert.equal(lambdaLive(at('1H', 15), 3.274, rest), Math.round(3.274 * rest[14] * 10) / 1000);
  assert.equal(lambdaLive(at('1H', 0), 3.274, rest), 3.274);
});
test('un λ v2 mai mare ramane mai mare la acelasi minut, chiar cu o miime', () => {
  assert.ok(lambdaLive(at('2H', 50), 3.275, rest) > lambdaLive(at('2H', 50), 3.273, rest));
});
test('meci mai slab, dar mai devreme, trece in fata', () => {
  assert.ok(lambdaLive(at('1H', 15), 3.1, rest) > lambdaLive(at('HT', 45), 3.6, rest));
});
test('null inainte de start, la final, in prelungiri, fara minut sau fara date', () => {
  for (const [s, m] of [['NS', null], ['FT', null], ['ET', 95], ['2H', null], ['2H', 90]]) assert.equal(lambdaLive(at(s, m), 3.2, rest), null);
  assert.equal(lambdaLive(at('1H', 10), 3.2, null), null);
  assert.equal(lambdaLive(at('1H', 10, null), undefined, rest), null);
  assert.equal(lambdaLive(at('1H', 10, 3.2), undefined, rest), lambdaLive(at('1H', 10), 3.2, rest));   // fara tabela: λ v2 din pont
});
test('aceeasi cifra ca „Inca un gol” din aplicatie, la fiecare minut', () => {
  const src = readFileSync(new URL('../public/js/app-state.js', import.meta.url), 'utf8');
  const cut = name => { const i = src.indexOf('function ' + name + '('); let d = 0, j = src.indexOf('{', i); for (let k = j; ; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && !--d) return src.slice(i, k + 1); } };
  const app = new Function('_lamBase', '_calibCache', cut('redK') + cut('liveGoalP') + 'return liveGoalP;')(() => [1.874, 1.4], { toate: { rest } });
  for (const [s, from, to] of [['1H', 0, 45], ['HT', 45, 45], ['2H', 46, 89]]) for (let m = from; m <= to; m++) {
    assert.ok(Math.abs(1 - Math.exp(-lambdaLive(at(s, m), 3.274, rest)) - app(1, s, m).all) < 6e-4, s + ' ' + m);
  }
});
