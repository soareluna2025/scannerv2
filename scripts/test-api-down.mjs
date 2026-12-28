// API-Football cazut, refuzat sau expirat: coada nu se blocheaza, analiza merge din baza, motivul e clar.
// Rulare: node --test --experimental-test-module-mocks scripts/test-api-down.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

process.env.API_FOOTBALL_KEY = 'x';
const SQL = [];
const query = async (q, p) => { SQL.push(q); return { rows: /FROM predictions WHERE fixture_id/.test(q) && p?.[0] === 7 ? [{ lambda_home: 1.6, lambda_away: 1.4 }] : [], rowCount: 0 }; };
mock.module('../api/db.js', { namedExports: { query, logError: async () => {} }, defaultExport: { query } });
const HANG = () => new Promise(() => {});
const reply = (body, h = {}) => new Response(JSON.stringify(body), { headers: h });
const LIMIT = { errors: { requests: 'You have reached the request limit for the day, Go to https://dashboard.api-football.com to upgrade your plan.' }, response: [] };
let api = HANG, sent = 0;   // sent = doar cererile spre API-Football
globalThis.fetch = async (...a) => { if (String(a[0]).includes('api-sports.io')) sent++; return api(...a); };

const gate = await import('../api/utils/api-gate.js');
const { fetchApiFootball } = await import('../api/utils/fetch-api.js');
const state = await import('../api/utils/live-state.js');
const { getApiUsage } = await import('../api/utils/api-usage.js');
const enrich = (await import('../api/enrich.js')).default, football = (await import('../api/football.js')).default;
const H = o => ({ get: k => o[k] ?? null });
const FREE = { 'x-ratelimit-limit': '10', 'x-ratelimit-requests-limit': '100' }, PAID = { 'x-ratelimit-limit': '1200', 'x-ratelimit-requests-limit': '300000', 'x-ratelimit-requests-remaining': '299000' };
const call = async (h, q) => { let body, code = 200; const res = { setHeader() {}, status(c) { code = c; return res; }, json(b) { body = b; return res; }, end() {} }; const t = Date.now(); await h({ method: 'GET', query: q }, res); return { code, body, ms: Date.now() - t }; };
const M = { h: '1', a: '2', lgid: '39', hn: 'A', an: 'B', dt: new Date(Date.now() + 36e5).toISOString() };
const saved = () => SQL.filter(q => /INSERT INTO predictions/.test(q)).length;

