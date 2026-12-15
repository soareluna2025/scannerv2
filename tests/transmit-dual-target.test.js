import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransmitter } from '../api/utils/transmit-core.js';

function harness({ failTestOnce = false } = {}) {
  const matches = new Map();
  const testRows = new Map();
  const requests = [];
  let failed = false;
  const query = async (sql, params = []) => {
    if (sql.startsWith('CREATE TABLE')) return { rows: [] };
    if (sql.includes('INSERT INTO transmit_matches')) {
      const [id, kickoff, data, hash] = params;
      if (!matches.has(Number(id))) matches.set(Number(id), {
        fixture_id: Number(id), state: 'active', kickoff: new Date(kickoff),
        data: JSON.parse(data), data_hash: hash, sent_hash: null, attempted: false,
        checked_at: null, attempts: 0, next_try_at: null,
      });
      return { rows: matches.has(Number(id)) ? [{ fixture_id: Number(id) }] : [] };
    }
    if (sql.includes('INSERT INTO transmit_test_deliveries')) {
      for (const [id, m] of matches) if (m.state === 'active' && !testRows.has(id))
        testRows.set(id, { fixture_id: id, state: 'active', sent_hash: null, attempted: false, attempts: 0, next_try_at: null });
      return { rows: [] };
    }
    if (sql.includes('SELECT fixture_id, data, checked_at, sent_hash FROM transmit_matches')) {
      return { rows: [...matches.values()].filter(x => x.state === 'active').map(x => ({...x})) };
    }
    if (sql.includes('SELECT fixture_id, data_hash FROM transmit_matches')) return { rows: [] };
    if (sql.includes('SELECT fixture_id, data, data_hash FROM transmit_matches')) {
      return { rows: [...matches.values()].filter(x => x.state === 'active' && x.sent_hash !== x.data_hash).map(x => ({...x})) };
    }
    if (sql.includes('SELECT d.fixture_id, m.data, m.data_hash FROM transmit_test_deliveries')) {
      return { rows: [...testRows.values()].filter(x => x.state === 'active' && matches.has(x.fixture_id) && x.sent_hash !== matches.get(x.fixture_id).data_hash)
        .map(x => ({ fixture_id:x.fixture_id, data:matches.get(x.fixture_id).data, data_hash:matches.get(x.fixture_id).data_hash })) };
    }
    if (sql.includes('UPDATE transmit_matches SET attempted=TRUE')) {
      for (const id of params[0].slice(1,-1).split(',').map(Number)) if(matches.has(id)) matches.get(id).attempted=true;
      return { rows: [] };
    }
    if (sql.includes('UPDATE transmit_test_deliveries SET attempted=TRUE')) {
      for (const id of params[0].slice(1,-1).split(',').map(Number)) if(testRows.has(id)) testRows.get(id).attempted=true;
      return { rows: [] };
    }
    if (sql.includes('UPDATE transmit_matches SET sent_hash=')) {
      const [id, hash] = params; Object.assign(matches.get(Number(id)), {sent_hash:hash, attempts:0}); return {rows:[]};
    }
    if (sql.includes('UPDATE transmit_test_deliveries SET sent_hash=')) {
      const [id, hash] = params; Object.assign(testRows.get(Number(id)), {sent_hash:hash, attempts:0}); return {rows:[]};
    }
    if (sql.includes('UPDATE transmit_matches SET checked_at=')) return {rows:[]};
    if (sql.includes('UPDATE transmit_matches SET data=')) return {rows:[]};
    if (sql.includes('UPDATE transmit_test_deliveries SET sent_hash=NULL')) return {rows:[]};
    if (sql.includes('SELECT fixture_id FROM transmit_matches WHERE state=') ||
        sql.includes('SELECT fixture_id FROM transmit_test_deliveries WHERE state=')) return {rows:[]};
    if (sql.includes('UPDATE transmit_test_deliveries SET attempts=')) {
      for (const id of params[0].slice(1,-1).split(',').map(Number)) if(testRows.has(id)) testRows.get(id).attempts++;
      return {rows:[]};
    }
    if (sql.includes('UPDATE transmit_matches SET attempts=')) {
      for (const id of params[0].slice(1,-1).split(',').map(Number)) if(matches.has(id)) matches.get(id).attempts++;
      return {rows:[]};
    }
    throw new Error('Unhandled SQL in test: '+sql);
  };
  const fetchFn = async (url, options) => {
    requests.push({url, options});
    if (failTestOnce && url.startsWith('https://render-test.example') && !failed) {
      failed = true; return {ok:false,status:503};
    }
    return {ok:true,status:200};
  };
  const env = {
    TRANSMIT_BASE_URL:'https://production.example',
    TRANSMIT_TOKEN:'production-secret',
    TRANSMIT_TEST_BASE_URL:'https://render-test.example',
    TRANSMIT_TEST_TOKEN:'test-secret',
  };
  const tx = createTransmitter({query,fetchFixtures:async()=>[],getLive:()=>[],fetchFn,env,now:()=>Date.parse('2026-12-15T12:00:00Z')});
  return {tx,requests,matches,testRows};
}

const pick = {fixture_id:991001,league_id:253,league_name:'MLS',home_id:1,away_id:2,home:'Home FC',away:'Away FC',kickoff:'2027-01-10T18:00:00Z',market:'1X',p_cal:0.8,lambda_total:2.4};

test('sends selected fixture independently to production and Render TEST', async () => {
  const h=harness();
  await h.tx.add([pick]);
  await h.tx.sync();
  assert.ok(h.requests.some(x=>x.url.startsWith('https://production.example/')));
  assert.ok(h.requests.some(x=>x.url.startsWith('https://render-test.example/')));
  assert.equal(h.matches.get(pick.fixture_id).sent_hash,h.matches.get(pick.fixture_id).data_hash);
  assert.equal(h.testRows.get(pick.fixture_id).sent_hash,h.matches.get(pick.fixture_id).data_hash);
});

test('Render TEST failure does not block production acknowledgement', async () => {
  const h=harness({failTestOnce:true});
  await h.tx.add([pick]);
  await h.tx.sync();
  assert.equal(h.matches.get(pick.fixture_id).sent_hash,h.matches.get(pick.fixture_id).data_hash);
  assert.equal(h.testRows.get(pick.fixture_id).sent_hash,null);
  assert.ok(h.testRows.get(pick.fixture_id).attempts >= 1);
});
