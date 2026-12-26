// api/utils/run-journal.js — ce job era în lucru când s-a oprit serverul (cerut de Vlad, 26.12.2026).
// La start jobul lasă un rând în app_settings (job_running:<nume>), la final îl șterge. Rândurile rămase după o
// repornire = joburi tăiate la mijloc; resumeAfterRestart() din admin.js le pornește din nou. Nu schimbă nimic din joburi.
import { query } from '../db.js';
import { JOBS } from './job-catalog.js';

export const MAX_TRIES = 3;                 // un job care oprește singur serverul nu trebuie reluat la nesfârșit
export const MAX_AGE_MS = 12 * 3_600_000;   // mai vechi de atât: îl face programul zilnic
const PRE = 'job_running:';
// Doar joburile cu buton ▶. Cel de la 5 minute se reia oricum singur.
const TRACKED = new Set(JOBS.filter(j => j.run && j.id !== 'prematch-enrichment').map(j => j.id));

// headers: x-job-try = a câta încercare; x-stabilize = pas din stabilizare, care se reia prin starea ei.
export async function journalStart(id, req) {
  if (!TRACKED.has(id) || req.headers['x-stabilize']) return () => {};
  const value = JSON.stringify({ at: Date.now(), tries: Number(req.headers['x-job-try']) || 1 });
  await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [PRE + id, value]).catch(e => console.error('[jurnal joburi]', e.message));
  return () => clearRun(id);
}
export const clearRun = id => query('DELETE FROM app_settings WHERE key=$1', [PRE + id]).catch(e => console.error('[jurnal joburi]', e.message));

export async function interruptedRuns() {
  const { rows } = await query(`SELECT key, value FROM app_settings WHERE key LIKE '${PRE}%'`);
  return rows.map(r => { let v = {}; try { v = JSON.parse(r.value); } catch {} return { id: r.key.slice(PRE.length), at: Number(v.at) || 0, tries: Number(v.tries) || 1 }; })
    .sort((a, b) => a.at - b.at);
}
