// node --test scripts/test-polymarket-stale.mjs  (fara retea, fara baza)
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropClosedLinks } from '../api/utils/polymarket-stale.js';

const L = (id, slug) => ({ fixture_id: id, slug });
async function run(links, events, open = []) {
  const gone = [], asked = [];
  const st = await dropClosedLinks({
    links, openSlugs: new Set(open),
    getEvent: async s => { asked.push(s); if (!(s in events)) throw new Error('HTTP 404'); return events[s]; },
    remove: async l => gone.push(l.fixture_id),
  });
  return { gone, asked, st };
}
test('evenimentul inchis pierde legatura, cel deschis nu', async () => {
  const r = await run([L(1, 'a'), L(2, 'b')], { a: { slug: 'a', closed: true }, b: { slug: 'b', closed: false } });
  assert.deepEqual(r.gone, [1]);
});
test('evenimentul vazut deschis la aceasta rulare nu mai e intrebat', async () => {
  const r = await run([L(1, 'a')], { a: { slug: 'a', closed: true } }, ['a']);
  assert.deepEqual([r.gone, r.asked], [[], []]);
});
test('fara raspuns, alt eveniment sau raspuns neclar: nu se sterge nimic', async () => {
  const r = await run([L(1, 'x'), L(2, 'b'), L(3, 'c'), L(4, 'd')],
    { b: { slug: 'altul', closed: true }, c: { slug: 'c' }, d: null });
  assert.deepEqual(r.gone, []);
});
test('Polymarket cazut: se opreste dupa 5 incercari', async () => {
  const r = await run(Array.from({ length: 50 }, (_, i) => L(i, 's' + i)), {});
  assert.equal(r.asked.length, 5);
  assert.deepEqual(r.gone, []);
});
