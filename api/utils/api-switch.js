// api/utils/api-switch.js — comutatorul API-Football din admin (Unelte > Control). Oprit = nicio cerere care consumă din cotă,
// din nicio parte: guardUrl() (blacklist.js) întreabă aici înaintea fiecăreia. Se ține în app_settings, deci rămâne și după
// repornire; joburile din alt proces îl văd în cel mult 10 secunde. Baza nu răspunde → rămâne ultima stare știută (la pornire: pornit).
import { query } from '../db.js';

const TTL = 10_000;
let off = false, goal = false, at = 0, turn = 0, loading = null;

async function load() {
  const my = turn;
  try {
    const rows = (await query("SELECT key, value FROM app_settings WHERE key IN ('api_football_off', 'goal_api_on')")).rows, on = k => rows.some(r => r.key === k && r.value === '1');
    if (my === turn) { off = on('api_football_off'); goal = on('goal_api_on'); }       // apăsat între timp? rămâne ce a ales el
  } catch (e) { console.warn('[api-switch]', e.message); }
  at = Date.now();
}
export async function apiOff() {
  if (Date.now() - at > TTL) await (loading ||= load().finally(() => { loading = null; }));
  return off || goal;
}
// GOAL API pornit = sursa live provizorie (utils/goal-feed.js); cât merge ea, API-Football stă, ca să nu amestecăm sursele.
export async function goalOn() { await apiOff(); return goal; }
export const goalOnNow = () => goal;
export const apiOffNow = () => off;   // ultima stare citită, fără așteptare; doar comutatorul API-Football
export async function setGoalOn(on) {
  await query(`INSERT INTO app_settings (key, value) VALUES ('goal_api_on', $1)
               ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [on ? '1' : '0']);
  turn++; goal = on; at = Date.now();
  console.log(`[api-switch] GOAL API ${on ? 'pornit' : 'oprit'} din admin`);
}
export async function setApiOn(on) {
  await query(`INSERT INTO app_settings (key, value) VALUES ('api_football_off', $1)
               ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [on ? '0' : '1']);
  turn++; off = !on; at = Date.now();
  console.log(`[api-switch] API-Football ${on ? 'pornit' : 'oprit'} din admin`);
}
// halt = colectările lungi se opresc și reiau de unde au rămas, nu trec peste meciuri
export const offError = () => Object.assign(new Error(goal ? 'API-Football stă cât merge GOAL API' : 'API-Football e oprit din admin'), { switchedOff: true, halt: true });
