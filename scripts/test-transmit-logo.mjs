// Sigla din pachetul trimis botului. Rulare: node --test scripts/test-transmit-logo.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter, fromPick, hashOf } from '../api/utils/transmit-core.js';

const KO = '2026-12-27T14:00:00Z';
const API = id => `https://media.api-sports.io/football/teams/${id}.png`, POLY = 'https://polymarket-upload.s3.us-east-2.amazonaws.com/amal.png';
function rig(status) {
  let clock = Date.parse('2026-12-27T14:18:00Z');
  const s = { posts: [], logos: new Map(), fail: false };
  const pick = { fixture_id: 7, home: 'Amal Tiznit', away: 'Raja', home_id: 11, away_id: 12, home_logo: API(11), away_logo: API(12), kickoff: KO, lambda_total: 2.73 };
  const data = { ...fromPick(pick), updated_at_utc: '2026-12-27T13:00:00.000Z' };
  const row = s.row = { fixture_id: 7, state: 'active', data, data_hash: hashOf(data), sent_hash: null, sent_at: null, checked_at: new Date(clock) };
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, data, checked_at/.test(sql)) return { rows: [structuredClone(row)] };
    if (/^SELECT fixture_id, data, data_hash/.test(sql)) return { rows: row.sent_hash === row.data_hash ? [] : [structuredClone(row)] };
    if (/SET data=\$2, data_hash/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), data_hash: p[2] });
    else if (/SET data=\$2, sent_hash=NULL/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), sent_hash: null });
    else if (/SET sent_hash=\$2/.test(sql)) { Object.assign(row, { sent_hash: p[1], sent_at: p[2] }); return { rows: [{ state: 'active' }] }; }
    else if (/SET checked_at=\$2/.test(sql)) row.checked_at = new Date(p[1]);
    return { rows: [] };
  };
  const live = status ? [{ fixture: { id: 7, date: KO, status: { short: status, elapsed: 18 } }, goals: { home: 0, away: 0 }, teams: { home: { id: 11, logo: API(11) }, away: { id: 12, logo: API(12) } }, events: [] }] : [];
  s.tr = createTransmitter({ query, getLive: () => live, fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [], now: () => clock,
    readLogos: async () => { if (s.fail) throw new Error('baza'); return new Map(s.logos); },
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' }, fetchFn: async (_, o) => { s.posts.push(JSON.parse(o.body).matches[0]); return { ok: true }; } });
  s.beat = async (ms = 2000) => { clock += ms; s.tr.onLive(live, clock); await s.tr.sync(); await new Promise(r => setTimeout(r, 5)); return s.posts.at(-1); };
  return s;
}
for (const status of [null, '1H']) test(`meci ${status ? 'live' : 'neinceput'}: sigla buna e in pachet de la prima trimitere si ramane`, async () => {
  const s = rig(status); s.logos.set(11, POLY);
  let p = await s.beat();
  assert.equal(p.home_team.logo, POLY); assert.equal(p.away_team.logo, API(12));     // cealalta echipa: neatinsa
  if (!status) { const n = s.posts.length; await s.beat(); assert.equal(s.posts.length, n); }   // neschimbat = nu se retrimite
  for (let i = 0; i < 5; i++) { s.fail = i > 2; p = await s.beat(30_000); }          // fluxul live aduce sigla falsa; baza cade
  assert.equal(s.row.data.home_team.logo, POLY); assert.ok(s.posts.every(x => x.home_team.logo === POLY));
  if (status) { assert.equal(p.minute, 18); assert.deepEqual(p.score, { home: 0, away: 0 }); }
});
for (const status of [null, '1H']) test(`${status || 'NS'}: nicaieri sigla -> goala (initiale), fara sa revina cea falsa; gasita mai tarziu -> se retrimite`, async () => {
  const s = rig(status); s.logos.set(11, null);
  for (let i = 0; i < 4; i++) await s.beat();
  assert.ok(s.posts.length && s.posts.every(x => x.home_team.logo === null));
  if (!status) assert.equal(s.posts.length, 1);
  s.logos.set(11, POLY);
  assert.equal((await s.beat(61_000)).home_team.logo, POLY);
});
test('fara sigle false: pachetul e ca pana acum', async () => {
  const s = rig('1H'), p = await s.beat();
  assert.equal(p.home_team.logo, API(11)); assert.equal(p.away_team.logo, API(12)); assert.equal(p.home_team.name, 'Amal Tiznit');
});
