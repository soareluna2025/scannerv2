// Butonul „1,5" din Ponturi arata toate meciurile, dar nu schimba filtrul dupa care lucreaza Automat. Rulare: node --test scripts/test-lambda-vedere.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/js/filtru-ponturi.js';
const src = readFileSync(new URL('../public/js/transmit.js', import.meta.url), 'utf8');
function screen() {
  const sent = [], at = Date.now() + 3600e3;
  const pick = (id, l, lg) => ({ fixture_id: id, home: 'G' + id, away: 'O' + id, kickoff: new Date(at).toISOString(), lambda_total: l, league_id: lg });
  const picks = [pick(1, 3.2, 1), pick(2, 2.8, 1), pick(3, 1.6, 1), pick(4, 3.4, 9), pick(5, 3.3, 8)];
  const server = { configured: true, auto: true, min_lambda: 3, no_cups: true, no_risk: true, matches: [] };
  const el = { classList: { contains: () => true }, scrollTop: 0, innerHTML: '' }, w = { _pmLinks: {}, dispatchEvent() {}, confirm: () => true };
  const fetchFn = async (u, o) => { if (o?.method) sent.push([o.method, o.body]); return { status: 200, json: async () => (o?.method ? { ok: true, moved: { added: 0, removed: 0 } } : server) }; };
  new Function('window', 'document', 'fetch', 'localStorage', 'alert', 'Event', 'setInterval', 'lamMin', 'lamTxt', 'setLamMin', 'htmlEsc', '_dpPicks', '_dpPolyOnly', 'RISK00_LEAGUES', 'pontPasses', 'dpRenderPage', 'dpCardHtml', '_dpRestFetch', 'ST', src)(
    w, { getElementById: () => el, hidden: false }, fetchFn, { getItem: () => 'k', setItem() {} }, () => {}, Event, () => 0, () => 3, v => String(v), () => {}, x => x, picks, () => picks, { 9: 2, 8: 1 }, globalThis.pontPasses, () => {}, p => '#' + p.fixture_id + ' ', () => {}, { ms: [] });
  const seen = () => [...w.txm.page().matchAll(/#(\d)/g)].map(m => Number(m[1]));
  return { t: w.txm, seen, sent };
}
const tick = () => new Promise(r => setTimeout(r, 5));
test('1,5 arata tot, cu cupe si risc, si nu trimite nimic la server', async () => {
  const s = screen(); await tick();
  assert.deepEqual(s.seen(), [1]);
  s.t.pickMin(1.5); assert.deepEqual(s.seen(), [1, 2, 3, 4, 5]); assert.equal(s.t.wide(), true);
  assert.match(s.t.page(), /Automat lucrează mai departe cu λ ≥ 3, fără cupe, fără risc 0–0/);
  s.t.pickCups(); assert.deepEqual(s.seen(), [1, 2, 3, 5]); s.t.pickRisk(); assert.deepEqual(s.seen(), [1, 2, 3]);
  await s.t.load(); assert.deepEqual(s.seen(), [1, 2, 3]);          // reincarcarea de la 15 s nu o inchide
  s.t.pickMin(3); assert.deepEqual(s.seen(), [1]); await tick(); assert.deepEqual(s.sent, []);
  s.t.pickMin(1.5); s.t.pickMin(2.75); await tick(); assert.equal(s.sent.length, 1); assert.equal(JSON.parse(s.sent[0][1]).filter.min, 2.75);
});
test('butoanele: 1,5 primul, fara 3,3; serverul refuza 1,5 ca filtru', async () => {
  const s = screen(); await tick(); s.t.pgToggle();
  assert.deepEqual([...s.t.page().matchAll(/pickMin\(([\d.]+)\)/g)].map(m => Number(m[1])), [1.5, 2.75, 2.9, 3, 3.1]);
  const { MIN_LAMBDAS } = await import('../api/utils/transmit-core.js'); assert.ok(!MIN_LAMBDAS.includes(1.5));
});
