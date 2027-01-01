// Evenimentul Polymarket trimis botului. Rulare: node --test scripts/test-transmit-slug.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter, fromPick, hashOf } from '../api/utils/transmit-core.js';

const KO = '2026-12-27T14:00:00Z';
function rig(status) {
  let clock = Date.parse('2026-12-27T14:18:00Z');
  const s = { posts: [], slugs: new Map(), fail: false };
  const pick = { fixture_id: 7, home: 'Arezzo', away: 'Vicenza Virtus', kickoff: KO, lambda_total: 2.73 };
  const data = { ...fromPick(pick), updated_at_utc: '2026-12-27T13:00:00.000Z' };
  const row = s.row = { fixture_id: 7, state: 'active', data, data_hash: hashOf(data), sent_hash: null, sent_at: null, checked_at: new Date(clock) };
  const query = async (sql, p = []) => {
    if (s.down) throw new Error('baza');
    if (/^SELECT fixture_id, data, checked_at/.test(sql)) return { rows: [structuredClone(row)] };
    if (/^SELECT fixture_id, data, data_hash/.test(sql)) return { rows: row.sent_hash === row.data_hash ? [] : [structuredClone(row)] };
    if (/SET data=\$2, data_hash/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), data_hash: p[2] });
    else if (/SET data=\$2, sent_hash=NULL/.test(sql)) Object.assign(row, { data: JSON.parse(p[1]), sent_hash: null });
    else if (/SET sent_hash=\$2/.test(sql)) { Object.assign(row, { sent_hash: p[1], sent_at: p[2] }); return { rows: [{ state: 'active' }] }; }
    return { rows: [] };
  };
  const live = status ? [{ fixture: { id: 7, date: KO, status: { short: status, elapsed: 18 } }, goals: { home: 0, away: 0 }, teams: {}, events: [] }] : [];
  s.tr = createTransmitter({ query, getLive: () => live, fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [], now: () => clock,
    readSlugs: async () => { if (s.fail) throw new Error('baza'); return s.slugs; },
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' }, fetchFn: async (_, o) => { s.posts.push(JSON.parse(o.body).matches[0]); return { ok: true }; } });
  s.beat = async () => { clock += 2000; s.tr.onLive(live, clock); await s.tr.sync(); await new Promise(r => setTimeout(r, 5)); return s.posts.at(-1); };
  return s;
}
for (const status of [null, '1H']) test(`meci ${status ? 'live' : 'neinceput'}: legatura pleaca cu el, se retrimite cand apare, se pastreaza cand baza cade`, async () => {
  const s = rig(status);
  assert.equal((await s.beat()).polymarket_slug ?? null, null);
  s.slugs.set(7, 'itsb-are-vic-2026-12-27');
  const n = s.posts.length;
  assert.equal((await s.beat()).polymarket_slug, 'itsb-are-vic-2026-12-27');
  assert.ok(s.posts.length > n);
  if (!status) { const k = s.posts.length; await s.beat(); assert.equal(s.posts.length, k); }     // neschimbat = nu se retrimite
  s.fail = true;
  await s.beat(); assert.equal(s.row.data.polymarket_slug, 'itsb-are-vic-2026-12-27');
  s.fail = false; s.slugs.clear();
  await s.beat(); assert.equal(s.row.data.polymarket_slug, null);
  if (status) assert.equal(s.posts.at(-1).minute, 18);
});
test('prima trimitere are deja legatura', async () => {
  const s = rig('1H'); s.slugs.set(7, 'x-2026-12-27');
  await s.beat();
  assert.equal(s.posts[0].polymarket_slug, 'x-2026-12-27');
});
test('canalul GOAL afla ce e in Alese; baza cade = null, nu o lista veche', async () => {
  const s = rig('1H');
  assert.equal(s.tr.priority().chosen, null);
  await s.beat(); assert.deepEqual([...s.tr.priority().chosen], [7]);
  s.down = true; await s.beat(); assert.equal(s.tr.priority().chosen, null);
  s.down = false; await s.beat(); assert.deepEqual([...s.tr.priority().chosen], [7]);
});

// Audit 01.01.2027: λ de acum, amanarea si ora noua vin din baza; un meci refuzat de bot nu le tine pe celelalte in loc.
function desk(rows, { program = new Map(), bad = new Set() } = {}) {
  const s = { t: Date.parse('2026-12-27T10:00:00Z'), program, posts: [], fails: [] };
  s.rows = rows.map(([id, x = {}]) => { const data = { ...fromPick({ fixture_id: id, home: 'G' + id, away: 'O' + id, kickoff: KO, lambda_total: 2.95 }), updated_at_utc: '2026-12-27T09:00:00.000Z', ...x }; return { fixture_id: id, state: 'active', bot: true, attempted: true, data, data_hash: hashOf(data), sent_hash: null, checked_at: new Date(s.t) }; });
  const of = id => s.rows.find(r => r.fixture_id === id);
  const query = async (sql, p = []) => {
    if (/^SELECT fixture_id, data, checked_at/.test(sql)) return { rows: structuredClone(s.rows) };
    if (/^SELECT fixture_id, data, data_hash/.test(sql)) return { rows: structuredClone(s.rows.filter(r => r.sent_hash !== r.data_hash)) };
    if (/SET data=\$2, data_hash/.test(sql)) Object.assign(of(p[0]), { data: JSON.parse(p[1]), data_hash: p[2], kickoff: p[3] });
    else if (/SET sent_hash=\$2/.test(sql)) { of(p[0]).sent_hash = p[1]; return { rows: [{ state: 'active' }] }; }
    else if (/SET attempts=attempts\+1/.test(sql)) s.fails.push([p[0], p[1]]);
    return { rows: [] };
  };
  s.tr = createTransmitter({ query, getLive: () => [], fetchFixtures: async () => [], readPicks: async () => [], readRiskLeagues: async () => [], now: () => s.t, readProgram: async () => s.program,
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async (_, o) => { const ids = JSON.parse(o.body).matches.map(m => Number(m.source_match_id)); s.posts.push(ids); return ids.some(i => bad.has(i)) ? { ok: false, status: 422 } : { ok: true }; } });
  s.go = async () => { const e = console.error; console.error = () => {}; try { await s.tr.sync(); } finally { console.error = e; } };
  return s;
}
test('λ din Alese tine pasul cu cel din baza; fara λ nou ramane cel vechi', async () => {
  const s = desk([[1], [2]], { program: new Map([[1, { lambda: 3.4 }], [2, { lambda: null }]]) });
  await s.go(); assert.deepEqual(s.rows.map(r => r.data.lambda_total), [3.4, 2.95]);
  s.program = new Map([[1, { lambda: 3.1 }]]); s.t += 30_000; await s.go(); assert.equal(s.rows[0].data.lambda_total, 3.4);   // o data pe minut
  s.t += 31_000; await s.go(); assert.equal(s.rows[0].data.lambda_total, 3.1);
});
test('meci amanat: se vede in Alese, iar ora noua il pune la loc', async () => {
  const s = desk([[1]], { program: new Map([[1, { lambda: 3, status: 'PST', date: KO }]]) });
  await s.go(); assert.equal(s.rows[0].data.status, 'postponed');
  const next = '2027-01-05T18:00:00.000Z'; s.program = new Map([[1, { lambda: 3, status: 'NS', date: next }]]); s.t += 61_000;
  await s.go(); assert.deepEqual([s.rows[0].data.status, s.rows[0].data.kickoff_utc, s.rows[0].kickoff], ['scheduled', next, next]);
});
test('programul din baza nu atinge un meci in desfasurare sau terminat', async () => {
  const s = desk([[1, { status: 'live', status_short: '1H', minute: 20 }], [2, { status: 'finished', status_short: 'FT' }]], { program: new Map([[1, { lambda: null, status: 'NS', date: '2027-01-05T18:00:00Z' }], [2, { lambda: 9, status: 'PST' }]]) });
  await s.go(); assert.deepEqual(s.rows.map(r => [r.data.status, r.data.lambda_total, Date.parse(r.data.kickoff_utc)]), [['live', 2.95, Date.parse(KO)], ['finished', 2.95, Date.parse(KO)]]);
});
test('un meci refuzat de bot (422): celelalte pleaca, doar el ramane cu eroare', async () => {
  const s = desk([[1], [2], [3]], { bad: new Set([2]) });
  await s.go(); assert.deepEqual(s.posts, [[1, 2, 3], [1], [2], [3]]);
  assert.deepEqual(s.rows.map(r => r.sent_hash === r.data_hash), [true, false, true]); assert.deepEqual(s.fails, [['{2}', 'HTTP 422']]);
});