test('planul platit: ritmul cozii e cel de pana acum', async () => {
  gate.noteHeaders(H(PAID));
  const t = Date.now();
  await Promise.all(Array.from({ length: 7 }, () => gate.gate(1)));
  assert.ok(Date.now() - t < 600);
  assert.equal(state.planExpired(), false);
});
test('planul Free: cererile trec, rar, in loc sa ramana blocate', async () => {
  gate.noteHeaders(H(FREE));
  const r = await Promise.race([gate.gate(1).then(() => 'trece'), new Promise(ok => setTimeout(ok, 9000, 'blocata'))]);
  assert.equal(r, 'trece');
});
test('API-ul nu raspunde deloc: analiza vine in cel mult 6 secunde, din baza', async () => {
  gate.noteHeaders(H(PAID)); api = HANG;
  const r = await call(enrich, { ...M, fid: '7' });
  assert.equal(r.code, 200); assert.equal(r.body.error, undefined); assert.ok(r.ms < 6000, r.ms + ' ms');
  assert.equal(r.body.lambdaTotal, 3);
});
test('fara λ in baza si fara API: se afiseaza, dar nu se salveaza ca predictie si nu ramane in cache', async () => {
  const n = saved(), r = await call(enrich, { ...M, fid: '8' });
  assert.equal(r.code, 200); assert.ok(r.ms < 9000, r.ms + ' ms');
  await new Promise(ok => setTimeout(ok, 50)); assert.equal(saved(), n);
  api = async () => reply({ errors: [], response: [] }, PAID);
  const s0 = sent; await call(enrich, { ...M, fid: '8' }); assert.ok(sent > s0, 'a intrebat din nou');
  await new Promise(ok => setTimeout(ok, 50)); assert.equal(saved(), n + 1);          // API raspunde: se salveaza ca inainte
});
test('limita zilei: niciun drum in plus, acelasi raspuns ca de la API; dupa reinnoire revine', async () => {
  api = async () => reply(LIMIT, { ...FREE, 'x-ratelimit-requests-remaining': '0' });
  await fetchApiFootball('/fixtures?live=all');
  assert.equal(gate.dayOver(), true);
  const s0 = sent, t = Date.now(), d = await (await fetchApiFootball('/injuries?fixture=1')).json();
  assert.equal(sent, s0); assert.ok(Date.now() - t < 200); assert.ok(d.errors.requests); assert.deepEqual(d.response, []);
  const e = await call(enrich, { ...M, fid: '7', h: '3' }); assert.equal(e.code, 200); assert.ok(e.ms < 1000); assert.equal(sent, s0);
  gate.noteHeaders(H(PAID)); gate.noteDayOk();                                        // prima citire live reusita
  assert.equal(gate.dayOver(), false);
  api = async () => reply({ errors: [], response: [] }, PAID);
  await new Promise(ok => setTimeout(ok, 100)); const s1 = sent; await fetchApiFootball('/injuries?fixture=1'); assert.equal(sent, s1 + 1);
});
test('motivul, pe intelesul lui Vlad', async () => {
  const L = JSON.stringify(LIMIT.errors);
  gate.noteHeaders(H(PAID));
  assert.equal(state.reasonOf(L), 'Limita de cereri pe azi e atinsă');
  assert.equal(state.reasonOf('API-Football e oprit din admin'), 'API-Football e oprit din admin');
  assert.equal(state.reasonOf('fetch failed'), 'API-Football nu răspunde');
  gate.noteHeaders(H(FREE));
  assert.equal(state.reasonOf(L), 'Abonament API-Football expirat');
  state.noteLiveFail(L, 1000); assert.equal(state.liveWhy(5000), null); assert.equal(state.liveWhy(30_000), 'Abonament API-Football expirat');
  state.noteLiveOk(); assert.equal(state.liveWhy(), null);
  assert.equal(getApiUsage().expired, false);
  global.lastLiveData = null; api = async () => reply(LIMIT, FREE);
  assert.equal((await call(football, {})).body._debug.why, 'Abonament API-Football expirat');
});
test('ecranul Live', async () => {
  const u = fs.readFileSync(new URL('../public/js/app-ui.js', import.meta.url), 'utf8');
  const cut = (a, b) => { const i = u.indexOf(a); assert.ok(i >= 0, a); return u.slice(i, u.indexOf(b, i)); };
  const el = {}, get = id => (el[id] ||= { style: {}, classList: { contains: () => false }, className: '', textContent: '', innerHTML: '' });
  const run = async resp => {
    const c = { ST: { ms: [], score: 'all', connected: false }, document: { getElementById: get }, navigator: { onLine: true }, console: { error() {} }, _staleMark: false, _ws: null, actTopId: () => 0,
      fetch: async () => resp, calcScore: () => ({}), _ignoreEmpty: () => false, trackWR() {}, genUpdateBadge() {}, mdSyncLive() {}, updateStats() {} };
    vm.createContext(c);
    vm.runInContext(cut('var _linkUp=', 'setInterval(function(){if(ST.connected)') + cut('async function loadLive(cb)', '// ── STATS UPDATE') + cut('function renderMatches(){', '  // GRUPARE PE COMPETI') + '}\n' + cut('function htmlEsc', '\n'), c);
    let ok; await c.loadLive(x => { ok = x; }); return { c, ok, html: el['match-list'].innerHTML };
  };
  let r = await run({ ok: true, json: async () => ({ response: [], _debug: { error: 'x', why: 'Abonament API-Football expirat' } }) });
  assert.equal(r.ok, true); assert.match(r.html, /Abonament API-Football expirat/);
  r.c.updateWSState('connected'); assert.equal(el['ws-label'].textContent, 'Fără scoruri');
  r.c._setWhy(null); r.c._staleMark = false; r.c.updateWSState(); assert.equal(el['ws-label'].textContent, 'LIVE'); assert.match(el['match-list'].innerHTML, /Niciun meci live acum/);
  r = await run({ ok: true, json: async () => ({ response: [] }) }); assert.equal(r.ok, true); assert.match(r.html, /Niciun meci live acum/);
  r = await run({ ok: false, status: 500 }); assert.equal(r.ok, false);
});
test.after(() => setTimeout(() => process.exit(), 50).unref?.());
