// Diagnostic READ-ONLY: repeta exact interogarea "tag Soccer" din api/cron/polymarket-sync.js si arata statusul/erorile Polymarket.
// Nu scrie nimic (nici DB, nici fisiere). Rulare: cd /root/scannerv2 && /snap/bin/node scripts/poly-tag-test.mjs
const GAMMA = 'https://gamma-api.polymarket.com';
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const n = Date.now();
const win = '&end_date_min=' + iso(n - 4 * 3600e3) + '&end_date_max=' + iso(n + 11 * 864e5) + '&order=endDate&ascending=true';
for (const o of [0, 100, 200, 300, 500, 1000]) {
  const r = await fetch(GAMMA + '/events?tag_id=100350&active=true&closed=false' + win + '&limit=100&offset=' + o, { headers: { 'Accept-Encoding': 'gzip' } });
  const t = await r.text();
  console.log('offset', o, r.status, r.ok ? 'evenimente=' + JSON.parse(t).length : t.slice(0, 250));
}
