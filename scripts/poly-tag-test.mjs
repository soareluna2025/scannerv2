// Diagnostic READ-ONLY: repeta exact interogarea "tag Soccer" din api/cron/polymarket-sync.js si arata statusul/erorile Polymarket.
// Nu scrie nimic (nici DB, nici fisiere). Rulare: cd /root/scannerv2 && /snap/bin/node scripts/poly-tag-test.mjs
const GAMMA = 'https://gamma-api.polymarket.com';
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const n = Date.now();
const win = '&end_date_min=' + iso(n - 4 * 3600e3) + '&end_date_max=' + iso(n + 11 * 864e5) + '&order=endDate&ascending=true';
// Parcurge paginile ca sync-ul (limit=100, pana la offset 3000) si se opreste la prima eroare / pagina goala / pagina incompleta.
let total = 0, o = 0;
for (; o < 3000; o += 100) {
  const r = await fetch(GAMMA + '/events?tag_id=100350&active=true&closed=false' + win + '&limit=100&offset=' + o, { headers: { 'Accept-Encoding': 'gzip' } });
  const t = await r.text();
  if (!r.ok) { console.log('PRIMA EROARE la offset', o, 'status', r.status, '| mesaj:', t.slice(0, 250)); break; }
  const page = JSON.parse(t);
  total += page.length;
  if (!page.length) { console.log('pagina goala la offset', o, '(sfarsit normal)'); break; }
  if (page.length < 100) { console.log('ultima pagina la offset', o, 'cu', page.length, 'evenimente (sfarsit normal)'); break; }
}
console.log('evenimente citite pana aici:', total, '| ultimul offset incercat:', o);
