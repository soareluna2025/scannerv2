// API-Football expirat = totul ingheata; cand revine, totul porneste singur (Vlad, 28.12.2026). In Live scrie motivul.
// Rulare: node --test --experimental-test-module-mocks scripts/test-api-down.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

process.env.API_FOOTBALL_KEY = 'x';
const query = async () => ({ rows: [], rowCount: 0 });
mock.module('../api/db.js', { namedExports: { query, logError: async () => {} }, defaultExport: { query } });
const reply = (body, h = {}) => new Response(JSON.stringify(body), { headers: h });
const LIMIT = { errors: { requests: 'You have reached the request limit for the day, Go to https://dashboard.api-football.com to upgrade your plan.' }, response: [] };
let api;
globalThis.fetch = async (...a) => api(...a);

const gate = await import('../api/utils/api-gate.js');
const state = await import('../api/utils/live-state.js');
const { getApiUsage } = await import('../api/utils/api-usage.js');
const football = (await import('../api/football.js')).default;
const H = o => ({ get: k => o[k] ?? null });
const FREE = { 'x-ratelimit-limit': '10', 'x-ratelimit-requests-limit': '100' }, PAID = { 'x-ratelimit-limit': '1200', 'x-ratelimit-requests-limit': '300000', 'x-ratelimit-requests-remaining': '299000' };
const call = async (h, q) => { let body, code = 200; const res = { setHeader() {}, status(c) { code = c; return res; }, json(b) { body = b; return res; }, end() {} }; const t = Date.now(); await h({ method: 'GET', query: q }, res); return { code, body, ms: Date.now() - t }; };

test('planul platit: ritmul cozii e cel de pana acum', async () => {
  gate.noteHeaders(H(PAID));
  const t = Date.now();
  await Promise.all(Array.from({ length: 7 }, () => gate.gate(1)));
  assert.ok(Date.now() - t < 600);
  assert.equal(state.planExpired(), false);
});
test('inghet si dezghet: pe Free cererile asteapta, dupa reinnoire pornesc singure', async () => {
  gate.noteHeaders(H(FREE)); await new Promise(ok => setTimeout(ok, 200));
  let gone = false; const p = gate.gate(1).then(() => { gone = true; });
  await new Promise(ok => setTimeout(ok, 2000)); assert.equal(gone, false);
  gate.noteHeaders(H(PAID)); await Promise.race([p, new Promise(ok => setTimeout(ok, 1500))]); assert.equal(gone, true);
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
    const c = { ST: { ms: [], score: 'all', connected: false }, document: { getElementById: get }, navigator: { onLine: true }, console: { error() {} }, _staleMark: false, _ws: null, actTopId: () => 0, actTopIds: () => [],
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
