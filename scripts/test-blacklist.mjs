// node --test scripts/test-blacklist.mjs   (fără rețea, fără bază: ambele sunt înlocuite aici)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import pool from '../api/db.js';
const SENT = [];
globalThis.fetch = async url => { SENT.push(String(url)); return { ok: true, status: 200, headers: new Headers(), json: async () => ({ response: [], errors: [] }) }; };
pool.query = async sql => ({ rows: /WITH m AS/.test(sql) ? [{ t: 1386 }, { t: 1387 }] : /SELECT fixture_id FROM fixtures/.test(sql) ? [{ fixture_id: 900 }, { fixture_id: 901 }] : [] });
const { ALLOWED_LEAGUE_IDS: A, BLACKLIST_LEAGUE_IDS: B, HISTORY_LEAGUE_IDS: H } = await import('../api/leagues.js');
const { fetchApiFootball } = await import('../api/utils/fetch-api.js');
const { blockedTeams } = await import('../api/utils/blacklist.js');
const { autoEligible } = await import('../api/utils/transmit-core.js');
const { isAllowedMatch } = await import('../api/utils/league-filter.js');
const ex = JSON.parse(readFileSync(new URL('../public/over05_exclusions.json', import.meta.url)));
const goes = async u => { SENT.length = 0; await fetchApiFootball(u); assert.equal(SENT.length, 1, u); return SENT[0]; };
const stops = async u => { SENT.length = 0; const t = Date.now(); await assert.rejects(fetchApiFootball(u), e => e.blacklisted === true, u); assert.equal(SENT.length, 0, 'a plecat: ' + u); assert.ok(Date.now() - t < 500, 'nu se reîncearcă'); };

test('listele: 232 istoric = 163 whitelist + 69 blacklist, fără suprapuneri', () => {
  assert.deepEqual([H.size, A.size, B.size], [232, 163, 69]);
  assert.ok([...B].every(id => H.has(id) && !A.has(id)));
  assert.deepEqual(JSON.parse(readFileSync(new URL('../ml/allowed_leagues.json', import.meta.url))), [...H].sort((a, b) => a - b), 'λ și ML văd același istoric ca înainte');
});
test('nicio ligă cu risc sau cupă nu e în blacklist; toate sunt în whitelist', () => {
  for (const id of [...ex.risk_leagues, ...ex.cups]) assert.ok(!B.has(id), 'blacklist ' + id);
  for (const id of ex.risk_leagues) assert.ok(A.has(id), 'lipsește ' + id);
});
test('nicio cerere pentru cele 69 de ligi, pe orice cale', async () => {
  for (const id of B) for (const u of [`/fixtures?league=${id}&season=2026&status=FT`, `/standings?league=${id}&season=2026`, `/players/topscorers?league=${id}&season=2026`, `/teams/statistics?league=${id}&team=5&season=2026`, `/leagues?id=${id}`, `/odds?league=${id}&season=2026`]) await stops(u);
});
test('nicio cerere pentru echipele și meciurile lor', async () => {
  for (const u of ['/players?team=1386&season=2026&page=1', '/players/squads?team=1386', '/coachs?team=1386', '/coaches?team=1386', '/teams?id=1386', '/fixtures?team=1386&last=20&status=FT', '/fixtures/headtohead?h2h=33-1386', '/fixtures/headtohead?h2h=1386-33&last=10',
    '/fixtures?id=900', '/fixtures/lineups?fixture=900', '/fixtures/events?fixture=900', '/fixtures/players?fixture=900', '/fixtures/statistics?fixture=900', '/injuries?fixture=900', '/odds?fixture=900&bookmaker=8', '/predictions?fixture=900', '/fixtures?ids=900-901',
    'https://v3.football.api-sports.io/players?team=1387&season=2025&page=2']) await stops(u);
});
test('restul trece neschimbat', async () => {
  for (const u of ['/fixtures?live=all', '/fixtures?date=2026-12-27', '/fixtures?id=77', '/teams?id=33', '/players?team=33&season=2026&page=1', '/standings?league=39&season=2026', '/leagues?id=140', '/leagues?team=33&season=2026', '/teams?search=raith', '/status', '/fixtures?ids=77-78', '/venues?id=186'])
    assert.ok((await goes(u)).endsWith(u), u);
  assert.ok((await goes('/fixtures?ids=77-900-78')).endsWith('/fixtures?ids=77-78'), 'din grup pleacă doar meciurile permise');
  for (const id of [...A].slice(0, 60)) await goes(`/standings?league=${id}&season=2026`);
});
test('meciurile live din blacklist sunt aruncate', () => {
  const m = id => ({ league: { id, name: 'Championship' }, teams: { home: { name: 'A' }, away: { name: 'B' } } });
  assert.equal(isAllowedMatch(m(180), A), false);
  assert.equal(isAllowedMatch(m(40), A), true);
});
test('automatul: λ, „Fără cupe” și „Fără risc 0–0” opresc fiecare doar ce le ține de nume', () => {
  const p = (league_id, lambda_total) => ({ league_id, lambda_total, kickoff: '2030-01-01T00:00:00Z' }), t = Date.now(), cups = new Set(ex.cups);
  assert.equal(autoEligible(p(141, 3.4), t, 3.3, cups), true);    // Spania 2, risc 0-0
  assert.equal(autoEligible(p(141, 3.2), t, 3.3, cups), false);   // λ sub prag
  for (const c of ex.cups) assert.equal(autoEligible(p(c, 4), t, 3.3, cups), false);
  const risk = new Set(ex.risk_leagues);
  assert.ok(ex.risk_leagues.every(id => !cups.has(id)), 'o ligă nu e și cupă: comutatoarele rămân separate');
  for (const l of ex.risk_leagues) assert.deepEqual([autoEligible(p(l, 4), t, 3.3, cups, null), autoEligible(p(l, 4), t, 3.3, null, risk)], [true, false]);
  assert.equal(autoEligible(p(45, 4), t, 3.3, null, risk), true);   // cupa trece dacă doar riscul e oprit
  assert.equal(autoEligible(p(39, 3.4), t, 3.3, cups, risk), true);
});
test('orice cerere directă spre API trece și ea pe la paznic', () => {
  const walk = d => readdirSync(new URL(d, import.meta.url), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + e.name + '/') : [d + e.name]);
  for (const f of walk('../api/').filter(f => f.endsWith('.js'))) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8');
    if (/fetch\(\s*[`'"]https:\/\/v3\.football\.api-sports\.io(?!\/status)/.test(s) || /x-apisports-key/.test(s) && !/\/status'/.test(s)) assert.match(s, /guardUrl\(/, f);
  }
});
test('lista echipelor oprite ajunge la colectări', async () => assert.deepEqual(await blockedTeams(), [1386, 1387]));
