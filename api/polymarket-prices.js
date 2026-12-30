import { query } from './db.js';
import { overToken, fullMatchLine } from './utils/polymarket-over.js';

// Pret live de CUMPARARE (best ask) pe piata Over a liniei CURENTE, per meci — doar CITIRE din datele publice Polymarket.
// GET /api/polymarket-prices?ids=1,2,3            -> Over 0.5 (comportament vechi; il foloseste si overlay-ul de ponturi)
// GET /api/polymarket-prices?ids=1:0,2:1,3:2      -> id:goluri — pentru fiecare meci linia (goluri+0.5): 0->0.5, 1->1.5, 2->2.5 ...
// Raspuns: { ok, prices: { "<fixture_id>": { c, t, ts, g, line, lc } } }
//   c  = cenți Over 0.5 (neschimbat)        t  = token Over 0.5 pentru WebSocket-ul Polymarket (neschimbat)
//   g  = golurile cerute                    line = linia curenta ("1.5")      lc = cenți pe linia curenta (null = linia nu exista / nu are ask)
const GAMMA = 'https://gamma-api.polymarket.com', CLOB = 'https://clob.polymarket.com';
const linesCache = new Map();   // slug -> { lines: { "0.5": token, "1.5": token, ... }, at }   (15 min; gol 2 min)
const priceCache = new Map();   // token -> { c, exact, failed, at }      (4 s); failed = Polymarket nu a raspuns, nu „fara oferta”
// Conexiunile către Polymarket rămân deschise 30s (implicit 4s → un handshake TLS nou la fiecare pas de 5s din UI).
let agent;
function keepAliveAgent() {
  if (agent !== undefined) return agent;
  try {
    const base = globalThis[Symbol.for('undici.globalDispatcher.1')];
    if (!base) return undefined;   // apare după primul fetch
    agent = new base.constructor({ keepAliveTimeout: 30_000 });
  } catch { agent = null; }
  return agent;
}
const j = async (u) => { const dispatcher = keepAliveAgent(); const r = await fetch(u, { signal: AbortSignal.timeout(6000), ...(dispatcher ? { dispatcher } : {}) }); if (!r.ok) throw new Error(r.status); return r.json(); };

async function ouTokens(slug) {
  const hit = linesCache.get(slug);
  if (hit && Date.now() - hit.at < (Object.keys(hit.lines).length ? 15 * 60e3 : 2 * 60e3)) return hit.lines;
  let lines = {}, failed = false;
  try {
    const ev = await j(`${GAMMA}/events?slug=${encodeURIComponent(slug + '-more-markets')}`);
    const markets = ev[0]?.markets || [];
    for (const m of markets) {
      const line = fullMatchLine(m);
      if (!line || lines[line]) continue;
      const t = overToken(m);
      if (t) lines[line] = t;
    }
    if (!lines['0.5']) {   // plasa de siguranta: comportamentul vechi pentru Over 0.5
      const m = markets.find(x => /O\/U 0\.5\s*$/i.test(x.question || x.groupItemTitle || ''));
      const t = m && overToken(m);
      if (t) lines['0.5'] = t;
    }
  } catch { failed = true; if (hit) lines = hit.lines; }   // pietele unui meci nu se schimba: raman cele stiute
  linesCache.set(slug, { lines, failed, at: Date.now() });
  return lines;
}
// Piata Over 0.5 a meciului si pretul ei exact de cumparare, in centi (null = nu se stie acum; failed = Polymarket nu a raspuns).
export async function over05(fid) {
  const slug = (await query('SELECT slug FROM polymarket_links WHERE fixture_id=$1', [fid])).rows[0]?.slug;
  const token = slug && (await ouTokens(slug))['0.5'];
  if (!token) { const failed = !!slug && linesCache.get(slug)?.failed === true; return { market: failed, cents: null, failed }; }
  await askCents(token);
  const p = priceCache.get(token);
  return { market: true, cents: p?.exact ?? null, failed: p?.failed === true };
}
async function askCents(token) {
  const hit = priceCache.get(token);
  if (hit && Date.now() - hit.at < 4000) return hit.c;
  let c = null, exact = null, failed = false;
  try {
    const b = await j(`${CLOB}/book?token_id=${token}`);
    const asks = (b.asks || []).map(a => Number(a.price)).filter(Number.isFinite);
    if (asks.length) { exact = Math.round(Math.min(...asks) * 10000) / 100; c = Math.round(exact); }
  } catch (e) { failed = e.message !== '404'; }   // 404 = piata nu are carte de ordine, deci e un raspuns
  priceCache.set(token, { c, exact, failed, at: Date.now() });
  return c;
}

export default async function handler(req, res) {
  try {
    const goals = {};   // fixture_id -> goluri
    const ids = String(req.query?.ids || '').split(',').map(s => {
      const [a, b] = s.split(':'), id = Number(a);
      if (Number.isFinite(id)) { const g = Number(b); goals[id] = Number.isFinite(g) && g >= 0 ? Math.floor(g) : 0; }
      return id;
    }).filter(Number.isFinite).slice(0, 40);
    if (!ids.length) return res.status(200).json({ ok: true, prices: {} });
    const rows = (await query('SELECT fixture_id, slug FROM polymarket_links WHERE fixture_id = ANY($1)', [ids])).rows;
    const prices = {};
    for (let i = 0; i < rows.length; i += 8) {   // max 8 cereri in paralel
      await Promise.all(rows.slice(i, i + 8).map(async (r) => {
        const lines = await ouTokens(r.slug);
        const g = goals[r.fixture_id] || 0, line = (g + 0.5).toFixed(1);
        const t = lines['0.5'] || null;
        const c = (t && g === 0) ? await askCents(t) : null;   // cu gol marcat piata 0.5 e deja rezolvata: nu mai cerem cartea
        const lc = g === 0 ? c : (lines[line] ? await askCents(lines[line]) : null);
        prices[r.fixture_id] = { c, t, ts: Date.now(), g, line, lc };
      }));
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, prices });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
