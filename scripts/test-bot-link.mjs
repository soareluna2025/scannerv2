// Legătura cu botul, pentru AlohaAdmin. Rulare: node --test scripts/test-bot-link.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter } from '../api/utils/transmit-core.js';
import { botLink, LOST_MS } from '../api/utils/bot-link.js';

const BOT = { exclude_minute: 75, min_minute: 15, buy_cents: 86.5, max_entry_cents: 87.5, held_match_ids: [], bot: { engine: 'running', bots: [{ name: 'Bot A', enabled: true, bet: true }, { name: 'Bot B', enabled: false, bet: false }] } };
function rig() {
  const s = { t: Date.parse('2026-12-31T05:00:00Z'), answer: () => ({ ok: true, json: async () => BOT }), posts: 0 };
  s.tr = createTransmitter({ query: async () => ({ rows: [] }), getLive: () => [], fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [], now: () => s.t,
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' }, fetchFn: async () => { s.posts++; return s.answer(); } });
  s.see = () => botLink(s.tr.link(), s.t);
  s.run = async sec => { for (let i = 0; i < sec; i += 10) { s.t += 10_000; await s.tr.sync(); } };
  return s;
}
test('fără niciun meci: botul răspunde, apoi cade, apoi revine', async () => {
  const s = rig();
  assert.equal(s.see().up, null);                               // abia pornit: nici verde, nici roșu
  await s.run(10);
  assert.deepEqual({ ...s.see(), text: '' }, { up: true, text: '', error: null, state: 'pornit', bots: 'porniți: Bot A · cu pariu: Bot A', limits: 'cumpără între minutele 15 și 75, la cel mult 86,5¢' });
  await s.run(600); assert.equal(s.see().up, true); assert.ok(s.posts <= 12);   // semnalul de viață ajunge, fără cereri în plus
  s.answer = () => { throw new TypeError('fetch failed'); };
  await s.run(60); assert.equal(s.see().up, true);              // o repornire scurtă nu înseamnă cădere
  await s.run(120); assert.equal(s.see().up, false); assert.equal(s.see().error, 'nu se poate ajunge la bot'); assert.equal(s.see().state, null);
  s.answer = () => ({ ok: false, status: 401 }); await s.run(10); assert.equal(s.see().error, 'botul nu recunoaște cheia');
  s.answer = () => ({ ok: false, status: 503 }); await s.run(10); assert.match(s.see().error, /503/);
  s.answer = () => ({ ok: true, json: async () => BOT }); await s.run(10); assert.equal(s.see().up, true); assert.equal(s.see().error, null);
});
test('un bot căzut de la început se vede; unul mai vechi, fără stare, apare doar că răspunde', async () => {
  const s = rig(); s.answer = () => { throw new TypeError('x'); };
  await s.run(LOST_MS / 1000 + 20); assert.equal(s.see().up, false); assert.match(s.see().text, /niciun răspuns/);
  const { bot, ...old } = BOT; s.answer = () => ({ ok: true, json: async () => old });
  await s.run(10); assert.equal(s.see().up, true); assert.equal(s.see().state, null); assert.ok(s.see().limits);
  s.answer = () => ({ ok: true, json: async () => ({ ...BOT, bot: { engine: 'error', bots: [] } }) }); await s.run(60);
  assert.equal(s.see().state, 'în eroare');
  assert.equal(botLink(null).up, null);
});
