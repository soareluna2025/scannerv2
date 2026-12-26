// api/fx.js — cursul real USDC → euro, pentru Simulator (cerut de Vlad, 26.12.2026). Serverul îl ia la fiecare 6 ore
// de pe Kraken (perechea USDC/EUR, fără cheie); dacă nu răspunde, de pe Coinbase. Se ține în app_settings, deci rămâne
// și după o repornire. Doar pentru afișare în euro: nu intră în ponturi, scoring, ML sau bot.
import { query } from './db.js';

const EVERY = 6 * 3600_000, RETRY = 10 * 60_000, KEY = 'fx_usdc_eur';
const SOURCES = [
  ['Kraken', 'https://api.kraken.com/0/public/Ticker?pair=USDCEUR', d => Object.values(d.result || {})[0]?.c?.[0]],
  ['Coinbase', 'https://api.coinbase.com/v2/exchange-rates?currency=USDC', d => d.data?.currency === 'USDC' ? d.data.rates?.EUR : null],
];
let fx = null, busy = null, tried = 0;

export async function readRate() {
  for (const [source, url, pick] of SOURCES) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rate = Number(pick(await r.json()));
      if (!(rate > 0.5 && rate < 1.5)) throw new Error('curs neverosimil');   // o valoare stricată nu ajunge în ecran
      return { rate: +rate.toFixed(4), source, at: new Date().toISOString() };
    } catch (e) { console.warn(`[fx] ${source}: ${e.message}`); }
  }
  return null;
}
async function refresh() {
  tried = Date.now();
  const next = await readRate();
  if (!next) return;                 // rămâne ultimul curs bun
  fx = next;
  await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [KEY, JSON.stringify(fx)]).catch(e => console.warn('[fx] salvare:', e.message));
}
async function tick() {
  if (!fx) {
    try { fx = JSON.parse((await query('SELECT value FROM app_settings WHERE key=$1', [KEY])).rows[0]?.value || 'null'); } catch { fx = null; }
  }
  if ((!fx || Date.now() - Date.parse(fx.at) >= EVERY) && Date.now() - tried >= RETRY) await (busy ||= refresh().finally(() => { busy = null; }));
}
export function startFx() { tick(); setInterval(tick, 60_000).unref(); }

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!fx) return res.status(503).json({ ok: false, error: 'Cursul nu e disponibil încă' });
  res.json({ ok: true, ...fx });
}
