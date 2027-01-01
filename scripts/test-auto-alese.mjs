// Pe Automat, ponturile care trec de filtrele din Toate intra singure in Alese (Vlad, 31.12.2026). Rulare: node --test scripts/test-auto-alese.mjs
// Cu TEST_PG=postgresql://... (o baza goala, de proba) aceleasi teste merg pe PostgreSQL adevarat; fara ea, pe o baza simulata.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTransmitter, fromPick } from '../api/utils/transmit-core.js';

const H = 3600_000, CUP = 45, RISK = 61;
const pg = process.env.TEST_PG ? new (await import('pg')).default.Pool({ connectionString: process.env.TEST_PG, max: 3 }) : null;
test.after(() => pg?.end());

// Baza simulata: doar cererile de care are nevoie Alese.
function fakeDb() {
  const m = new Map(), skipped = new Set(), set = { auto: false, min_lambda: 2.9, no_cups: false, no_risk: false };
  const ids = p => p.slice(1, -1).split(',').map(Number), rows = list => ({ rows: structuredClone(list) }), all = () => [...m.values()];
  const run = async (sql, p = []) => {
    if (/^(CREATE|ALTER)/.test(sql)) return rows([]);
    if (/^SELECT auto FROM/.test(sql) || /^SELECT min_lambda/.test(sql)) return rows([set]);
    if (/INTO transmit_settings \(id, auto\)/.test(sql)) { set.auto = p[0]; return rows([]); }
    if (/INTO transmit_settings \(id, min_lambda/.test(sql)) { Object.assign(set, { min_lambda: p[0], no_cups: p[1], no_risk: p[2] }); return rows([]); }
    if (/^INSERT INTO transmit_skipped/.test(sql)) { skipped.add(p[0]); return rows([]); }
    if (/^DELETE FROM transmit_skipped/.test(sql)) { ids(p[0]).forEach(i => skipped.delete(i)); return rows([]); }
    if (/^SELECT fixture_id FROM transmit_skipped/.test(sql)) return rows(ids(p[0]).filter(i => skipped.has(i)).map(fixture_id => ({ fixture_id })));
    if (/^INSERT INTO transmit_matches \(fixture_id, kickoff, data, data_hash, bot, auto_added\)/.test(sql)) {
      const id = Number(p[0]), old = m.get(id);
      if (old && old.state !== 'removing') return rows([]);
      m.set(id, old ? { ...old, state: 'active', bot: false, auto_added: p[4] } : { fixture_id: id, state: 'active', kickoff: p[1], data: JSON.parse(p[2]), data_hash: p[3], bot: false, attempted: false, auto_added: p[4], hidden: false });
      return rows([{ fixture_id: id }]);
    }
    if (/^INSERT INTO transmit_matches/.test(sql)) { m.set(p[0], { ...(m.get(p[0]) || { fixture_id: p[0], attempted: false, hidden: false }), state: 'active', kickoff: p[1], data: JSON.parse(p[2]), bot: p[4], auto_added: false }); return rows([]); }
    if (/^UPDATE transmit_matches SET auto_added=FALSE/.test(sql)) { ids(p[0]).forEach(i => m.has(i) && (m.get(i).auto_added = false)); return rows([]); }
    if (/^DELETE FROM transmit_matches WHERE fixture_id = ANY/.test(sql)) { const out = ids(p[0]).map(i => m.get(i)).filter(r => r?.state === 'active' && r.auto_added && !r.attempted); out.forEach(r => m.delete(r.fixture_id)); return rows(out); }
    if (/^DELETE FROM transmit_matches WHERE fixture_id=\$1 AND attempted=FALSE/.test(sql)) { const r = m.get(Number(p[0])); if (!r || r.attempted) return rows([]); m.delete(r.fixture_id); return rows([r]); }
    if (/^UPDATE transmit_matches SET state='removing'/.test(sql)) { const r = m.get(Number(p[0])); if (r) r.state = 'removing'; return rows(r ? [r] : []); }
    const to = /^UPDATE transmit_matches SET bot=(TRUE|FALSE)/.exec(sql);
    if (to) { ids(p[0]).forEach(i => m.has(i) && (m.get(i).bot = to[1] === 'TRUE')); return rows([]); }
    if (/^UPDATE transmit_matches SET attempted=TRUE WHERE fixture_id=/.test(sql)) { m.get(p[0]).attempted = true; return rows([]); }
    if (/^SELECT fixture_id, auto_added/.test(sql)) return rows(all());
    if (/^SELECT fixture_id, state, kickoff/.test(sql)) return rows(all());
    if (/^SELECT fixture_id, kickoff, data, bot, attempted/.test(sql)) return rows(all().filter(r => r.state === 'active'));
    if (/^SELECT data FROM transmit_matches/.test(sql)) return rows(m.has(p[0]) ? [m.get(p[0])] : []);
    return rows([]);
  };
  run.touch = (id, x) => Object.assign(m.get(id).data, x);
  return run;
}

async function rig() {
  if (pg) await pg.query('DROP TABLE IF EXISTS transmit_matches, transmit_settings, transmit_skipped');
  const query = pg ? (sql, p) => pg.query(sql, p) : fakeDb();
  const s = { t: Date.now(), picks: [], live: [], cups: [CUP], risk: [RISK], status: {}, unlinked: new Set(), lambda: {}, held: [], query };
  s.pick = (id, lambda_total = 3.1, x = {}) => ({ fixture_id: id, home: 'Gazde' + id, away: 'Oaspeti' + id, kickoff: new Date(s.t + 5 * H).toISOString(), league_id: 39, lambda_total, p_cal: .95, market: 'Over 0.5', ...x });
  s.play = (id, x = {}) => ({ fixture: { id, date: new Date(s.t - 0.3 * H).toISOString(), status: { short: '1H', elapsed: 18, ...x.st } }, league: { id: 39 }, teams: {}, goals: x.g || { home: 0, away: 0 }, events: x.ev || [] });
  const read = v => { if (v instanceof Error) throw v; return v; };
  s.start = () => (s.tr = createTransmitter({ query, now: () => s.t, getLive: () => s.live, getAction: () => ({ onTarget: 0, shots: 60, corners: 0, at: s.t }), getRecent: id => ({ last10: 50 - id, played: 18 }), priceOf: async () => ({ market: true, cents: 85, failed: false }), fetchFixtures: async () => [],
    readPicks: async () => read(s.picks), readCups: async () => read(s.cups), readRiskLeagues: async () => read(s.risk), readLambda: async id => s.lambda[id] ?? null,
    onPolymarket: async () => true, readSlugs: async ids => new Map(ids.filter(i => !s.unlinked.has(i)).map(i => [i, 's' + i])),
    readStatus: async ids => (s.status === null ? null : new Map(ids.map(i => [i, s.status[i] || 'NS']))),
    env: { TRANSMIT_BASE_URL: 'https://bot.test', TRANSMIT_TOKEN: 't' },
    fetchFn: async () => ({ ok: true, json: async () => ({ exclude_minute: 75, buy_cents: 87, max_entry_cents: 88, held_match_ids: s.held }) }) }));
  s.quiet = async f => { const l = console.log, e = console.error; console.log = console.error = (...a) => (s.log ||= []).push(a.join(' ')); try { return await f(); } finally { console.log = l; console.error = e; } };
  s.turn = () => s.quiet(async () => { s.t += 30_000; await s.tr.rotate(); });
  s.auto = on => s.quiet(() => s.tr.setAuto(on));
  s.filter = (min, noCups = false, noRisk = false) => s.quiet(async () => (await s.tr.setFilter({ min, noCups, noRisk })).moved);
  // Alese: "12a" = adaugat automat, "12" = ales de Vlad
  s.chosen = async () => (await s.tr.list()).filter(m => m.sync !== 'removing').sort((a, b) => a.fixture_id - b.fixture_id).map(m => m.fixture_id + (m.auto ? 'a' : ''));
  s.touch = (id, x) => query.touch(id, x);
  s.start(); await s.tr.getAuto();
  return s;
}

test('la pornirea Automat intra tot ce trece de filtre; ce era deja in Alese ramane ales de Vlad', async () => {
  const s = await rig(); s.picks = [s.pick(1), s.pick(2, 2.89), s.pick(3, 2.9), s.pick(4, 3.4, { league_id: CUP })];
  const old = fromPick(s.pick(9, 2.8));   // rand scris de versiunea veche, fara auto_added
  if (pg) await pg.query('INSERT INTO transmit_matches (fixture_id, kickoff, data, bot) VALUES (9, $1, $2, FALSE)', [old.kickoff_utc, JSON.stringify(old)]);
  else await s.tr.add([s.pick(9, 2.8)]);
  await s.turn(); assert.deepEqual(await s.chosen(), ['9']);                        // Manual: nimic singur
  await s.auto(true); assert.deepEqual(await s.chosen(), ['1a', '3a', '4a', '9']);
  assert.ok(s.log.some(l => /au intrat 3, au iesit 0/.test(l)));
});
test('ponturi noi intra la urmatoarea trecere, o singura data; legatura Polymarket e obligatorie, ca in Toate', async () => {
  const s = await rig(); s.picks = [s.pick(1)]; await s.auto(true);
  s.picks = [s.pick(1), s.pick(2), s.pick(2), s.pick(3)]; s.unlinked.add(3);
  await s.turn(); await s.turn(); assert.deepEqual(await s.chosen(), ['1a', '2a']);
  s.unlinked.clear(); await s.turn(); assert.deepEqual(await s.chosen(), ['1a', '2a', '3a']);
});
test('terminate, anulate, amanate sau cu gol nu intra; cel live 0-0 intra', async () => {
  const s = await rig(), past = { kickoff: new Date(s.t - 0.3 * H).toISOString() };
  s.picks = [s.pick(1), s.pick(2), s.pick(3), s.pick(4, 3.1, past), s.pick(5, 3.1, past), s.pick(6, 3.1, past), s.pick(7, 3.1, past), s.pick(8, 3.1, past)];
  s.status = { 1: 'CANC', 2: 'PST', 3: 'FT' };
  s.live = [s.play(4), s.play(5, { g: { home: 1, away: 0 } }), s.play(6, { ev: [{ type: 'Card', detail: 'Red Card' }] })];   // 7 si 8 au trecut de ora si nu apar live
  await s.auto(true); assert.deepEqual(await s.chosen(), ['4a']);
  s.status = {}; await s.turn(); assert.deepEqual(await s.chosen(), ['1a', '2a', '3a', '4a']);      // reprogramat
});
test('X: nu mai intra singur nici la trecerea urmatoare, nici dupa repornire, nici dupa alt filtru; il aduce doar Vlad', async () => {
  const s = await rig(); s.picks = [s.pick(1), s.pick(2)]; await s.auto(true);
  await s.tr.remove(1); await s.turn(); assert.deepEqual(await s.chosen(), ['2a']);
  s.start(); await s.turn(); assert.deepEqual(await s.chosen(), ['2a']);
  await s.filter(3.3); await s.filter(2.75); await s.auto(false); await s.auto(true); assert.deepEqual(await s.chosen(), ['2a']);
  await s.tr.add([s.pick(1)]); assert.deepEqual(await s.chosen(), ['1', '2a']);
  await s.filter(3.3); assert.deepEqual(await s.chosen(), ['1']);                    // acum e ales de el
});
test('„Anuleaza" dupa X il aduce cum era: automat sau ales de Vlad', async () => {
  const s = await rig(); await s.tr.add([s.pick(2)]); s.picks = [s.pick(1), s.pick(2)]; await s.auto(true);
  await s.tr.remove(1); await s.tr.remove(2); assert.deepEqual(await s.chosen(), []);
  await s.tr.add([s.pick(1)], true); await s.tr.add([s.pick(2)], false); assert.deepEqual(await s.chosen(), ['1a', '2']);
  await s.filter(3.3); assert.deepEqual(await s.chosen(), ['2']); await s.filter(2.9); assert.deepEqual(await s.chosen(), ['1a', '2']);   // iar X-ul e uitat
});
test('„Trimite" din PolyMarket dupa X, sau pe unul adaugat automat = ales de Vlad', async () => {
  const s = await rig(); s.picks = [s.pick(1), s.pick(2)]; await s.auto(true); await s.tr.remove(1);
  s.live = [s.play(1), s.play(2)]; await s.tr.addLive(1); await s.tr.addLive(2);
  assert.deepEqual(await s.chosen(), ['1', '2']);
});
test('λ in ambele sensuri, cupe si risc 0-0: cate intra, cate ies; cele alese de Vlad raman', async () => {
  const s = await rig(); s.picks = [s.pick(1, 2.8), s.pick(2, 2.95), s.pick(3, 3.05), s.pick(4, 3.5, { league_id: CUP }), s.pick(5, 3.5, { league_id: RISK }), s.pick(6, 2.8)];
  await s.tr.add([s.pick(6, 2.8)]); await s.auto(true); assert.deepEqual(await s.chosen(), ['2a', '3a', '4a', '5a', '6']);
  assert.deepEqual(await s.filter(3), { added: 0, removed: 1 }); assert.deepEqual(await s.chosen(), ['3a', '4a', '5a', '6']);
  assert.deepEqual(await s.filter(3, true, true), { added: 0, removed: 2 }); assert.deepEqual(await s.chosen(), ['3a', '6']);
  assert.deepEqual(await s.filter(2.75, false, true), { added: 3, removed: 0 }); assert.deepEqual(await s.chosen(), ['1a', '2a', '3a', '4a', '6']);
});
test('λ recalculat: iese si cand meciul dispare din ponturi; disparut cu λ bun, ramane', async () => {
  const s = await rig(); s.picks = [s.pick(1), s.pick(2), s.pick(3)]; await s.auto(true);
  s.picks = [s.pick(1, 2.8)]; s.lambda = { 2: 2.6, 3: 3.1 }; await s.turn(); assert.deepEqual(await s.chosen(), ['3a']);
  s.lambda = {}; await s.turn(); assert.deepEqual(await s.chosen(), ['3a']);         // λ nu se mai gaseste: ramane cel stiut
});
test('inceput, la bot sau cu pariu: filtrul nu il scoate', async () => {
  const s = await rig(); s.picks = [1, 2, 3, 4, 5].map(i => s.pick(i)); await s.auto(true);
  s.live = [s.play(1)];                                                              // live acum
  s.held = [3]; await s.quiet(async () => { await s.tr.sync(); await new Promise(r => setTimeout(r, 60)); }); assert.deepEqual([...s.tr.priority().held], [3]);   // botul are pariu pe el
  await s.query('UPDATE transmit_matches SET attempted=TRUE WHERE fixture_id=$1', [2]);   // e inca la bot (retragerea nu e confirmata)
  assert.deepEqual(await s.filter(3.3), { added: 0, removed: 2 }); assert.deepEqual(await s.chosen(), ['1a', '2a', '3a']);
  const t = s.t; s.live = []; s.picks = [s.pick(7, 3.4)]; await s.turn(); s.t += 6 * H; s.picks = [];   // ora de start a trecut, dar inca nu apare live
  await s.filter(3.1); await s.filter(3.3); assert.ok((await s.chosen()).includes('7a')); s.t = t;
});
test('Manual: nimic nu intra si nimic nu iese, nici la alt filtru; la intoarcerea pe Automat se potriveste', async () => {
  const s = await rig(); s.picks = [s.pick(1), s.pick(2, 3.4)]; await s.auto(true); await s.auto(false);
  assert.deepEqual(await s.chosen(), ['1a', '2a']); s.picks.push(s.pick(3, 3.4));
  assert.equal(await s.filter(3.3), null); await s.turn(); assert.deepEqual(await s.chosen(), ['1a', '2a']);
  await s.auto(true); assert.deepEqual(await s.chosen(), ['2a', '3a']);
});
test('o lista care nu se poate citi: nimic nu intra si nu iese, iar jurnalul o spune o data', async () => {
  for (const [key, bad] of [['cups', new Error('fisier')], ['cups', []], ['risk', new Error('fisier')], ['risk', []], ['picks', new Error('JSON taiat')], ['status', null]]) {
    const s = await rig(); s.picks = [s.pick(1), s.pick(2, 3.4)]; await s.auto(true);
    const good = key === 'picks' ? [...s.picks, s.pick(3, 3.4)] : s[key]; if (key !== 'picks') s.picks.push(s.pick(3, 3.4));
    s[key] = bad; s.log = [];
    assert.equal(await s.filter(3.3), null, key); await s.turn(); await s.turn(); assert.deepEqual(await s.chosen(), ['1a', '2a'], key);
    assert.equal(s.log.filter(l => /nimic schimbat/.test(l)).length, 1, key);
    s[key] = good; await s.turn(); assert.deepEqual(await s.chosen(), ['2a', '3a'], key);
  }
});
test('trimiterea la bot ramane: primele sase live, iar cele adaugate automat asteapta la rand', async () => {
  const s = await rig(); s.picks = [1, 2, 3, 4, 5, 6, 7, 8].map(i => s.pick(i)); await s.auto(true);
  const bot = async () => (await s.tr.list()).filter(m => m.bot).map(m => m.fixture_id).sort();
  assert.deepEqual(await bot(), []);                                                 // neinceput = nu pleaca
  s.live = [8, 7, 6, 5, 4, 3, 2, 1].map(i => s.play(i)); await s.turn(); assert.deepEqual(await bot(), [1, 2, 3, 4, 5, 6]);
  await s.tr.remove(1); await s.turn(); assert.deepEqual(await bot(), [2, 3, 4, 5, 6, 7]); assert.ok(!(await s.chosen()).includes('1a'));
});
test('ecranul si serverul au acelasi filtru si spun clar ce se intampla', () => {
  const page = readFileSync('public/js/transmit.js', 'utf8'), core = readFileSync('api/utils/transmit-core.js', 'utf8'), html = readFileSync('index.html', 'utf8');
  assert.match(page, /function passes\(p\)\{return pontPasses\(/); assert.match(core, /pontPasses\(p, filter, kinds\)/);
  assert.match(html, /src="\/js\/filtru-ponturi\.js"><\/script>\s*<script src="\/js\/app-state\.js"/);
  assert.match(page, /intră singure în Alese și pot fi cumpărate de bot/); assert.match(page, /m\.auto\?'Ales automat':'Ales ✓'/); assert.match(page, /au intrat '\+j\.moved\.added\+', au ieșit '\+j\.moved\.removed/);
});

test('amanat: ce a intrat singur iese, ce a ales Vlad ramane', async () => {
  if (pg) return;
  const s = await rig(); s.picks = [s.pick(1), s.pick(2)]; await s.auto(true); await s.tr.add([s.pick(2)]);
  assert.deepEqual(await s.chosen(), ['1a', '2']);
  for (const id of [1, 2]) s.touch(id, { status: 'postponed', status_short: 'PST' });
  s.picks = []; s.lambda = { 1: 3.1, 2: 3.1 }; await s.turn(); assert.deepEqual(await s.chosen(), ['2']);
});
