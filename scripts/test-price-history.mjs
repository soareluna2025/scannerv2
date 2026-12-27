// Istoricul preturilor Polymarket. Rulare: node --test scripts/test-price-history.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createPriceHistory, over05Of } from '../api/utils/price-history.js';

const NOW = Date.parse('2026-12-27T17:00:00Z'), KO = '2026-12-27T14:00:00Z', K = Date.parse(KO) / 1000;
const mk = (question, id, extra = {}) => ({ question, clobTokenIds: JSON.stringify([id, id + '-under']), outcomes: '["Over","Under"]', ...extra });
const EVENT = { markets: [
  mk('SS Arezzo O/U 0.5', 'echipa'),
  mk('SS Arezzo vs. L.R. Vicenza: 1st Half O/U 0.5', 'repriza'),
  mk('SS Arezzo vs. L.R. Vicenza: O/U 1.5', 'l15'),
  mk('SS Arezzo vs. L.R. Vicenza: O/U 0.5', 'bun', { volume: '1234.5' }),
] };
const m = (o = {}) => ({ fixture_id: 7, match_date: KO, slug: 'itsb-are-vic', ...o });

function net(o = {}) {
  const urls = [];
  const fetchFn = async u => {
    urls.push(u);
    if (o.status) return { ok: false, status: o.status };
    if (/gamma/.test(u)) {
      if (o.missing || (o.main && /more-markets/.test(u))) return { ok: false, status: 404 };
      return { ok: true, json: async () => EVENT };
    }
    const second = /cursor=/.test(u);
    const data = second ? [{ timestamp: K + 120, price: '0.88' }]
      : [{ timestamp: K - 60, price: 0.93 }, { timestamp: K + 60, price: 0.91 }, { timestamp: K + 90, price: null }, { timestamp: 'x', price: 0.5 }];
    return { ok: true, json: async () => ({ data, pagination: { has_more: !second, next_cursor: second ? null : 'a b' } }) };
  };
  return { urls, fetchFn };
}
const reader = (o, at = NOW) => createPriceHistory({ query: null, fetchFn: (o.fetchFn ? o : net(o)).fetchFn, now: () => at });

test('doar piata meciului intreg, partea Over', () => {
  assert.deepEqual(over05Of(EVENT), { token: 'bun', volume: 1234.5 });
  assert.equal(over05Of({ markets: [mk('SS Arezzo O/U 0.5', 'x')] }), null);
  assert.equal(over05Of(null), null);
  const reversed = { ...mk('A vs. B: O/U 0.5', 'x'), clobTokenIds: ['under', 'over'], outcomes: ['Under', 'Over'] };
  assert.equal(over05Of({ markets: [reversed] }).token, 'over');
});
test('preturile vin de pe toate paginile, fata de ora de start; randurile stricate se sar', async () => {
  const n = net(), h = await reader(n).read(m());
  assert.deepEqual([h.secs, h.prices, h.bucket, h.token], [[-60, 60, 120], [0.93, 0.91, 0.88], 60, 'bun']);
  assert.ok(n.urls[1].endsWith(`token_id=bun&start=${K - 900}&end=${K + 9000}&bucket_seconds=60`), n.urls[1]);
  assert.match(n.urls[2], /cursor=a%20b/);
});
test('peste 6,5 zile la 5 minute; fara piata = gol; evenimentul simplu cand „more-markets" lipseste', async () => {
  assert.equal((await reader({}, NOW + 7 * 864e5).read(m())).bucket, 300);
  assert.deepEqual((await reader({ missing: true }).read(m())).secs, []);
  assert.equal((await reader({ main: true }).read(m())).token, 'bun');
});
test('o eroare de retea nu se scrie ca „fara pret"', async () => {
  const wrote = [];
  const query = async (q, p) => { if (/^INSERT/.test(q)) wrote.push(p); return { rows: /^SELECT/.test(q) ? [m()] : [] }; };
  for (const status of [429, 500]) {
    const job = createPriceHistory({ query, fetchFn: net({ status }).fetchFn, now: () => NOW, log() {} });
    assert.deepEqual(await job.run(), { meciuri: 1, cu_pret: 0, fara_pret: 0, erori: 1 });
  }
  assert.equal(wrote.length, 0);
});
test('zidul anti-cote: nici λ, nici ML, nici scoring nu citesc tabela', () => {
  const allowed = new Set(['utils/price-history.js', 'cron/polymarket-history.js', 'utils/job-catalog.js']);
  for (const dir of ['../api/', '../ml/']) {
    for (const f of readdirSync(new URL(dir, import.meta.url), { recursive: true })) {
      if (!/\.(js|mjs|py)$/.test(f) || allowed.has(f)) continue;
      assert.ok(!/polymarket_price_history|price-history/.test(readFileSync(new URL(dir + f, import.meta.url), 'utf8')), f);
    }
  }
});
