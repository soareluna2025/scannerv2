// Ultimele șuturi și cornere ale meciurilor live, păstrate peste repornire (Vlad, 31.12.2026: după o instalare, cartonașul arăta
// „fără statistici live” până la următorul mesaj GOAL, iar botul nu putea cumpăra meciul). Cifrele vechi de peste 3 minute nu se iau înapoi.
import { STATS_MAX_AGE_MS } from './action-score.js';

const KEY = 'live_action', EVERY_MS = 10_000;
const OK = r => r && [r.onTarget, r.shots, r.corners, r.at].every(Number.isFinite);

export function createActionKeep({ query, now = Date.now, log = () => {} }) {
  let state = 'nou', savedAt = 0, last = '';
  // Pune înapoi în `actions` ce lipsește de acolo. O citire nouă, venită între timp, rămâne.
  async function load(actions) {
    state = 'citesc'; savedAt = now();
    try {
      const saved = JSON.parse((await query('SELECT value FROM app_settings WHERE key=$1', [KEY])).rows[0]?.value || '[]');
      for (const [id, r] of saved) if (OK(r) && !actions.has(id) && now() - (r.seen ?? r.at) < STATS_MAX_AGE_MS) actions.set(id, r);
      state = 'gata';
    } catch (e) { state = 'nou'; log(`cifrele de dinainte de repornire: ${e.message}`); }
  }
  // Apelat la fiecare trecere a scannerului; scrie cel mult o dată la 10 secunde și doar dacă s-a schimbat ceva.
  async function step(actions) {
    if (state === 'nou') { if (!savedAt || now() - savedAt >= EVERY_MS) await load(actions); return; }
    if (state !== 'gata' || now() - savedAt < EVERY_MS) return;
    savedAt = now();
    const value = JSON.stringify([...actions]);
    if (value === last) return;
    try {
      await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [KEY, value]);
      last = value;
    } catch (e) { log(`cifrele pentru repornire: ${e.message}`); }
  }
  return { step };
}
