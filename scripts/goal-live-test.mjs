// Proba GOAL API (Vlad, 28.12.2026): ce trimite canalul live si daca au suturi/cornere. DOAR citeste; nu atinge AlohaScan, botul sau baza.
// Rulare: node goal-live-test.mjs [minute=4]. Consuma 1 cerere + cate una de statistici pe meci (max 6).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const APP = process.env.APP_DIR || '/root/scannerv2', BASE = process.env.GOAL_BASE || 'https://api.goal-api.com/v1';
const WS = createRequire(APP + '/package.json')('ws');
const KEY = readFileSync(process.env.GOAL_KEY_FILE || '/root/.goal-api', 'utf8').trim().split(' ').pop();
const say = (...a) => console.log(...a.map(x => (typeof x === 'string' ? x : JSON.stringify(x)).split(KEY).join('***')));
const get = async p => { const r = await fetch(BASE + p, { headers: { Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return { d: (await r.json()).data, left: r.headers.get('x-ratelimit-remaining') }; };
const MIN = Number(process.argv[2]) || 4, live = await get('/fixtures/live'), L = Array.isArray(live.d) ? live.d.slice(0, 25) : [];
say(`Meciuri live: ${L.length}`);
let left = live.left;
for (const m of L.slice(0, 6)) {
  say(`\n== ${m.countryName} | ${m.leagueName} | ${m.homeTeamName} - ${m.awayTeamName} ${m.homeTeamScore}-${m.awayTeamScore} min ${m.matchMinute}`);
  try { const s = await get(`/fixtures/${m.id}/statistics`); left = s.left; say('statistici:', JSON.stringify(s.d).slice(0, 1300)); } catch (e) { say('statistici:', e.message); }
}
if (!L.length) { say('Niciun meci live acum. Incearca iar cand se joaca.'); process.exit(); }
const name = new Map(L.flatMap(m => [[String(m.id), m], [String(m.apiId), m]])), got = new Map(), fields = new Set(), t0 = Date.now();
let shown = 0, retried = false, total = 0;
const ws = new WS('wss://api.goal-api.com/ws', { headers: { Authorization: 'Bearer ' + KEY } });
const sub = k => L.forEach(m => ws.send(JSON.stringify({ type: 'subscribe', resource: 'match', matchId: String(m[k]) })));
const end = () => {
  say(`\n== REZULTAT dupa ${Math.round((Date.now() - t0) / 1000)} secunde: ${total} actualizari`);
  for (const [k, n] of got) say(`${name.get(k)?.homeTeamName || k}: ${n}`);
  say('campuri primite:', [...fields].join(', ') || 'niciunul'); say('cereri ramase azi, inainte de canal:', String(left));
  get('/fixtures/live').then(r => say('cereri ramase dupa canal (minus 1 pentru verificarea asta):', String(r.left))).catch(() => {}).finally(() => process.exit());
};
ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', apiKey: KEY })));
ws.on('message', raw => {
  let m; try { m = JSON.parse(String(raw)); } catch { return; }
  const sec = Math.round((Date.now() - t0) / 1000);
  if (m.type === 'auth_success') { say(`\nCanal deschis: plan ${m.data?.plan}, max ${m.data?.maxSubscriptions} meciuri`); return sub('id'); }
  if (m.type === 'match_update') {
    const d = m.data || {}, k = String(d.match_id ?? d.matchId ?? d.id ?? d.apiId ?? '?');
    total++; got.set(k, (got.get(k) || 0) + 1); Object.keys(d).forEach(x => fields.add(x));
    if (shown++ < 3) say(`\n[+${sec}s] actualizare:`, JSON.stringify(d).slice(0, 1500));
    return;
  }
  say(`[+${sec}s]`, JSON.stringify(m).slice(0, 300));
  if (m.type === 'error' && !retried) { retried = true; sub('apiId'); }
});
ws.on('error', e => say('EROARE canal:', e.message));
ws.on('close', c => { say('canal inchis', String(c)); end(); });
setTimeout(end, MIN * 60000);
