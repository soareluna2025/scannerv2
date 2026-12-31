// Calendarul din planul gratuit, cât merge GOAL API. Rulare: node --test scripts/test-calendar.mjs   (fără rețea, fără bază)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pool from '../api/db.js';
process.env.API_FOOTBALL_KEY ||= 'test';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
let SENT = [], SQL = [], answer = () => ({ response: [], errors: [] }), set = { goal_api_on: '1' };
globalThis.fetch = async u => { SENT.push(String(u).replace('https://v3.football.api-sports.io', '')); return { ok: true, status: 200, headers: new Headers(), json: async () => answer(String(u)) }; };
pool.query = async (sql, p) => { SQL.push([sql, p]); return { rowCount: 0, rows: /FROM app_settings/.test(sql) ? Object.entries(set).map(([key, value]) => ({ key, value })) : [] }; };
const sw = await import('../api/utils/api-switch.js');
const { fetchApiFootball } = await import('../api/utils/fetch-api.js');
const daily = (await import('../api/cron/collect-daily.js')).default, results = (await import('../api/cron/referee-stats.js')).default;
const run = async (job, q = {}) => { SENT = []; SQL = []; let body; const res = { setHeader() {}, status() { return this; }, json(b) { body = b; }, end() {} }; await job({ query: q, method: 'GET' }, res); return body; };
const m = (id, short) => ({ fixture: { id, date: day(1) + 'T15:00:00+00:00', status: { short, long: short } }, league: { id: 39, name: 'Premier League', season: 2026, country: 'England' },
  teams: { home: { id: 33, name: 'A' }, away: { id: 40, name: 'B' } }, goals: { home: short === 'FT' ? 1 : null, away: short === 'FT' ? 0 : null } });

test('cu GOAL pornit pleacă doar programul de azi și de mâine', async () => {
  const b = await run(daily);
  assert.deepEqual(SENT, [`/fixtures?date=${day(0)}&timezone=UTC`, `/fixtures?date=${day(1)}&timezone=UTC`]);
  assert.deepEqual(b.stats.errors, []);
});
test('meciurile noi intră, amânatele ies, cele în joc sau terminate nu se ating', async () => {
  answer = u => ({ errors: [], response: u.includes(day(1)) ? [m(1, 'NS'), m(2, 'PST'), m(3, '1H'), m(4, 'FT')] : [] });
  const b = await run(daily, { only: 'upcoming' });
  assert.deepEqual(SQL.filter(([s]) => /INSERT INTO fixtures\b/.test(s)).map(([, p]) => p[0]), [1]);
  assert.deepEqual(SQL.filter(([s]) => /UPDATE fixtures SET/.test(s)).map(([, p]) => p.slice(0, 2)), [[2, 'PST']]);
  assert.equal(b.upcoming_upserted, 1);
});
test('un refuz al API-ului se vede ca eroare, nu ca „0 meciuri”', async () => {
  answer = () => ({ response: [], errors: { plan: 'Free plans do not have access to this date' } });
  assert.equal((await run(daily, { only: 'upcoming' })).errors.length, 2);
});
test('noaptea: rezultatele de ieri, o singură cerere, în fixtures_history', async () => {
  answer = () => ({ errors: [], response: [m(4, 'FT'), m(5, 'NS')] });
  await run(results);
  assert.deepEqual(SENT, [`/fixtures?date=${day(-1)}`]);
  assert.deepEqual(SQL.find(([s]) => /INSERT INTO fixtures_history/.test(s))[1][0], [4]);
});
test('nimic altceva nu trece, nici cu semnul de calendar', async () => {
  SENT = [];
  for (const u of ['/fixtures?live=all', '/fixtures?id=7', '/standings?league=39&season=2026', '/fixtures/statistics?fixture=7']) for (const o of [{}, { calendar: true }]) await assert.rejects(fetchApiFootball(u, o), e => e.switchedOff === true, u);
  await assert.rejects(fetchApiFootball(`/fixtures?date=${day(0)}`), e => e.switchedOff === true);
  assert.deepEqual(SENT, []);
});
test('API-Football oprit din admin: nici calendarul', async () => {
  await sw.setApiOn(false);
  await run(daily); assert.deepEqual(SENT, []);
  await run(results); assert.deepEqual(SENT, []);
  await sw.setApiOn(true);
});
test('GOAL oprit: ca înainte, azi și încă 7 zile, 31 de zile de rezultate', async () => {
  await sw.setGoalOn(false); answer = () => ({ response: [], errors: [] });
  await run(daily, { only: 'upcoming' });
  assert.deepEqual(SENT, [0, 1, 2, 3, 4, 5, 6, 7].map(n => `/fixtures?date=${day(n)}&status=NS&timezone=UTC`));
  assert.match(readFileSync(new URL('../api/cron/referee-stats.js', import.meta.url), 'utf8'), /goal \? -1 : -30; d <= \(goal \? -1 : 3\)/);
});
test('planul gratuit (10 cereri pe minut): a doua cerere pleacă, la câteva secunde', { timeout: 15_000 }, async () => {
  const { gate, noteHeaders } = await import('../api/utils/api-gate.js');
  noteHeaders(new Headers({ 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '9' }));
  await gate(1);
});
