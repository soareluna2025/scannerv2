// Scorul și finalul de la Polymarket (Vlad, 28.12.2026). Rulare: node --test scripts/test-polymarket-score.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { parseScore, isSwapped, readFinal, combine, createPolyScores } from '../api/utils/polymarket-score.js';
import { createGoalFeed } from '../api/utils/goal-feed.js';

const KO = Date.parse('2026-12-27T14:00:00Z'), M = 60_000, iso = t => new Date(t).toISOString();
const AREZZO = { slug: 'itsb-are-vic-2026-12-27', live: false, ended: true, closed: true, score: '1-1', period: 'VFT', elapsed: '', finishedTimestamp: '2026-12-27T15:55:26.170547Z' };   // răspuns real
test('finalul real se citește; neterminat, fără scor sau cu prelungiri = nimic', () => {
  assert.deepEqual(readFinal(AREZZO, false, KO), { home: 1, away: 1 });
  assert.deepEqual(readFinal({ ...AREZZO, score: '2-0' }, true, KO), { home: 0, away: 2 });
  for (const x of [{ ended: false }, { score: null }, { period: 'PEN' }, { finishedTimestamp: iso(KO + 165 * M) }, { finishedTimestamp: null }, { score: '000-000|2-0|Bo3' }]) assert.equal(readFinal({ ...AREZZO, ...x }, false, KO), null);
});
test('echipele scrise invers', () => {
  assert.equal(isSwapped('SS Arezzo vs. L.R. Vicenza', 'Arezzo', 'Vicenza Virtus'), false);
  assert.equal(isSwapped('L.R. Vicenza vs. SS Arezzo', 'Arezzo', 'Vicenza Virtus'), true);
  assert.deepEqual(parseScore('3-1', true), { home: 1, away: 3 });
});
test('două surse, un scor', () => {
  const s = (h, a, at = 0, rise = true) => ({ score: { home: h, away: a }, at, rise });
  assert.deepEqual(combine(s(0, 0), null), { home: 0, away: 0 });
  assert.deepEqual(combine(s(0, 0), s(1, 0, 5)), { home: 1, away: 0 });          // Polymarket primul
  assert.deepEqual(combine(s(1, 0, 5), s(0, 0)), { home: 1, away: 0 });          // GOAL primul
  assert.deepEqual(combine(s(1, 0, 5), s(0, 0, 9, false)), { home: 0, away: 0 }); // VAR anunțat de Polymarket
  assert.deepEqual(combine(s(0, 0, 9, false), s(1, 0, 5)), { home: 0, away: 0 }); // VAR anunțat de GOAL
  assert.deepEqual(combine(s(2, 0, 5), s(1, 0, 9)), { home: 2, away: 0 });       // vestea întârziată a primului gol
});
class Socket extends EventEmitter { constructor() { super(); this.sent = []; Socket.all.push(this); } send(x) { this.sent.push(x); } ping() { this.pings = (this.pings || 0) + 1; if (!this.dead) this.emit('pong'); } close() { this.closed = true; this.emit('close'); } }
Socket.all = [];
test('canalul: răspunde la ping, ia doar meciurile noastre, se redeschide doar când nu mai răspunde', async () => {
  let t = KO, calls = 0; const p = createPolyScores({ Socket, now: () => t, fetchFn: async () => { calls++; return new Response(JSON.stringify({ slug: 'a', score: '0-0', live: true })); } });
  await p.work([{ slug: 'a', swap: false }]); const w = Socket.all.at(-1); w.emit('message', 'ping'); assert.deepEqual(w.sent, ['pong']);
  t += 1000; w.emit('message', JSON.stringify({ slug: 'a', score: '1-0', live: true })); w.emit('message', JSON.stringify({ slug: 'nfl-x', score: '9-0' }));
  assert.deepEqual(p.get('a').score, { home: 1, away: 0 }); assert.equal(p.get('nfl-x'), null);
  t += 5000; await p.work([{ slug: 'a', swap: false }]); assert.equal(calls, 1);        // citirea directă: o dată pe minut
  const step = async s => { for (let i = 0; i < s; i += 2) { t += 2000; await p.work([{ slug: 'a', swap: false }]); } };
  await step(60); assert.ok(!w.closed); assert.equal(Socket.all.length, 1); assert.ok(w.pings >= 10); assert.equal(p.status().channel, true);   // un minut fără niciun mesaj
  w.dead = true; await step(20); assert.ok(w.closed); assert.equal(Socket.all.length, 2);
  await step(20); assert.ok(Socket.all.length >= 3);                                  // nu s-a conectat deloc: încearcă din nou
  await p.work([]); assert.ok(Socket.all.at(-1).closed);
});
test('împreună cu GOAL: golul și finalul de la Polymarket ajung în lista live', async () => {
  let t = KO + 88 * M, p = { score: { home: 0, away: 0 }, ended: false, at: 0, rise: true };
  const f = { fixture: { id: 1, date: iso(KO) }, teams: { home: { id: 1, name: 'Arezzo' }, away: { id: 2, name: 'Vicenza Virtus' } }, _pm: { slug: 's', swap: false } };
  const row = { id: 'g', homeTeamName: 'Arezzo', awayTeamName: 'Vicenza', homeTeamScore: 0, awayTeamScore: 0, matchMinute: '88', matchPeriod: 'SECOND_HALF', kickoffUtc: iso(KO), clockUpdatedAt: iso(t) };
  let watched; const feed = createGoalFeed({ key: () => 'k', loadFixtures: async () => [f], Socket, now: () => t, fetchFn: async () => new Response(JSON.stringify({ data: [row] })),
    poly: { get: () => p, work: async l => { watched = l; }, status: () => ({}), stop() {} } });
  await feed.work(); assert.deepEqual(feed.live()[0].goals, { home: 0, away: 0 }); assert.deepEqual(watched, [f._pm]); assert.equal('_pm' in feed.live()[0], false);
  p = { ...p, score: { home: 0, away: 1 }, at: t }; assert.deepEqual(feed.live()[0].goals, { home: 0, away: 1 });
  p = { ...p, ended: true }; t += 1000; await feed.work(); assert.equal(feed.live()[0].fixture.status.short, 'FT'); assert.deepEqual(feed.byIds([1])[0].goals, { home: 0, away: 1 });
});
